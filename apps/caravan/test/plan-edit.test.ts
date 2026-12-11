import { describe, expect, it } from "vitest";
import {
  applyMove,
  planChanges,
  publishGate,
  shiftWarning,
  withLegs,
  type DayDelivery,
  type StoredPlan,
  type StoredRoute,
} from "../src/shared/plan-edit";

const route = (driverId: string, ids: string[]): StoredRoute => ({
  driverId,
  shiftStart: 480,
  shiftEnd: 1020,
  driveMinutes: ids.length * 10,
  distanceMetres: 1000,
  stops: ids.map((externalId, i) => ({ externalId, arrival: 490 + i * 20, legMinutes: 10 })),
});

const plan = (): StoredPlan => ({
  date: "2026-12-14",
  status: "draft",
  engine: "test",
  routes: [route("d1", ["a", "b", "c"]), route("d2", ["x", "y"]), route("d3", [])],
  unassigned: [{ externalId: "u", reason: "Could not fit" }],
});

const ids = (r: StoredRoute) => r.stops.map((s) => s.externalId);

describe("applyMove", () => {
  it("moves a stop between routes and lists both drivers", () => {
    const before = plan();
    const result = applyMove(before, { externalId: "b", toDriverId: "d2", position: 1 });
    if ("problem" in result) throw new Error(result.problem);
    expect(ids(result.plan.routes[0]!)).toEqual(["a", "c"]);
    expect(ids(result.plan.routes[1]!)).toEqual(["x", "b", "y"]);
    expect(result.touched).toEqual(["d1", "d2"]);
    expect(result.plan.routes[1]!.stops[1]).toEqual({ externalId: "b", arrival: 510, legMinutes: 0 });
    expect(result.plan.routes[2]).toBe(before.routes[2]);
    expect(before).toEqual(plan());
  });

  it("moves an unassigned stop into a route", () => {
    const result = applyMove(plan(), { externalId: "u", toDriverId: "d3", position: 0 });
    if ("problem" in result) throw new Error(result.problem);
    expect(ids(result.plan.routes[2]!)).toEqual(["u"]);
    expect(result.plan.unassigned).toEqual([]);
    expect(result.touched).toEqual(["d3"]);
  });

  it("reorders within one route and lists the driver once", () => {
    const result = applyMove(plan(), { externalId: "a", toDriverId: "d1", position: 2 });
    if ("problem" in result) throw new Error(result.problem);
    expect(ids(result.plan.routes[0]!)).toEqual(["b", "c", "a"]);
    expect(result.touched).toEqual(["d1"]);
  });

  it("clamps the position", () => {
    const high = applyMove(plan(), { externalId: "a", toDriverId: "d2", position: 99 });
    const low = applyMove(plan(), { externalId: "a", toDriverId: "d2", position: -4 });
    if ("problem" in high || "problem" in low) throw new Error("unexpected problem");
    expect(ids(high.plan.routes[1]!)).toEqual(["x", "y", "a"]);
    expect(ids(low.plan.routes[1]!)).toEqual(["a", "x", "y"]);
  });

  it("rejects an unknown stop or driver", () => {
    expect(applyMove(plan(), { externalId: "nope", toDriverId: "d1", position: 0 })).toEqual({ problem: "That delivery is not in this plan" });
    expect(applyMove(plan(), { externalId: "a", toDriverId: "zz", position: 0 })).toEqual({ problem: "That driver is not in this plan" });
  });
});

describe("withLegs", () => {
  it("recomputes arrivals from the shift start with service times", () => {
    const r = withLegs(route("d1", ["a", "b", "c"]), [10, 5, 7], { a: 3, b: 4, c: 6 });
    expect(r.stops).toEqual([
      { externalId: "a", arrival: 490, legMinutes: 10 },
      { externalId: "b", arrival: 498, legMinutes: 5 },
      { externalId: "c", arrival: 509, legMinutes: 7 },
    ]);
    expect(r.driveMinutes).toBe(22);
    expect(r.distanceMetres).toBe(0);
  });

  it("takes zero legs for two stops on one point", () => {
    const r = withLegs(route("d1", ["a", "b"]), [12, 0], { a: 5, b: 5 });
    expect(r.stops.map((s) => s.arrival)).toEqual([492, 497]);
  });

  it("keeps an empty route empty", () => {
    const r = withLegs(route("d3", []), [], {});
    expect(r.stops).toEqual([]);
    expect(r.driveMinutes).toBe(0);
  });
});

const day = (externalId: string, over: Partial<DayDelivery> = {}): DayDelivery => ({
  externalId,
  removed: false,
  date: "2026-12-14",
  hasPin: true,
  pinKey: "1,1",
  ...over,
});

describe("planChanges", () => {
  const p = plan();
  const same = ["a", "b", "c", "x", "y", "u"].map((id) => day(id));
  const atPlan = Object.fromEntries(same.map((d) => [d.externalId, "1,1"]));

  it("reports nothing when nothing differs", () => {
    expect(planChanges(p, same, atPlan)).toEqual([]);
  });

  it("reports removed and moved-to-another-date stops", () => {
    const today = same.map((d) => (d.externalId === "a" ? day("a", { removed: true }) : d.externalId === "x" ? day("x", { date: "2026-12-15" }) : d));
    expect(planChanges(p, today, atPlan)).toEqual([
      { externalId: "a", kind: "removed" },
      { externalId: "x", kind: "removed" },
    ]);
  });

  it("reports a removed stop that was unassigned", () => {
    const today = same.map((d) => (d.externalId === "u" ? day("u", { removed: true }) : d));
    expect(planChanges(p, today, atPlan)).toEqual([{ externalId: "u", kind: "removed" }]);
  });

  it("reports a new delivery on the date with a pin", () => {
    const today = [...same, day("new"), day("nopin", { hasPin: false, pinKey: "" }), day("gone", { removed: true }), day("later", { date: "2026-12-20" })];
    expect(planChanges(p, today, atPlan)).toEqual([{ externalId: "new", kind: "not on a route" }]);
  });

  it("reports a changed pin", () => {
    const today = same.map((d) => (d.externalId === "c" ? day("c", { pinKey: "2,2" }) : d));
    expect(planChanges(p, today, atPlan)).toEqual([{ externalId: "c", kind: "address changed" }]);
  });

  it("ignores a planned stop with no details", () => {
    expect(planChanges(p, same.filter((d) => d.externalId !== "b"), atPlan)).toEqual([]);
  });

  it("orders removed, then not on a route, then address changed", () => {
    const today = [
      day("new"),
      ...same.map((d) => (d.externalId === "c" ? day("c", { pinKey: "2,2" }) : d.externalId === "y" ? day("y", { removed: true }) : d)),
    ];
    expect(planChanges(p, today, atPlan).map((c) => c.kind)).toEqual(["removed", "not on a route", "address changed"]);
  });
});

describe("publishGate", () => {
  const withUnassigned = (n: number): StoredPlan => ({
    ...plan(),
    unassigned: Array.from({ length: n }, (_, i) => ({ externalId: `u${i}`, reason: "r" })),
  });

  it("passes with nothing left over", () => {
    expect(publishGate(withUnassigned(0), 0)).toEqual({ ok: true });
  });

  it("refuses with the count", () => {
    expect(publishGate(withUnassigned(2), 1)).toEqual({ ok: false, reason: "3 deliveries will not be on a route", count: 3 });
    expect(publishGate(withUnassigned(1), 0)).toEqual({ ok: false, reason: "1 delivery will not be on a route", count: 1 });
    expect(publishGate(withUnassigned(0), 1)).toEqual({ ok: false, reason: "1 delivery will not be on a route", count: 1 });
  });
});

describe("shiftWarning", () => {
  const r = (arrival: number): StoredRoute => ({ ...route("d1", ["a"]), shiftEnd: 600, stops: [{ externalId: "a", arrival, legMinutes: 5 }] });

  it("is quiet before and exactly at the end", () => {
    expect(shiftWarning(r(580), { a: 10 })).toBeNull();
    expect(shiftWarning(r(590), { a: 10 })).toBeNull();
    expect(shiftWarning(route("d3", []), {})).toBeNull();
  });

  it("names the minutes after the end", () => {
    expect(shiftWarning(r(615), { a: 10 })).toBe("Finishes 25 minutes after the end of the shift");
    expect(shiftWarning(r(591), { a: 10 })).toBe("Finishes 1 minute after the end of the shift");
  });
});
