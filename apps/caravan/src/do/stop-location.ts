import type { Stop, StopLocation } from "@caravan/sdk";
import type { addressPoint } from "./org-schema";

type Held = typeof addressPoint.$inferSelect | null;

/** A point fixed by staff wins, then the app's own, then the looked-up one. */
export function locationOf(stop: Stop, held: Held): StopLocation {
  const point = held && held.lat !== null && held.lng !== null ? { lat: held.lat, lng: held.lng } : null;
  if (point && held?.source === "staff") return { status: "found", point, source: "staff" };
  if (stop.point) return { status: "found", point: stop.point, source: "app" };
  if (point && held) return { status: held.status, point, source: "lookup" };
  return { status: held?.status === "not_found" ? "not_found" : "pending", point: null, source: null };
}
