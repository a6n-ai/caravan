import { and, eq, lte, min } from "drizzle-orm";
import { drizzle } from "drizzle-orm/durable-sqlite";
import { canLookUp, lookupAddress } from "../core/geocode";
import type { Env } from "../env";
import { addressPoint, delivery } from "./org-schema";

export const DAILY_LOOKUP_CAP = 1000;
const BATCH = 10;
const MINUTE = 60_000;
const LONGEST_WAIT = 6 * 60 * MINUTE;
const DAY = 24 * 60 * MINUTE;

/**
 * Looks up the waiting addresses of one store and sets the alarm for what is left.
 * A function rather than a method of the store, so nothing can call it over RPC.
 */
export async function runLookups(storage: DurableObjectStorage, env: Env, fetcher?: typeof fetch): Promise<void> {
  if (!canLookUp(env)) {
    console.warn("address lookup is off: no AWS keys");
    return storage.setAlarm(Date.now() + 60 * MINUTE);
  }
  const db = drizzle(storage);
  const now = Date.now();
  const counter = `lookups:${new Date(now).toISOString().slice(0, 10)}`;
  const used = () => storage.kv.get<number>(counter) ?? 0;

  const due = db
    .select()
    .from(addressPoint)
    .where(and(eq(addressPoint.status, "pending"), lte(addressPoint.nextTryAt, now)))
    .orderBy(addressPoint.nextTryAt)
    .limit(BATCH)
    .all();

  for (const row of due) {
    const user = db.select({ data: delivery.data }).from(delivery).where(and(eq(delivery.addressKey, row.key), eq(delivery.removed, false))).limit(1).get();
    const same = and(eq(addressPoint.key, row.key), eq(addressPoint.status, "pending"));
    if (!user?.data) {
      db.delete(addressPoint).where(same).run();
      continue;
    }
    if (used() >= DAILY_LOOKUP_CAP) break;
    storage.kv.put(counter, used() + 1);
    const found = await lookupAddress(env, user.data.address, fetcher);
    // `same` again: while the call was out, staff may have fixed this address.
    const updatedAt = new Date();
    if (found.kind === "failed") {
      const attempts = row.attempts + 1;
      db.update(addressPoint).set({ attempts, nextTryAt: Date.now() + Math.min(2 ** attempts * MINUTE, LONGEST_WAIT), updatedAt }).where(same).run();
    } else if (found.kind === "not_found") {
      db.update(addressPoint).set({ status: "not_found", updatedAt }).where(same).run();
    } else {
      db.update(addressPoint).set({ status: found.kind, lat: found.lat, lng: found.lng, source: "lookup", updatedAt }).where(same).run();
    }
  }

  const next = db.select({ at: min(addressPoint.nextTryAt) }).from(addressPoint).where(eq(addressPoint.status, "pending")).get()?.at;
  if (next === null || next === undefined) return storage.deleteAlarm();
  const midnight = (Math.floor(now / DAY) + 1) * DAY;
  await storage.setAlarm(used() >= DAILY_LOOKUP_CAP ? midnight : Math.max(next, Date.now()));
}
