import type { DeliveryRow } from "./console";
import { isDate } from "./shown-day";

export type DeliveriesSearch = { date?: string; pin?: "not_found"; view?: "map" };

// A missing or bad date stays out of the search: filling it in would make the router redirect plain /deliveries.
export const parseSearch = (s: { date?: unknown; pin?: unknown; view?: unknown }): DeliveriesSearch => ({
  ...(isDate(s.date) ? { date: s.date } : {}),
  ...(s.pin === "not_found" ? { pin: "not_found" as const } : {}),
  ...(s.view === "map" ? { view: "map" as const } : {}),
});

// Only the day reaches the loader: a change of view or filter is a search change the router does not reload for.
export const loaderDepsOf = (s: DeliveriesSearch) => ({ date: isDate(s.date) ? s.date : undefined });

const PIN_TEXT = { found: "Found", pending: "Looking up", not_found: "Not found", doubtful: "Check" } as const;
export const pinText = (r: DeliveryRow) => (r.pin === "found" && r.pinSource === "staff" ? "Placed by staff" : PIN_TEXT[r.pin]);

/** The line under the map; null when every delivery has a pin. With some not found, it names them: that is what the link shows. */
export function mapLine(withoutPin: number, notFoundInDay: number): string | null {
  if (withoutPin <= 0) return null;
  const notFound = Math.min(notFoundInDay, withoutPin);
  const one = withoutPin === 1;
  if (notFound <= 0) return `${withoutPin} ${one ? "delivery has" : "deliveries have"} no pin yet. Show ${one ? "it" : "them"} in the list.`;
  if (one) return "1 delivery has no pin yet and its address was not found. Show it in the list.";
  return `${withoutPin} deliveries have no pin yet, ${notFound} of them not found. Show ${notFound === 1 ? "the one" : "the ones"} not found in the list.`;
}
