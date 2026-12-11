import { deliveryDateSchema, type DeliveryView } from "@caravan/sdk";
import { AppError, ForbiddenError, ValidationError } from "@foundry/commons/errors";
import { PlannerRejected, PlannerUnavailable, plannerFor, type Planner, type Point } from "../core/planner";
import { orgFor } from "../do/client";
import type { Env } from "../env";
import { addressText } from "../shared/address-text";
import type { PlanDriver, PlanPage, PlanStopRow } from "../shared/console";
import { driverLabel, plannedLabel } from "../shared/driver";
import { allows } from "../shared/permissions";
import { evenCap, MAX_PLAN_STOPS, UNPLACED, type PlanInput } from "../shared/plan";
import { applyMove, planChanges, publishGate, shiftWarning, withLegs, type DayDelivery, type Move, type StoredPlan, type StoredRoute } from "../shared/plan-edit";
import { driversOf } from "./drivers";
import type { Principal } from "./principal";
import { byPerson, staffName } from "./staff-deliveries";

type Day = (DeliveryView & { source: string })[];

const NO_PLAN = "There is no plan for that day";
const NOT_ACTIVE = "Choose only drivers who are active here";
const UNAVAILABLE = "Planning is not available yet";
const NO_START = "Set the start point in Settings first";

const minutes = (time: string) => Number(time.slice(0, 2)) * 60 + Number(time.slice(3, 5));
const pinKey = (p: Point) => `${p.lat},${p.lng}`;
const pointOfKey = (key: string | undefined): Point | null => {
  const [lat, lng] = (key ?? "").split(",").map(Number);
  return lat !== undefined && lng !== undefined && Number.isFinite(lat) && Number.isFinite(lng) ? { lat, lng } : null;
};

function parseDate(date: unknown): string {
  const parsed = deliveryDateSchema.safeParse(date);
  if (!parsed.success) throw new ValidationError("Give the date as YYYY-MM-DD");
  return parsed.data;
}

function canWrite(p: Principal): void {
  if (!allows(p.roles, "route", "write")) throw new ForbiddenError();
}

async function unavailable<T>(call: () => Promise<T>): Promise<T> {
  try {
    return await call();
  } catch (error) {
    if (error instanceof PlannerUnavailable) throw new AppError(error.message, 503);
    if (error instanceof PlannerRejected) throw new ValidationError(error.message);
    throw error;
  }
}

async function activeDrivers(env: Env, organizationId: string) {
  return new Map((await driversOf(env, organizationId)).filter((d) => d.active).map((d) => [d.userId, d]));
}

async function startOf(env: Env, organizationId: string): Promise<Point> {
  const start = await orgFor(env, organizationId).startPoint(organizationId);
  if (!start?.point) throw new ValidationError(NO_START);
  return start.point;
}

export async function planDay(
  env: Env,
  p: Principal,
  input: { date: string; driverIds: string[]; even: boolean },
  planner: Planner | null = plannerFor(env),
): Promise<{ routes: number; stops: number; unassigned: number }> {
  canWrite(p);
  const date = parseDate(input.date);
  if (!planner) throw new ValidationError(UNAVAILABLE);
  const ids = [...new Set(input.driverIds)];
  if (ids.length === 0) throw new ValidationError("Choose at least one driver");
  const drivers = await activeDrivers(env, p.organizationId);
  const chosen = ids.map((id) => drivers.get(id));
  if (chosen.some((d) => !d)) throw new ValidationError(NOT_ACTIVE);
  const start = await startOf(env, p.organizationId);

  const org = orgFor(env, p.organizationId);
  const sendable = (await org.deliveriesForStaff(p.organizationId, date)).flatMap((d) => (d.location.point ? [{ d, at: d.location.point }] : []));
  if (sendable.length === 0) throw new ValidationError("No deliveries with a pin to plan on this day");
  if (sendable.length > MAX_PLAN_STOPS) throw new ValidationError(`Plan at most ${MAX_PLAN_STOPS} deliveries at once`);

  const vehicles = chosen.map((d) => ({
    driverId: d!.userId,
    shiftStart: minutes(d!.shiftStart),
    shiftEnd: minutes(d!.shiftEnd),
    maxStops: input.even ? evenCap(sendable.length, chosen.length, d!.maxStops) : d!.maxStops,
  }));
  const request: PlanInput = {
    start,
    vehicles,
    stops: sendable.map(({ d, at }) => ({
      externalId: d.externalId,
      lat: at.lat,
      lng: at.lng,
      serviceMinutes: d.serviceMinutes,
      window: d.window ? { from: minutes(d.window.from), to: minutes(d.window.to) } : null,
    })),
  };
  const out = await unavailable(() => planner.plan(request));

  const routes: StoredRoute[] = vehicles.map((v) => {
    const made = out.routes.find((r) => r.driverId === v.driverId);
    return { driverId: v.driverId, stops: made?.stops ?? [], driveMinutes: made?.driveMinutes ?? 0, distanceMetres: made?.distanceMetres ?? 0, shiftStart: v.shiftStart, shiftEnd: v.shiftEnd };
  });
  // Whatever the engine neither routed nor named is listed as not placed, and a stop is never in both lists.
  const placed = new Set(routes.flatMap((r) => r.stops.map((s) => s.externalId)));
  const named = new Map(out.unassigned.map((u) => [u.externalId, u.reason]));
  const unassigned = request.stops.filter((s) => !placed.has(s.externalId)).map((s) => ({ externalId: s.externalId, reason: named.get(s.externalId) ?? UNPLACED }));
  const plan: StoredPlan = { date, status: "draft", routes, unassigned, engine: out.engine };
  await org.savePlan(p.organizationId, date, plan, Object.fromEntries(sendable.map(({ d, at }) => [d.externalId, pinKey(at)])), byPerson(p));
  return { routes: routes.length, stops: placed.size, unassigned: unassigned.length };
}

/** Rebuilds the touched routes from the engine's leg times, then stores the edit. A planner failure stores nothing. */
async function reroute(env: Env, p: Principal, date: string, held: { plan: StoredPlan; pinKeys: Record<string, string> }, expected: { plan: StoredPlan; plannedAt: number }, day: Day, move: Move, planner: Planner, addedPins: Record<string, string>) {
  const moved = applyMove(held.plan, move);
  if ("problem" in moved) throw new ValidationError(moved.problem);
  const start = await startOf(env, p.organizationId);
  const live = new Map(day.map((d) => [d.externalId, d]));
  const pins = { ...held.pinKeys, ...addedPins };
  const pointOf = (id: string) => live.get(id)?.location.point ?? pointOfKey(pins[id]);
  const service = Object.fromEntries(day.map((d) => [d.externalId, d.serviceMinutes]));

  const routes = [...moved.plan.routes];
  for (const driverId of moved.touched) {
    const at = routes.findIndex((r) => r.driverId === driverId);
    const points = routes[at]!.stops.map((s) => pointOf(s.externalId));
    if (points.some((pt) => !pt)) throw new ValidationError("A delivery on that route has no pin");
    routes[at] = withLegs(routes[at]!, await unavailable(() => planner.legs(start, points as Point[])), service);
  }
  const saved = await orgFor(env, p.organizationId).saveEdit(p.organizationId, date, { ...moved.plan, routes }, byPerson(p), { plan: expected.plan, plannedAt: expected.plannedAt }, addedPins);
  if (saved === "no plan") throw new ValidationError(NO_PLAN);
  if (saved === "changed") throw new ValidationError("The plan changed while you were working, reload and try again");
}

export async function moveStop(env: Env, p: Principal, input: { date: string; externalId: string; toDriverId: string; position: number }, planner: Planner | null = plannerFor(env)): Promise<void> {
  canWrite(p);
  const date = parseDate(input.date);
  if (!planner) throw new ValidationError(UNAVAILABLE);
  const org = orgFor(env, p.organizationId);
  const held = await org.readPlan(p.organizationId, date);
  if (!held) throw new ValidationError(NO_PLAN);
  if (!(await activeDrivers(env, p.organizationId)).has(input.toDriverId)) throw new ValidationError(NOT_ACTIVE);
  const day = await org.deliveriesForStaff(p.organizationId, date);
  await reroute(env, p, date, held, held, day, { externalId: input.externalId, toDriverId: input.toDriverId, position: input.position }, planner, {});
}

export async function placeOnRoute(env: Env, p: Principal, input: { date: string; externalId: string; toDriverId: string }, planner: Planner | null = plannerFor(env)): Promise<void> {
  canWrite(p);
  const date = parseDate(input.date);
  if (!planner) throw new ValidationError(UNAVAILABLE);
  const org = orgFor(env, p.organizationId);
  const held = await org.readPlan(p.organizationId, date);
  if (!held) throw new ValidationError(NO_PLAN);
  if (!(await activeDrivers(env, p.organizationId)).has(input.toDriverId)) throw new ValidationError(NOT_ACTIVE);
  const day = await org.deliveriesForStaff(p.organizationId, date);
  const found = day.find((d) => d.externalId === input.externalId);
  if (!found) throw new ValidationError("That delivery is not on this day");
  if (!found.location.point) throw new ValidationError("That delivery has no pin yet");
  const { plan } = held;
  if (plan.routes.some((r) => r.stops.some((s) => s.externalId === input.externalId)) || plan.unassigned.some((u) => u.externalId === input.externalId)) {
    throw new ValidationError("That delivery is already in this plan");
  }
  const target = plan.routes.find((r) => r.driverId === input.toDriverId);
  // Joins the list of stops left out for a moment, which is where a move takes a stop from.
  const withIt = { ...held, plan: { ...plan, unassigned: [...plan.unassigned, { externalId: input.externalId, reason: "Added after planning" }] } };
  await reroute(env, p, date, withIt, held, day, { externalId: input.externalId, toDriverId: input.toDriverId, position: target?.stops.length ?? 0 }, planner, { [input.externalId]: pinKey(found.location.point) });
}

export async function publish(env: Env, p: Principal, input: { date: string; anyway: boolean }): Promise<void> {
  canWrite(p);
  const date = parseDate(input.date);
  const org = orgFor(env, p.organizationId);
  const held = await org.readPlan(p.organizationId, date);
  if (!held) throw new ValidationError(NO_PLAN);
  if (held.plan.status === "published") throw new ValidationError("That day is already published");
  const needsPin = (await org.deliveriesForStaff(p.organizationId, date)).filter((d) => !d.location.point).length;
  const gate = publishGate(held.plan, needsPin);
  if (!gate.ok && !input.anyway) throw new ValidationError(gate.reason);
  const done = await org.publishPlan(p.organizationId, date, byPerson(p), { plan: held.plan, plannedAt: held.plannedAt });
  if (done === "no plan") throw new ValidationError(NO_PLAN);
  if (done === "changed") throw new ValidationError("The plan changed while you were working, reload and try again");
  if (done === "already published") throw new ValidationError("That day is already published");
}

export async function readPlanPage(env: Env, p: Principal, dateInput: unknown): Promise<PlanPage> {
  if (!allows(p.roles, "route", "read") || !allows(p.roles, "delivery", "read")) throw new ForbiddenError();
  const date = parseDate(dateInput);
  const id = p.organizationId;
  const org = orgFor(env, id);
  const [day, start, roster, held] = await Promise.all([org.deliveriesForStaff(id, date), org.startPoint(id), driversOf(env, id), org.readPlan(id, date)]);

  const named = (d: Day[number]) => ({ externalId: d.externalId, name: staffName(d), address: addressText(d.address) });
  const drivers: PlanDriver[] = roster.filter((d) => d.active).map((d) => ({ driverId: d.userId, label: driverLabel(d), shiftStart: minutes(d.shiftStart), shiftEnd: minutes(d.shiftEnd) }));
  const base = {
    date,
    configured: plannerFor(env) !== null,
    startPoint: start?.point ?? null,
    drivers,
    deliveries: day.length,
    needsPin: day.filter((d) => !d.location.point).map(named),
  };
  if (!held) return { ...base, plan: null };

  const { plan, pinKeys } = held;
  const live = new Map(day.map((d) => [d.externalId, d]));
  const planned = [...plan.routes.flatMap((r) => r.stops.map((s) => s.externalId)), ...plan.unassigned.map((u) => u.externalId)];
  const elsewhere = planned.filter((x) => !live.has(x));
  const states = new Map((await org.deliveryStates(id, elsewhere)).map((s) => [s.externalId, s]));

  const today: DayDelivery[] = [
    ...day.map((d) => ({ externalId: d.externalId, removed: false, date, hasPin: !!d.location.point, pinKey: d.location.point ? pinKey(d.location.point) : "" })),
    // A row held without its details is still the same delivery, so its pin is taken as unchanged.
    ...elsewhere.map((x) => ({ externalId: x, removed: states.get(x)?.removed ?? true, date: states.get(x)?.date ?? null, hasPin: false, pinKey: pinKeys[x] ?? "" })),
  ];
  const changes = planChanges(plan, today, pinKeys);
  const changeOf = new Map(changes.flatMap((c) => (c.kind === "not on a route" ? [] : [[c.externalId, c.kind] as const])));
  const service = Object.fromEntries(day.map((d) => [d.externalId, d.serviceMinutes]));

  const stopRow = (externalId: string, position: number, arrival: number): PlanStopRow => {
    const d = live.get(externalId);
    return {
      externalId,
      position,
      arrival,
      name: d ? staffName(d) : "Details removed",
      address: d ? addressText(d.address) : "",
      detailsRemoved: !d,
      lat: d?.location.point?.lat ?? null,
      lng: d?.location.point?.lng ?? null,
      change: changeOf.get(externalId) ?? null,
    };
  };
  const info = (externalId: string) => {
    const d = live.get(externalId);
    return d ? named(d) : { externalId, name: "Details removed", address: "" };
  };
  const byId = new Map(roster.map((d) => [d.userId, d]));
  const routes = plan.routes.map((r) => {
    const d = byId.get(r.driverId);
    const last = r.stops.at(-1);
    return {
      driver: { driverId: r.driverId, label: plannedLabel(d), shiftStart: r.shiftStart, shiftEnd: r.shiftEnd },
      stops: r.stops.map((s, i) => stopRow(s.externalId, i, s.arrival)),
      driveMinutes: r.driveMinutes,
      finish: last ? last.arrival + (service[last.externalId] ?? 0) : null,
      warning: shiftWarning(r, service),
    };
  });
  const removedUnplaced = plan.unassigned.filter((u) => changeOf.get(u.externalId) === "removed").map((u) => stopRow(u.externalId, 0, 0));
  return {
    ...base,
    plan: {
      status: plan.status,
      plannedAt: held.plannedAt,
      publishedAt: held.publishedAt,
      engine: plan.engine,
      routes,
      unassigned: plan.unassigned.map((u) => ({ ...info(u.externalId), reason: u.reason })),
      notOnRoute: changes.filter((c) => c.kind === "not on a route").map((c) => info(c.externalId)),
      removed: [...routes.flatMap((r) => r.stops), ...removedUnplaced].filter((s) => s.change === "removed"),
      publishGate: publishGate(plan, base.needsPin.length),
    },
  };
}
