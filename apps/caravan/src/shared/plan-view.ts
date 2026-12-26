import { formatDay } from "./time-zone";
import type { PlanPage, PlanRouteRow } from "./console";
import type { Pin } from "./pins";
import { isDate } from "./shown-day";

export type PlanSearch = { date?: string };

// A missing or bad date stays out of the search, as on Deliveries.
export const parsePlanSearch = (s: Record<string, unknown>): PlanSearch => (isDate(s.date) ? { date: s.date } : {});

// The theme's chart tokens in order, written out in full so Tailwind sees them. The number and the driver's code say which route it is, so colour is never the only signal.
export const ROUTE_COLOURS = ["bg-chart-1 text-background", "bg-chart-2 text-background", "bg-chart-3 text-foreground", "bg-chart-4 text-foreground", "bg-chart-5 text-background"] as const;

export const routeColour = (index: number): string => ROUTE_COLOURS[index % ROUTE_COLOURS.length]!;

const count = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

/** One pin per stop that has a point, numbered from 1 inside its route. */
export function routePins(page: PlanPage): Pin[] {
  return (page.plan?.routes ?? []).flatMap((r, routeIndex) =>
    r.stops.flatMap((s) =>
      s.lat === null || s.lng === null ? [] : [{ externalId: s.externalId, lat: s.lat, lng: s.lng, state: "found" as const, routeIndex, label: String(s.position + 1), route: r.driver.label }],
    ),
  );
}

/** Minutes from midnight as a clock; past 24 hours it keeps counting. */
export function clock(minutes: number): string {
  const m = Math.max(0, Math.round(minutes));
  return `${String(Math.floor(m / 60)).padStart(2, "0")}:${String(m % 60).padStart(2, "0")}`;
}

export function summaryLine(page: PlanPage): string {
  const pins = page.needsPin.length;
  return `${count(page.deliveries, "delivery", "deliveries")}, ${pins} ${pins === 1 ? "needs" : "need"} a pin, ${count(page.drivers.length, "driver", "drivers")}`;
}

export const CHANGE_TEXT = { removed: "Removed", "address changed": "Address changed", "not on a route": "Not on a route" } as const;

export const planActionLabel = (page: PlanPage): string => (page.plan ? "Plan again" : "Plan");

export function publishSentence(page: PlanPage): string {
  const routes = page.plan?.routes ?? [];
  const stops = routes.reduce((n, r) => n + r.stops.length, 0);
  const gate = page.plan?.publishGate;
  return `Publish the routes for ${formatDay(page.date)}: ${count(routes.length, "route", "routes")}, ${count(stops, "stop", "stops")}.${gate && !gate.ok ? ` ${gate.reason}.` : ""}`;
}

export function routeLine(r: PlanRouteRow): string {
  if (r.finish === null) return `No stops, shift ${clock(r.driver.shiftStart)} to ${clock(r.driver.shiftEnd)}`;
  return `${count(r.stops.length, "stop", "stops")}, finishes ${clock(r.finish)}, shift ends ${clock(r.driver.shiftEnd)}, ${r.driveMinutes} min driving`;
}

export function totalsLine(page: PlanPage): string {
  const plan = page.plan;
  if (!plan) return "";
  const stops = plan.routes.reduce((n, r) => n + r.stops.length, 0);
  const drive = plan.routes.reduce((n, r) => n + r.driveMinutes, 0);
  const out = plan.unassigned.length + plan.notOnRoute.length;
  return `${count(plan.routes.length, "route", "routes")}, ${count(stops, "stop", "stops")}, ${drive} min driving${out ? `, ${out} not on a route` : ""}`;
}

/** The place a stop takes on a Move up or Move down inside its own route; null at the end where the move does not exist. */
export function moveTarget(position: number, stops: number, way: "up" | "down"): number | null {
  const to = way === "up" ? position - 1 : position + 1;
  return to < 0 || to >= stops ? null : to;
}
