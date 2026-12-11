import { and, count, isNotNull, isNull, lt, ne, notInArray, or } from "drizzle-orm";
import { drizzle } from "drizzle-orm/durable-sqlite";
import { MAX_RETENTION_DAYS, MIN_RETENTION_DAYS } from "../shared/delivery-fields";
import { nextLocalHour, shiftDate, todayIn } from "../shared/time-zone";
import { record, type Actor } from "./audit";
import * as schema from "./org-schema";

const { delivery, addressPoint, routePlan, route, routeStop, routeUnassigned } = schema;

export const DEFAULT_RETENTION_DAYS = 90;
export const RETENTION_PROBLEM = `Choose a whole number of days from ${MIN_RETENTION_DAYS} to ${MAX_RETENTION_DAYS}.`;

const DAY = 86_400_000;
const CLEANUP_HOUR = 3;
const CLEANER: Actor = { kind: "system", id: "cleanup" };

export const retentionDays = (storage: DurableObjectStorage): number => storage.kv.get<number>("retention_days") ?? DEFAULT_RETENTION_DAYS;

export const validRetention = (days: unknown): days is number =>
  typeof days === "number" && Number.isInteger(days) && days >= MIN_RETENTION_DAYS && days <= MAX_RETENTION_DAYS;

export const zoneOf = (storage: DurableObjectStorage): string | null => storage.kv.get<string>("time_zone") ?? null;

/** The first 03:00 after `now` in the zone; UTC while there is none. */
export const nextCleanupTime = (now: number, zone: string | null = null): number => nextLocalHour(zone, now, CLEANUP_HOUR);

/** When the next clean-up is due, or null while no delivery holds details. */
export const cleanupDue = (storage: DurableObjectStorage): number | null => storage.kv.get<number>("next_cleanup_at") ?? null;

// The extra day of slack exists only while no zone is set, because UTC may be a day ahead of the organization.
const cutoff = (now: number, days: number, zone: string | null) =>
  zone === null ? new Date(now - (days + 1) * DAY).toISOString().slice(0, 10) : shiftDate(todayIn(zone, now), -days);

const expiredBy = (now: number, days: number, zone: string | null) => and(isNotNull(delivery.data), lt(delivery.date, cutoff(now, days, zone)));

export function countExpired(storage: DurableObjectStorage, now: number, days: number): number {
  return drizzle(storage).select({ n: count() }).from(delivery).where(expiredBy(now, days, zoneOf(storage))).get()?.n ?? 0;
}

/**
 * Clears the details of deliveries past the kept days, the looked-up points nobody uses any more, and the route plans of
 * those days (a plan keeps pin coordinates and stop ids, which are customer details in all but name).
 * Then schedules the next run, or none while no delivery holds details and no plan is kept.
 */
export function runCleanup(storage: DurableObjectStorage, now: number): void {
  const db = drizzle(storage, { schema });
  const expired = expiredBy(now, retentionDays(storage), zoneOf(storage));
  storage.transactionSync(() => {
    const cleared = db.select({ externalId: delivery.externalId, revision: delivery.revision }).from(delivery).where(expired).all();
    if (cleared.length) {
      db.update(delivery).set({ data: null, addressKey: null, orderRef: null, inputHash: null }).where(expired).run();
      for (const { externalId, revision } of cleared) record(db, CLEANER, "details_deleted", externalId, revision);
    }
    const old = cutoff(now, retentionDays(storage), zoneOf(storage));
    db.delete(routeStop).where(lt(routeStop.planDate, old)).run();
    db.delete(routeUnassigned).where(lt(routeUnassigned.planDate, old)).run();
    db.delete(route).where(lt(route.planDate, old)).run();
    db.delete(routePlan).where(lt(routePlan.date, old)).run();
    const used = db.select({ key: delivery.addressKey }).from(delivery).where(and(isNotNull(delivery.data), isNotNull(delivery.addressKey)));
    db.delete(addressPoint)
      .where(and(or(isNull(addressPoint.source), ne(addressPoint.source, "staff")), notInArray(addressPoint.key, used)))
      .run();
  });
  const holding = db.select({ id: delivery.externalId }).from(delivery).where(isNotNull(delivery.data)).limit(1).get();
  const planned = db.select({ date: routePlan.date }).from(routePlan).limit(1).get();
  if (holding || planned) storage.kv.put("next_cleanup_at", nextCleanupTime(now, zoneOf(storage)));
  else storage.kv.delete("next_cleanup_at");
}

/** Keeps a clean-up scheduled while a delivery holds details; `restart` plans it afresh. Never moves an earlier alarm later. */
export async function scheduleCleanup(storage: DurableObjectStorage, now: number, restart = false): Promise<void> {
  const due = restart || cleanupDue(storage) === null ? nextCleanupTime(now, zoneOf(storage)) : cleanupDue(storage)!;
  storage.kv.put("next_cleanup_at", due);
  const current = await storage.getAlarm();
  if (current === null || current > due) await storage.setAlarm(due);
}
