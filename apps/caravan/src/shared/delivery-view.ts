import type { DeliveryRow } from "./console";
import { isDate } from "./shown-day";

const PIN_FILTERS = ["pending", "not_found"] as const;
type PinFilter = (typeof PIN_FILTERS)[number];
export type DeliveriesSearch = { date?: string; pin?: PinFilter; view?: "map" };

export const pinFilterOf = (pin: unknown): PinFilter | undefined => PIN_FILTERS.find((p) => p === pin);

// A missing or bad date stays out of the search: filling it in would make the router redirect plain /deliveries.
export const parseSearch = (s: { date?: unknown; pin?: unknown; view?: unknown }): DeliveriesSearch => {
  const pin = pinFilterOf(s.pin);
  return {
    ...(isDate(s.date) ? { date: s.date } : {}),
    ...(pin ? { pin } : {}),
    ...(s.view === "map" ? { view: "map" as const } : {}),
  };
};

// Only the day reaches the loader: a change of view or filter is a search change the router does not reload for.
export const loaderDepsOf = (s: DeliveriesSearch) => ({ date: isDate(s.date) ? s.date : undefined });

const PIN_TEXT = { found: "Found", pending: "Looking up", not_found: "Not found", doubtful: "Check" } as const;
export const pinFilterOptions = PIN_FILTERS.map((value) => ({ value, label: PIN_TEXT[value] }));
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
