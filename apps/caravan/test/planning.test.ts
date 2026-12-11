import { deliverySchema, type DeliveryInput } from "@caravan/sdk";
import { AppError, ForbiddenError } from "@foundry/commons/errors";
import { env, runInDurableObject } from "cloudflare:test";
import { beforeAll, describe, expect, it } from "vitest";
import { PlannerRejected, PlannerUnavailable, type Planner } from "../src/core/planner";
import { orgFor } from "../src/do/client";
import { moveStop, placeOnRoute, planDay, publish, readPlanPage } from "../src/services/planning";
import { saveDriver } from "../src/services/drivers";
import { saveStartPoint } from "../src/services/org-settings";
import type { PlanInput, PlanOutput } from "../src/shared/plan";
import { MAX_PLAN_STOPS } from "../src/shared/plan";
import { join, org } from "./console-helpers";
import { applyMigrations } from "./migrate";

beforeAll(applyMigrations);

// The test runtime binds a stand-in PLANNER; these tests mean a deployment without one.
const bare = { ...env, PLANNER: undefined } as typeof env;
const DATE = "2036-05-06";
const KEY = { kind: "key", id: "key_1" } as const;
const AT = (n: number) => ({ lat: 43.6 + n / 100, lng: -79.4 });
const key = (n: number) => `${AT(n).lat},${AT(n).lng}`;
const sent = (externalId: string, over: Partial<DeliveryInput> = {}) =>
  deliverySchema.parse({ externalId, date: DATE, revision: 1, name: `Name ${externalId}`, address: { line: `${externalId} Test St` }, serviceMinutes: 5, point: AT(1), ...over });

// Round robin over the vehicles, each limited by its maxStops; ten minutes between stops.
function fakePlanner(over: Partial<Planner> = {}) {
  const seen: PlanInput[] = [];
  const legCalls: { start: unknown; stops: unknown[] }[] = [];
  const planner: Planner = {
    async plan(input) {
      seen.push(input);
      const routes: PlanOutput["routes"] = input.vehicles.map((v) => ({ driverId: v.driverId, stops: [], driveMinutes: 0, distanceMetres: 0 }));
      const unassigned: PlanOutput["unassigned"] = [];
      input.stops.forEach((s, i) => {
        const r = routes[i % routes.length]!;
        if (r.stops.length >= input.vehicles[i % routes.length]!.maxStops) unassigned.push({ externalId: s.externalId, reason: "Could not fit" });
        else r.stops.push({ externalId: s.externalId, arrival: input.vehicles[i % routes.length]!.shiftStart + 10 * (r.stops.length + 1), legMinutes: 10 });
      });
      routes.forEach((r) => (r.driveMinutes = 10 * r.stops.length));
      return { routes, unassigned, engine: "fake" };
    },
    async legs(start, stops) {
      legCalls.push({ start, stops });
      return stops.map(() => 7);
    },
    ...over,
  };
  return { planner, seen, legCalls };
}

async function setup(slug: string, driverCount = 2, maxStops = 10) {
  const { organizationId, owner } = await org(slug);
  const drivers = [];
  for (let i = 0; i < driverCount; i++) {
    const d = await join(organizationId, `d${i}@${slug}.example`, "driver");
    await saveDriver(env, owner.p, d.p.userId, { code: `D${i}`, shiftStart: "09:00", shiftEnd: "17:00", maxStops, active: true });
    drivers.push(d.p.userId);
  }
  await saveStartPoint(env, owner.p, { name: "Depot", address: { line: "1 Depot Rd" }, point: { lat: 43.5, lng: -79.5 } });
  const stub = orgFor(env, organizationId);
  const put = (...items: ReturnType<typeof sent>[]) => stub.putDeliveries(organizationId, items, KEY, "api");
  const sql = <T extends Record<string, SqlStorageValue>>(query: string, ...bindings: (string | number)[]) =>
    runInDurableObject(stub, (_o, state) => state.storage.sql.exec<T>(query, ...bindings).toArray());
  return { organizationId, owner, drivers, stub, put, sql };
}

const input = (driverIds: string[], even = false) => ({ date: DATE, driverIds, even });
const idsOn = (page: Awaited<ReturnType<typeof readPlanPage>>) => page.plan!.routes.flatMap((r) => r.stops.map((s) => s.externalId));
const disjoint = (page: Awaited<ReturnType<typeof readPlanPage>>) => {
  const on = idsOn(page);
  expect(new Set(on).size).toBe(on.length);
  for (const u of page.plan!.unassigned) expect(on).not.toContain(u.externalId);
};
const message = async (promise: Promise<unknown>) => (await promise.then(() => null, (e: Error) => e));

describe("publishing while someone else plans", () => {
  it("refuses to publish a plan the dispatcher has not seen", async () => {
    const s = await setup("pl-pub-race");
    await s.put(sent("a", { point: AT(1) }), sent("b", { point: AT(2) }));
    await planDay(env, s.owner.p, input(s.drivers), fakePlanner().planner);
    const seen = await s.stub.readPlan(s.organizationId, DATE);
    // Another dispatcher plans again between the read and the write: only the store answer decides.
    await planDay(env, s.owner.p, input([s.drivers[0]!]), fakePlanner().planner);
    const now = await s.stub.readPlan(s.organizationId, DATE);
    expect(await s.stub.publishPlan(s.organizationId, DATE, { kind: "person", id: s.owner.p.userId }, { plan: seen!.plan, plannedAt: seen!.plannedAt })).toBe("changed");
    expect((await readPlanPage(env, s.owner.p, DATE)).plan!.status).toBe("draft");
    expect(now!.plan.status).toBe("draft");
  });
});

describe("editing while someone else plans", () => {
  it("refuses a slow move when the day was planned again meanwhile, and keeps the new plan", async () => {
    const s = await setup("pl-race");
    await s.put(sent("a", { point: AT(1) }), sent("b", { point: AT(2) }), sent("c", { point: AT(3) }));
    await planDay(env, s.owner.p, input(s.drivers), fakePlanner().planner);
    const replan = fakePlanner();
    const slow = fakePlanner({
      async legs(_start, stops) {
        // Another dispatcher plans the day again while this move waits for the engine.
        await planDay(env, s.owner.p, input([s.drivers[0]!]), replan.planner);
        return stops.map(() => 7);
      },
    });
    const error = await message(moveStop(env, s.owner.p, { date: DATE, externalId: "a", toDriverId: s.drivers[1]!, position: 0 }, slow.planner));
    expect(error?.message).toBe("The plan changed while you were working, reload and try again");
    const page = await readPlanPage(env, s.owner.p, DATE);
    expect(page.plan!.routes.map((r) => r.driver.driverId)).toEqual([s.drivers[0]]);
    expect(idsOn(page).sort()).toEqual(["a", "b", "c"]);
    disjoint(page);
  });
});

describe("planning a day", () => {
  it("stores a draft and shows its routes with live names", async () => {
    const s = await setup("pl-happy");
    await s.put(sent("a", { point: AT(1) }), sent("b", { point: AT(2) }), sent("c", { point: AT(3) }));
    const { planner } = fakePlanner();
    expect(await planDay(env, s.owner.p, input(s.drivers), planner)).toEqual({ routes: 2, stops: 3, unassigned: 0 });

    const page = await readPlanPage(bare, s.owner.p, DATE);
    expect(page).toMatchObject({ date: DATE, configured: false, deliveries: 3, needsPin: [], startPoint: { lat: 43.5, lng: -79.5 } });
    expect(page.drivers.map((d) => d.label)).toEqual(["D0", "D1"]);
    expect(page.plan).toMatchObject({ status: "draft", engine: "fake", publishedAt: null, unassigned: [], notOnRoute: [], removed: [], publishGate: { ok: true } });
    const first = page.plan!.routes[0]!;
    expect(first.driver).toEqual({ driverId: s.drivers[0], label: "D0", shiftStart: 540, shiftEnd: 1020 });
    expect(first.stops.map((x) => [x.externalId, x.name, x.address, x.position, x.arrival, x.detailsRemoved, x.change])).toEqual([
      ["a", "Name a", "a Test St", 0, 550, false, null],
      ["c", "Name c", "c Test St", 1, 560, false, null],
    ]);
    expect(first.stops[0]).toMatchObject({ lat: AT(1).lat, lng: AT(1).lng });
    expect(first).toMatchObject({ driveMinutes: 20, finish: 565, warning: null });
    disjoint(page);
    expect((await s.sql("SELECT action FROM audit_log WHERE action = 'plan_created'")).length).toBe(1);
  });

  it("sends shifts and windows in minutes, caps evenly, and holds back stops without a pin", async () => {
    const s = await setup("pl-send", 2, 10);
    await s.put(
      sent("a", { point: AT(1), window: { from: "10:00", to: "12:30" } }),
      sent("b", { point: AT(2), serviceMinutes: 9 }),
      sent("c", { point: AT(3) }),
      sent("d", { point: AT(4) }),
      sent("nopin", { point: null }),
    );
    const evenly = fakePlanner();
    await planDay(env, s.owner.p, input(s.drivers, true), evenly.planner);
    const call = evenly.seen[0]!;
    expect(call.start).toEqual({ lat: 43.5, lng: -79.5 });
    expect(call.vehicles).toEqual([
      { driverId: s.drivers[0], shiftStart: 540, shiftEnd: 1020, maxStops: 3 },
      { driverId: s.drivers[1], shiftStart: 540, shiftEnd: 1020, maxStops: 3 },
    ]);
    expect(call.stops.map((x) => x.externalId).sort()).toEqual(["a", "b", "c", "d"]);
    expect(call.stops.find((x) => x.externalId === "a")).toEqual({ externalId: "a", lat: AT(1).lat, lng: AT(1).lng, serviceMinutes: 5, window: { from: 600, to: 750 } });
    expect(call.stops.find((x) => x.externalId === "b")).toMatchObject({ serviceMinutes: 9, window: null });

    const plain = fakePlanner();
    await planDay(env, s.owner.p, input(s.drivers, false), plain.planner);
    expect(plain.seen[0]!.vehicles.map((v) => v.maxStops)).toEqual([10, 10]);

    const page = await readPlanPage(env, s.owner.p, DATE);
    expect(page.needsPin).toEqual([{ externalId: "nopin", name: "Name nopin", address: "nopin Test St" }]);
    expect(page.deliveries).toBe(5);
    expect(await s.stub.readPlan(s.organizationId, DATE)).toMatchObject({ pinKeys: { a: key(1), d: key(4) } });
    expect(Object.keys((await s.stub.readPlan(s.organizationId, DATE))!.pinKeys)).not.toContain("nopin");
  });

  it("names a stop the engine left out, with its reason, and keeps it off every route", async () => {
    const s = await setup("pl-unplaced", 1, 2);
    await s.put(sent("a"), sent("b"), sent("c"));
    expect(await planDay(env, s.owner.p, input(s.drivers), fakePlanner().planner)).toEqual({ routes: 1, stops: 2, unassigned: 1 });
    const page = await readPlanPage(env, s.owner.p, DATE);
    expect(page.plan!.unassigned).toEqual([{ externalId: "c", name: "Name c", address: "c Test St", reason: "Could not fit" }]);
    expect(page.plan!.publishGate).toEqual({ ok: false, reason: "1 delivery will not be on a route", count: 1 });
    disjoint(page);
  });

  it("refuses with a sentence and stores nothing", async () => {
    const s = await setup("pl-refuse");
    const { planner, seen } = fakePlanner();
    const refused = async (run: () => Promise<unknown>, text: string, status = 400) => {
      const error = await message(run());
      expect(error).toBeInstanceOf(AppError);
      expect((error as AppError).message).toBe(text);
      expect((error as AppError).status).toBe(status);
      expect(seen).toEqual([]);
      expect(await s.stub.readPlan(s.organizationId, DATE)).toBeNull();
    };
    await s.put(sent("a"));
    await refused(() => planDay(bare, s.owner.p, input(s.drivers)), "Planning is not available yet");
    await refused(() => planDay(env, s.owner.p, input([]), planner), "Choose at least one driver");
    await refused(() => planDay(env, s.owner.p, input(["usr_nobody"]), planner), "Choose only drivers who are active here");
    await refused(() => planDay(env, s.owner.p, { ...input(s.drivers), date: "tomorrow" }, planner), "Give the date as YYYY-MM-DD");

    const other = await org("pl-refuse-none");
    const d = await join(other.organizationId, "d@pl-refuse-none.example", "driver");
    await saveDriver(env, other.owner.p, d.p.userId, { code: null, shiftStart: "09:00", shiftEnd: "17:00", maxStops: 5, active: true });
    const refusedThere = async (run: () => Promise<unknown>, text: string) => {
      expect((await message(run()))?.message).toBe(text);
      expect(await orgFor(env, other.organizationId).readPlan(other.organizationId, DATE)).toBeNull();
    };
    await refusedThere(() => planDay(env, other.owner.p, input([d.p.userId]), planner), "Set the start point in Settings first");
    await saveStartPoint(env, other.owner.p, { name: "Depot", address: { line: "1 Depot Rd" }, point: { lat: 43.5, lng: -79.5 } });
    await refusedThere(() => planDay(env, other.owner.p, input([d.p.userId]), planner), "No deliveries with a pin to plan on this day");
    await orgFor(env, other.organizationId).putDeliveries(other.organizationId, [sent("p", { point: null })], KEY, "api");
    await refusedThere(() => planDay(env, other.owner.p, input([d.p.userId]), planner), "No deliveries with a pin to plan on this day");
    expect(seen).toEqual([]);
  });

  it("refuses a start point that has no pin", async () => {
    const s = await setup("pl-nopin-start");
    await s.put(sent("a"));
    await saveStartPoint(env, s.owner.p, { name: "Depot", address: { line: "1 Depot Rd" }, point: null });
    const { planner, seen } = fakePlanner();
    expect((await message(planDay(env, s.owner.p, input(s.drivers), planner)))?.message).toBe("Set the start point in Settings first");
    expect(seen).toEqual([]);
  });

  it("refuses more deliveries than one plan holds", async () => {
    const s = await setup("pl-many");
    const many = Array.from({ length: MAX_PLAN_STOPS + 1 }, (_, i) => sent(`m${i}`, { point: AT(i % 50) }));
    for (let i = 0; i < many.length; i += 200) await s.put(...many.slice(i, i + 200));
    const { planner, seen } = fakePlanner();
    expect((await message(planDay(env, s.owner.p, input(s.drivers), planner)))?.message).toBe(`Plan at most ${MAX_PLAN_STOPS} deliveries at once`);
    expect(seen).toEqual([]);
  });

  it("answers 503 and leaves an earlier draft alone when the planner is down", async () => {
    const s = await setup("pl-down");
    await s.put(sent("a"), sent("b"));
    await planDay(env, s.owner.p, input(s.drivers), fakePlanner().planner);
    const before = await s.stub.readPlan(s.organizationId, DATE);
    const down = fakePlanner({ plan: async () => { throw new PlannerUnavailable(); } });
    const error = await message(planDay(env, s.owner.p, input([s.drivers[0]!]), down.planner));
    expect(error).toMatchObject({ message: "The planner is not available, try again", status: 503 });
    expect(await s.stub.readPlan(s.organizationId, DATE)).toEqual(before);
  });

  it("passes a refused request on as a sentence and keeps an earlier draft", async () => {
    const s = await setup("pl-rejected");
    await s.put(sent("a"), sent("b"));
    await planDay(env, s.owner.p, input(s.drivers), fakePlanner().planner);
    const before = await s.stub.readPlan(s.organizationId, DATE);
    const refusing = fakePlanner({ plan: async () => { throw new PlannerRejected(); } });
    const error = await message(planDay(env, s.owner.p, input([s.drivers[0]!]), refusing.planner));
    expect(error).toMatchObject({ message: new PlannerRejected().message, name: "ValidationError" });
    expect(await s.stub.readPlan(s.organizationId, DATE)).toEqual(before);
  });

  it("refuses a driver who is deactivated, and replaces a published plan with a draft", async () => {
    const s = await setup("pl-active");
    await s.put(sent("a"), sent("b"));
    await saveDriver(env, s.owner.p, s.drivers[1]!, { code: "D1", shiftStart: "09:00", shiftEnd: "17:00", maxStops: 10, active: false });
    expect((await message(planDay(env, s.owner.p, input(s.drivers), fakePlanner().planner)))?.message).toBe("Choose only drivers who are active here");
    await planDay(env, s.owner.p, input([s.drivers[0]!]), fakePlanner().planner);
    await publish(env, s.owner.p, { date: DATE, anyway: false });
    await planDay(env, s.owner.p, input([s.drivers[0]!]), fakePlanner().planner);
    expect((await readPlanPage(env, s.owner.p, DATE)).plan).toMatchObject({ status: "draft", publishedAt: null });
  });

  it("keeps one whole plan when two are made together", async () => {
    const s = await setup("pl-double");
    await s.put(sent("a"), sent("b"), sent("c"));
    await Promise.all([planDay(env, s.owner.p, input(s.drivers), fakePlanner().planner), planDay(env, s.owner.p, input([s.drivers[0]!]), fakePlanner().planner)]);
    const page = await readPlanPage(env, s.owner.p, DATE);
    expect(idsOn(page).sort()).toEqual(["a", "b", "c"]);
    disjoint(page);
  });

  it("reports the planner as configured only with its address or binding set", async () => {
    const s = await setup("pl-config");
    expect((await readPlanPage(bare, s.owner.p, DATE)).configured).toBe(false);
    expect((await readPlanPage(env, s.owner.p, DATE)).configured).toBe(true);
    expect((await readPlanPage({ ...bare, PLANNER_URL: "http://planner.test" }, s.owner.p, DATE)).configured).toBe(true);
  });
});

describe("editing a plan", () => {
  async function planned(slug: string) {
    const s = await setup(slug);
    await s.put(sent("a", { point: AT(1) }), sent("b", { point: AT(2) }), sent("c", { point: AT(3) }), sent("d", { point: AT(4) }));
    await planDay(env, s.owner.p, input(s.drivers), fakePlanner().planner);
    return s;
  }

  it("moves a stop and asks for the legs from the start point through the new order", async () => {
    const s = await planned("pl-move");
    const f = fakePlanner();
    await moveStop(env, s.owner.p, { date: DATE, externalId: "a", toDriverId: s.drivers[1]!, position: 1 }, f.planner);
    const page = await readPlanPage(env, s.owner.p, DATE);
    const [r0, r1] = page.plan!.routes;
    expect(r0!.stops.map((x) => x.externalId)).toEqual(["c"]);
    expect(r1!.stops.map((x) => x.externalId)).toEqual(["b", "a", "d"]);
    expect(f.legCalls).toEqual([
      { start: { lat: 43.5, lng: -79.5 }, stops: [AT(3)] },
      { start: { lat: 43.5, lng: -79.5 }, stops: [AT(2), AT(1), AT(4)] },
    ]);
    expect(r1!.stops.map((x) => x.arrival)).toEqual([540 + 7, 547 + 5 + 7, 559 + 5 + 7]);
    expect(r1!.driveMinutes).toBe(21);
    disjoint(page);
    expect((await s.sql("SELECT action FROM audit_log WHERE action = 'route_edited'")).length).toBe(1);
  });

  it("leaves the plan as it was when the legs cannot be fetched", async () => {
    const s = await planned("pl-move-down");
    const before = await s.stub.readPlan(s.organizationId, DATE);
    const f = fakePlanner({ legs: async () => { throw new PlannerUnavailable(); } });
    const error = await message(moveStop(env, s.owner.p, { date: DATE, externalId: "a", toDriverId: s.drivers[1]!, position: 0 }, f.planner));
    expect(error).toMatchObject({ message: "The planner is not available, try again", status: 503 });
    expect(await s.stub.readPlan(s.organizationId, DATE)).toEqual(before);
  });

  it("passes a refused request on as a sentence when moving or placing, and stores nothing", async () => {
    const s = await planned("pl-move-rejected");
    await s.put(sent("late", { point: AT(9) }));
    const before = await s.stub.readPlan(s.organizationId, DATE);
    const refusing = fakePlanner({ legs: async () => { throw new PlannerRejected(); } });
    const sentence = new PlannerRejected().message;
    const moved = await message(moveStop(env, s.owner.p, { date: DATE, externalId: "a", toDriverId: s.drivers[1]!, position: 0 }, refusing.planner));
    expect(moved).toMatchObject({ message: sentence, name: "ValidationError" });
    const placed = await message(placeOnRoute(env, s.owner.p, { date: DATE, externalId: "late", toDriverId: s.drivers[1]! }, refusing.planner));
    expect(placed).toMatchObject({ message: sentence, name: "ValidationError" });
    expect(await s.stub.readPlan(s.organizationId, DATE)).toEqual(before);
  });

  it("refuses a move with no plan, an unknown stop, or a driver who is not active", async () => {
    const s = await setup("pl-move-bad");
    await s.put(sent("a"), sent("b"));
    const f = fakePlanner();
    const move = (over: Partial<Parameters<typeof moveStop>[2]> = {}) => moveStop(env, s.owner.p, { date: DATE, externalId: "a", toDriverId: s.drivers[0]!, position: 0, ...over }, f.planner);
    expect((await message(move()))?.message).toBe("There is no plan for that day");
    await planDay(env, s.owner.p, input(s.drivers), fakePlanner().planner);
    expect((await message(move({ externalId: "nope" })))?.message).toBe("That delivery is not in this plan");
    expect((await message(move({ toDriverId: "usr_nobody" })))?.message).toBe("Choose only drivers who are active here");
    await saveDriver(env, s.owner.p, s.drivers[1]!, { code: "D1", shiftStart: "09:00", shiftEnd: "17:00", maxStops: 10, active: false });
    expect((await message(move({ toDriverId: s.drivers[1]! })))?.message).toBe("Choose only drivers who are active here");
    expect(f.legCalls).toEqual([]);
  });

  it("moves a stop the engine left out onto a route", async () => {
    const s = await setup("pl-move-unplaced", 1, 1);
    await s.put(sent("a"), sent("b"));
    await planDay(env, s.owner.p, input(s.drivers), fakePlanner().planner);
    expect((await readPlanPage(env, s.owner.p, DATE)).plan!.unassigned.map((u) => u.externalId)).toEqual(["b"]);
    await moveStop(env, s.owner.p, { date: DATE, externalId: "b", toDriverId: s.drivers[0]!, position: 0 }, fakePlanner().planner);
    const page = await readPlanPage(env, s.owner.p, DATE);
    expect(idsOn(page)).toEqual(["b", "a"]);
    expect(page.plan!.unassigned).toEqual([]);
    disjoint(page);
  });

  it("publishes once, and refuses unassigned stops unless told to go ahead", async () => {
    const s = await setup("pl-publish", 1, 1);
    await s.put(sent("a"), sent("b"), sent("nopin", { point: null }));
    await planDay(env, s.owner.p, input(s.drivers), fakePlanner().planner);
    expect((await message(publish(env, s.owner.p, { date: DATE, anyway: false })))?.message).toBe("2 deliveries will not be on a route");
    expect((await readPlanPage(env, s.owner.p, DATE)).plan!.status).toBe("draft");
    await publish(env, s.owner.p, { date: DATE, anyway: true });
    const page = await readPlanPage(env, s.owner.p, DATE);
    expect(page.plan).toMatchObject({ status: "published" });
    expect(page.plan!.publishedAt).toBeGreaterThan(0);
    expect((await message(publish(env, s.owner.p, { date: DATE, anyway: true })))?.message).toBe("That day is already published");
    expect(await s.stub.plannedDriversByStop(s.organizationId, DATE)).toEqual({ a: s.drivers[0] });
    const none = await setup("pl-publish-none");
    expect((await message(publish(env, none.owner.p, { date: DATE, anyway: true })))?.message).toBe("There is no plan for that day");
  });

  it("publishes without asking when every delivery is on a route", async () => {
    const s = await planned("pl-publish-ok");
    await publish(env, s.owner.p, { date: DATE, anyway: false });
    expect((await readPlanPage(env, s.owner.p, DATE)).plan!.status).toBe("published");
  });

  it("shows a delivery removed after publishing, in its route and in the removed list", async () => {
    const s = await planned("pl-removed");
    await publish(env, s.owner.p, { date: DATE, anyway: false });
    await s.stub.removeDeliveries(s.organizationId, [{ externalId: "b", revision: 2 }], KEY, "api");
    await s.put(sent("d", { revision: 2, date: "2036-05-07" }));
    const page = await readPlanPage(env, s.owner.p, DATE);
    expect(page.plan!.removed.map((r) => r.externalId).sort()).toEqual(["b", "d"]);
    const stops = page.plan!.routes.flatMap((r) => r.stops);
    expect(stops.find((x) => x.externalId === "b")).toMatchObject({ change: "removed", detailsRemoved: true, name: "Details removed", address: "" });
    expect(stops.find((x) => x.externalId === "a")!.change).toBeNull();
    expect(idsOn(page).sort()).toEqual(["a", "b", "c", "d"]);
  });

  it("lists a delivery added after publishing as not on a route, and places it on a route", async () => {
    const s = await planned("pl-added");
    await publish(env, s.owner.p, { date: DATE, anyway: false });
    await s.put(sent("late", { point: AT(9) }), sent("late-nopin", { point: null }));
    let page = await readPlanPage(env, s.owner.p, DATE);
    expect(page.plan!.notOnRoute).toEqual([{ externalId: "late", name: "Name late", address: "late Test St" }]);
    expect(page.needsPin.map((n) => n.externalId)).toEqual(["late-nopin"]);

    const f = fakePlanner();
    await placeOnRoute(env, s.owner.p, { date: DATE, externalId: "late", toDriverId: s.drivers[1]! }, f.planner);
    page = await readPlanPage(env, s.owner.p, DATE);
    expect(page.plan!.routes[1]!.stops.map((x) => x.externalId)).toEqual(["b", "d", "late"]);
    expect(page.plan!.routes[1]!.stops.at(-1)).toMatchObject({ change: null });
    expect(page.plan!.notOnRoute).toEqual([]);
    expect(page.plan!.status).toBe("published");
    expect(f.legCalls).toEqual([{ start: { lat: 43.5, lng: -79.5 }, stops: [AT(2), AT(4), AT(9)] }]);
    disjoint(page);
  });

  it("refuses to place a delivery with no pin, one already planned, one on another day, or none at all", async () => {
    const s = await planned("pl-place-bad");
    await s.put(sent("nopin", { point: null }), sent("later", { date: "2036-05-07" }));
    const f = fakePlanner();
    const place = (externalId: string) => placeOnRoute(env, s.owner.p, { date: DATE, externalId, toDriverId: s.drivers[0]! }, f.planner);
    expect((await message(place("nopin")))?.message).toBe("That delivery has no pin yet");
    expect((await message(place("later")))?.message).toBe("That delivery is not on this day");
    expect((await message(place("a")))?.message).toBe("That delivery is already in this plan");
    expect((await message(place("ghost")))?.message).toBe("That delivery is not on this day");
    expect(f.legCalls).toEqual([]);
  });

  it("shows a delivery whose pin moved as an address change, and a placed one as unchanged", async () => {
    const s = await planned("pl-pinmoved");
    await s.put(sent("a", { revision: 2, point: AT(30) }));
    const page = await readPlanPage(env, s.owner.p, DATE);
    expect(page.plan!.routes.flatMap((r) => r.stops).filter((x) => x.change).map((x) => [x.externalId, x.change])).toEqual([["a", "address changed"]]);
  });

  it("lists a stop whose details clean-up erased by its id, without a change", async () => {
    const s = await planned("pl-erased");
    await s.sql("UPDATE delivery SET data = NULL, address_key = NULL WHERE external_id = 'c'");
    const page = await readPlanPage(env, s.owner.p, DATE);
    const stop = page.plan!.routes.flatMap((r) => r.stops).find((x) => x.externalId === "c")!;
    expect(stop).toMatchObject({ name: "Details removed", address: "", detailsRemoved: true, change: null, lat: null, lng: null });
    expect(page.plan!.removed).toEqual([]);
    expect(page.deliveries).toBe(3);
  });

  it("shows a driver who is no longer active, without crashing", async () => {
    const s = await planned("pl-gone");
    await saveDriver(env, s.owner.p, s.drivers[1]!, { code: "D1", shiftStart: "09:00", shiftEnd: "17:00", maxStops: 10, active: false });
    const page = await readPlanPage(env, s.owner.p, DATE);
    expect(page.drivers.map((d) => d.driverId)).toEqual([s.drivers[0]]);
    const gone = page.plan!.routes[1]!;
    expect(gone.driver).toEqual({ driverId: s.drivers[1], label: "Driver no longer active", shiftStart: 540, shiftEnd: 1020 });
    expect(gone.stops.map((x) => x.externalId)).toEqual(["b", "d"]);
  });

  it("warns when a route ends after its shift", async () => {
    const s = await setup("pl-late", 1, 10);
    await s.put(sent("a", { serviceMinutes: 240 }), sent("b", { serviceMinutes: 240 }), sent("c", { serviceMinutes: 240 }));
    const plan = fakePlanner({
      plan: async (i) => ({ routes: [{ driverId: i.vehicles[0]!.driverId, stops: i.stops.map((x, n) => ({ externalId: x.externalId, arrival: 600 + n * 250, legMinutes: 10 })), driveMinutes: 30, distanceMetres: 0 }], unassigned: [], engine: "fake" }),
    });
    await planDay(env, s.owner.p, input(s.drivers), plan.planner);
    const route = (await readPlanPage(env, s.owner.p, DATE)).plan!.routes[0]!;
    expect(route.finish).toBe(600 + 500 + 240);
    expect(route.warning).toBe("Finishes 320 minutes after the end of the shift");
  });

  it("returns no email, phone or notes anywhere", async () => {
    const s = await setup("pl-private");
    await s.put(sent("a", { email: "secret.person@example.com", phone: "555-0100-secret", notes: "gate code 9999 secret" }));
    await planDay(env, s.owner.p, input(s.drivers), fakePlanner().planner);
    const text = JSON.stringify(await readPlanPage(env, s.owner.p, DATE));
    for (const hidden of ["secret.person", "555-0100", "gate code", "9999"]) expect(text).not.toContain(hidden);
  });
});

describe("who may plan", () => {
  it("lets owner, admin and dispatcher in, and keeps a driver out of every door", async () => {
    const s = await setup("pl-roles");
    await s.put(sent("a"), sent("b"));
    const f = fakePlanner();
    for (const role of ["admin", "dispatcher"] as const) {
      const who = await join(s.organizationId, `${role}@pl-roles.example`, role);
      await planDay(env, who.p, input(s.drivers), f.planner);
      await moveStop(env, who.p, { date: DATE, externalId: "a", toDriverId: s.drivers[0]!, position: 0 }, f.planner);
      expect((await readPlanPage(env, who.p, DATE)).plan).not.toBeNull();
    }
    const rider = await join(s.organizationId, "rider@pl-roles.example", "driver");
    const doors = [
      () => readPlanPage(env, rider.p, DATE),
      () => planDay(env, rider.p, input(s.drivers), f.planner),
      () => moveStop(env, rider.p, { date: DATE, externalId: "a", toDriverId: s.drivers[0]!, position: 0 }, f.planner),
      () => publish(env, rider.p, { date: DATE, anyway: true }),
      () => placeOnRoute(env, rider.p, { date: DATE, externalId: "a", toDriverId: s.drivers[0]! }, f.planner),
    ];
    const calls = f.seen.length + f.legCalls.length;
    for (const door of doors) await expect(door()).rejects.toThrow(ForbiddenError);
    expect(f.seen.length + f.legCalls.length).toBe(calls);
    expect((await readPlanPage(env, s.owner.p, DATE)).plan!.status).toBe("draft");
  });

  it("keeps one organization's plan from another", async () => {
    const a = await setup("pl-iso-a");
    const b = await setup("pl-iso-b");
    await a.put(sent("a"));
    await planDay(env, a.owner.p, input(a.drivers), fakePlanner().planner);
    expect((await readPlanPage(env, b.owner.p, DATE)).plan).toBeNull();
  });
});
