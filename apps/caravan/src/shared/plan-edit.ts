import type { PlannedRoute, PlannedStop } from "./plan";

export type StoredRoute = PlannedRoute & { shiftStart: number; shiftEnd: number };
export type StoredPlan = {
  date: string;
  status: "draft" | "published";
  routes: StoredRoute[];
  unassigned: { externalId: string; reason: string }[];
  engine: string;
};
export type Move = { externalId: string; toDriverId: string; position: number };
export type DayDelivery = { externalId: string; removed: boolean; date: string | null; hasPin: boolean; pinKey: string };
export type PlanChange = { externalId: string; kind: "removed" | "not on a route" | "address changed" };

/** Leg minutes and arrivals of the touched routes stay stale until each goes through `withLegs`. */
export function applyMove(plan: StoredPlan, move: Move): { plan: StoredPlan; touched: string[] } | { problem: string } {
  const from = plan.routes.find((r) => r.stops.some((s) => s.externalId === move.externalId));
  const wasUnassigned = plan.unassigned.some((u) => u.externalId === move.externalId);
  if (!from && !wasUnassigned) return { problem: "That delivery is not in this plan" };
  if (!plan.routes.some((r) => r.driverId === move.toDriverId)) return { problem: "That driver is not in this plan" };

  const old = from?.stops.find((s) => s.externalId === move.externalId);
  const moved: PlannedStop = { externalId: move.externalId, arrival: old?.arrival ?? 0, legMinutes: 0 };
  const routes = plan.routes.map((r) => {
    const stops = r === from ? r.stops.filter((s) => s.externalId !== move.externalId) : r.stops;
    if (r.driverId !== move.toDriverId) return stops === r.stops ? r : { ...r, stops };
    const at = Math.max(0, Math.min(Math.trunc(move.position), stops.length));
    return { ...r, stops: [...stops.slice(0, at), moved, ...stops.slice(at)] };
  });
  const touched = [...new Set([...(from ? [from.driverId] : []), move.toDriverId])];
  return {
    plan: { ...plan, routes, unassigned: plan.unassigned.filter((u) => u.externalId !== move.externalId) },
    touched,
  };
}

export function withLegs(route: StoredRoute, legs: number[], serviceByStop: Record<string, number>): StoredRoute {
  let clock = route.shiftStart;
  const stops = route.stops.map((s, i) => {
    const legMinutes = legs[i] ?? 0;
    const arrival = clock + legMinutes;
    clock = arrival + (serviceByStop[s.externalId] ?? 0);
    return { ...s, arrival, legMinutes };
  });
  return { ...route, stops, driveMinutes: stops.reduce((sum, s) => sum + s.legMinutes, 0), distanceMetres: 0 };
}

export function planChanges(plan: StoredPlan, today: DayDelivery[], pinKeysAtPlanTime: Record<string, string>): PlanChange[] {
  const byId = new Map(today.map((d) => [d.externalId, d]));
  const planned = [...plan.routes.flatMap((r) => r.stops.map((s) => s.externalId)), ...plan.unassigned.map((u) => u.externalId)];
  const onDate = (d: DayDelivery) => !d.removed && d.date === plan.date;
  const plannedSet = new Set(planned);

  const removed = planned.flatMap((id) => {
    const d = byId.get(id);
    return d && !onDate(d) ? [{ externalId: id, kind: "removed" as const }] : [];
  });
  const notOnRoute = today
    .filter((d) => onDate(d) && d.hasPin && !plannedSet.has(d.externalId))
    .map((d) => ({ externalId: d.externalId, kind: "not on a route" as const }));
  const moved = planned.flatMap((id) => {
    const d = byId.get(id);
    return d && onDate(d) && d.pinKey !== (pinKeysAtPlanTime[id] ?? "") ? [{ externalId: id, kind: "address changed" as const }] : [];
  });
  return [...removed, ...notOnRoute, ...moved];
}

export function publishGate(plan: StoredPlan, needsPin: number): { ok: true } | { ok: false; reason: string; count: number } {
  const count = plan.unassigned.length + needsPin;
  if (count === 0) return { ok: true };
  return { ok: false, reason: `${count} ${count === 1 ? "delivery" : "deliveries"} will not be on a route`, count };
}

export function shiftWarning(route: StoredRoute, serviceByStop: Record<string, number>): string | null {
  const last = route.stops.at(-1);
  if (!last) return null;
  const late = last.arrival + (serviceByStop[last.externalId] ?? 0) - route.shiftEnd;
  return late > 0 ? `Finishes ${late} ${late === 1 ? "minute" : "minutes"} after the end of the shift` : null;
}
