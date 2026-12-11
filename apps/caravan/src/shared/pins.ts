import type { DeliveryRow } from "./console";

/** What a pin says to someone who cannot tell its colour; never the customer's name. */
export const pinLabel = (state: Pin["state"]): string => `Pin on the map, ${state === "staff" ? "placed by staff" : state}`;

/** Said where the map cannot open: no WebGL, or its code did not load. */
export const MAP_UNAVAILABLE = "The map could not open in this browser. The list shows the same deliveries.";

/** On the plan, a pin is a stop: its route's colour and its number in that route; `route` is the driver's label, for those who cannot see the colour. */
export type Pin = { externalId: string; lat: number; lng: number; state: "found" | "doubtful" | "staff"; routeIndex?: number; label?: string; route?: string };

export const stopPinLabel = (label: string, route: string | undefined): string => `Stop ${label}${route ? ` of route ${route}` : ""}`;

/** A row is a pin when it has a point; staff-placed beats doubtful, so a pin staff moved never reads as unsure. */
export function pinsOf(rows: DeliveryRow[]): { pins: Pin[]; withoutPin: number } {
  const pins: Pin[] = [];
  for (const r of rows) {
    if (r.point) pins.push({ externalId: r.externalId, ...r.point, state: r.pinSource === "staff" ? "staff" : r.pin === "doubtful" ? "doubtful" : "found" });
  }
  return { pins, withoutPin: rows.length - pins.length };
}

// About 220 m each way: a lone point (one pin, or several on one building) lands at street level instead of the maximum zoom.
const SINGLE_POINT_MARGIN = 0.002;

/** South-west and north-east corners as [lng, lat], the order MapLibre takes. */
export function boundsOf(pins: Pin[]): [[number, number], [number, number]] | null {
  if (!pins.length) return null;
  const lats = pins.map((p) => p.lat);
  const lngs = pins.map((p) => p.lng);
  const [west, south, east, north] = [Math.min(...lngs), Math.min(...lats), Math.max(...lngs), Math.max(...lats)];
  // Pins on one line still fit: only a single point, which has no size at all, needs a margin.
  const m = west === east && south === north ? SINGLE_POINT_MARGIN : 0;
  return [[west - m, south - m], [east + m, north + m]];
}
