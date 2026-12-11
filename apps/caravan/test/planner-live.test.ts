import { describe, expect, it } from "vitest";
import { httpPlanner, PlannerRejected } from "../src/core/planner";
import { evenCap, MAX_PLAN_STOPS, UNPLACED, type PlanInput, type PlanOutput } from "../src/shared/plan";
import { DEPOT, syntheticDay } from "../scripts/synthetic-day";

// Runs only against a real engine: docker run --rm -d -p 8080:8080 caravan-planner:local
//   PLANNER_URL=http://localhost:8080 npx vitest run test/planner-live.test.ts --maxWorkers=2
const url = (globalThis as { process?: { env: Record<string, string | undefined> } }).process?.env.PLANNER_URL;
const DAY_SECONDS = 120_000;
const far = { lat: 0, lng: 0 };

function checkDay(input: PlanInput, out: PlanOutput) {
  const placed = out.routes.flatMap((r) => r.stops.map((s) => s.externalId));
  const unassigned = out.unassigned.map((u) => u.externalId);
  // Every stop exactly once: on a route or listed as not placed.
  expect([...placed, ...unassigned].sort()).toEqual(input.stops.map((s) => s.externalId).sort());
  expect(out.routes).toHaveLength(input.vehicles.length);
  const byId = new Map(input.stops.map((s) => [s.externalId, s]));
  out.routes.forEach((route, i) => {
    const vehicle = input.vehicles[i];
    expect(route.driverId).toBe(vehicle.driverId);
    expect(route.stops.length).toBeLessThanOrEqual(vehicle.maxStops);
    route.stops.forEach((s, j) => {
      if (j > 0) expect(s.arrival).toBeGreaterThan(route.stops[j - 1].arrival);
      expect(s.arrival).toBeGreaterThanOrEqual(vehicle.shiftStart);
      expect(s.legMinutes).toBeGreaterThanOrEqual(0);
      const window = byId.get(s.externalId)!.window;
      // Arrivals are rounded to whole minutes, so a minute either side of a window is the same arrival.
      if (window) {
        expect(s.arrival).toBeGreaterThanOrEqual(window.from - 1);
        expect(s.arrival).toBeLessThanOrEqual(window.to + 1);
      }
    });
    const last = route.stops.at(-1);
    if (last) expect(last.arrival + byId.get(last.externalId)!.serviceMinutes).toBeLessThanOrEqual(vehicle.shiftEnd + 1);
    if (route.stops.length > 0) {
      expect(route.driveMinutes).toBeGreaterThan(0);
      expect(route.distanceMetres).toBeGreaterThan(0);
    }
  });
}

describe.skipIf(!url)("httpPlanner against the real engine", () => {
  const planner = () => httpPlanner(url!, undefined, 120_000);

  it("plans the 150-stop synthetic day: every stop placed once or listed, shifts and caps respected", async () => {
    const input = syntheticDay(150);
    const t0 = Date.now();
    const out = await planner().plan(input);
    console.log(`live: 150 stops planned in ${Date.now() - t0} ms, ${out.unassigned.length} not placed`);
    checkDay(input, out);
    // The day is built to fit; a mass of unassigned stops would mean the engine or the mapping is wrong.
    expect(out.unassigned.length).toBeLessThan(15);
  }, DAY_SECONDS);

  it("plans a day at MAX_PLAN_STOPS well inside the adapter's 60 s", async () => {
    const input = syntheticDay(MAX_PLAN_STOPS);
    const t0 = Date.now();
    const out = await httpPlanner(url!, undefined, 60_000).plan(input);
    console.log(`live: ${MAX_PLAN_STOPS} stops planned in ${Date.now() - t0} ms, ${out.unassigned.length} not placed`);
    checkDay(input, out);
    expect(out.unassigned.length).toBeLessThan(MAX_PLAN_STOPS / 10);
  }, DAY_SECONDS);

  it("keeps every route at or under evenCap when the cap is applied", async () => {
    const day = syntheticDay(150);
    const cap = evenCap(day.stops.length, day.vehicles.length, 60);
    const input = { ...day, vehicles: day.vehicles.map((v) => ({ ...v, maxStops: cap })) };
    const out = await planner().plan(input);
    checkDay(input, out);
    for (const route of out.routes) expect(route.stops.length).toBeLessThanOrEqual(cap);
  }, DAY_SECONDS);

  it("gives a positive whole drive time for each of 5 stops", async () => {
    const { stops } = syntheticDay(5);
    const legs = await planner().legs(DEPOT, stops);
    expect(legs).toHaveLength(5);
    for (const minutes of legs) {
      expect(Number.isInteger(minutes)).toBe(true);
      expect(minutes).toBeGreaterThan(0);
    }
  }, 30_000);

  it("leaves a stop outside the map unassigned while every other stop is planned", async () => {
    const day = syntheticDay(20);
    const input = { ...day, stops: day.stops.map((s, i) => (i === 7 ? { ...s, ...far, window: null } : s)) };
    const t0 = Date.now();
    const out = await planner().plan(input);
    expect(Date.now() - t0).toBeLessThan(30_000);
    expect(out.unassigned).toEqual([{ externalId: "s7", reason: UNPLACED }]);
    checkDay(input, out);
    expect(out.routes.flatMap((r) => r.stops)).toHaveLength(19);
  }, 60_000);

  it("rejects a day whose starting point is outside the map", async () => {
    const t0 = Date.now();
    const err = await planner().plan({ ...syntheticDay(20), start: far }).catch((e) => e);
    expect(err).toBeInstanceOf(PlannerRejected);
    expect(Date.now() - t0).toBeLessThan(30_000);
  }, 60_000);

  it("rejects drive times to a point outside the map", async () => {
    await expect(planner().legs(DEPOT, [far])).rejects.toBeInstanceOf(PlannerRejected);
  }, 30_000);
});
