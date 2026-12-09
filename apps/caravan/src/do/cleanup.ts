import { and, count, isNotNull, isNull, lt, ne, notInArray, or } from "drizzle-orm";
import { drizzle } from "drizzle-orm/durable-sqlite";
import { MAX_RETENTION_DAYS, MIN_RETENTION_DAYS } from "../shared/delivery-fields";
import { record, type Actor } from "./audit";
import * as schema from "./org-schema";

const { delivery, addressPoint } = schema;

export const DEFAULT_RETENTION_DAYS = 90;
export const RETENTION_PROBLEM = `Choose a whole number of days from ${MIN_RETENTION_DAYS} to ${MAX_RETENTION_DAYS}.`;

const DAY = 86_400_000;
const CLEANUP_HOUR_MS = 3 * 60 * 60_000;
const CLEANER: Actor = { kind: "system", id: "cleanup" };

export const retentionDays = (storage: DurableObjectStorage): number => storage.kv.get<number>("retention_days") ?? DEFAULT_RETENTION_DAYS;

export const validRetention = (days: unknown): days is number =>
  typeof days === "number" && Number.isInteger(days) && days >= MIN_RETENTION_DAYS && days <= MAX_RETENTION_DAYS;

/** The first 03:00 UTC after `now`. */
export const nextCleanupTime = (now: number): number => {
  const today = Math.floor(now / DAY) * DAY + CLEANUP_HOUR_MS;
  return today > now ? today : today + DAY;
};

/** When the next clean-up is due, or null while no delivery holds details. */
export const cleanupDue = (storage: DurableObjectStorage): number | null => storage.kv.get<number>("next_cleanup_at") ?? null;

// One day of slack until organizations have a time zone.
const cutoff = (now: number, days: number) => new Date(now - (days + 1) * DAY).toISOString().slice(0, 10);

const expiredBy = (now: number, days: number) => and(isNotNull(delivery.data), lt(delivery.date, cutoff(now, days)));

export function countExpired(storage: DurableObjectStorage, now: number, days: number): number {
  return drizzle(storage).select({ n: count() }).from(delivery).where(expiredBy(now, days)).get()?.n ?? 0;
}

/**
 * Clears the details of deliveries past the kept days, and the looked-up points nobody uses any more.
 * Then schedules the next run, or none while no delivery holds details.
 */
export function runCleanup(storage: DurableObjectStorage, now: number): void {
  const db = drizzle(storage, { schema });
  const expired = expiredBy(now, retentionDays(storage));
  storage.transactionSync(() => {
    const cleared = db.select({ externalId: delivery.externalId, revision: delivery.revision }).from(delivery).where(expired).all();
    if (cleared.length) {
      db.update(delivery).set({ data: null, addressKey: null, orderRef: null, inputHash: null }).where(expired).run();
      for (const { externalId, revision } of cleared) record(db, CLEANER, "details_deleted", externalId, revision);
    }
    const used = db.select({ key: delivery.addressKey }).from(delivery).where(and(isNotNull(delivery.data), isNotNull(delivery.addressKey)));
    db.delete(addressPoint)
      .where(and(or(isNull(addressPoint.source), ne(addressPoint.source, "staff")), notInArray(addressPoint.key, used)))
      .run();
  });
  const holding = db.select({ id: delivery.externalId }).from(delivery).where(isNotNull(delivery.data)).limit(1).get();
  if (holding) storage.kv.put("next_cleanup_at", nextCleanupTime(now));
  else storage.kv.delete("next_cleanup_at");
}

/** Keeps a clean-up scheduled while a delivery holds details; `restart` plans it afresh. Never moves an earlier alarm later. */
export async function scheduleCleanup(storage: DurableObjectStorage, now: number, restart = false): Promise<void> {
  const due = restart || cleanupDue(storage) === null ? nextCleanupTime(now) : cleanupDue(storage)!;
  storage.kv.put("next_cleanup_at", due);
  const current = await storage.getAlarm();
  if (current === null || current > due) await storage.setAlarm(due);
}
