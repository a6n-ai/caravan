import { describe, expect, it } from "vitest";
import type { PlanPage, PlanRouteRow, PlanStopRow } from "../src/shared/console";
import { CHANGE_TEXT, clock, moveTarget, parsePlanSearch, planActionLabel, publishSentence, routeColour, routeLine, routePins, ROUTE_COLOURS, summaryLine, totalsLine } from "../src/shared/plan-view";
import { stopPinLabel } from "../src/shared/pins";

const stop = (externalId: string, position: number, over: Partial<PlanStopRow> = {}): PlanStopRow => ({
  externalId,
  position,
  arrival: 540 + position * 15,
  name: externalId,
  address: "1 Main St",
  detailsRemoved: false,
  lat: 43.65,
  lng: -79.38,
  change: null,
  ...over,
});
const route = (driverId: string, label: string, stops: PlanStopRow[], over: Partial<PlanRouteRow> = {}): PlanRouteRow => ({
  driver: { driverId, label, shiftStart: 540, shiftEnd: 1020 },
  stops,
  driveMinutes: 50,
  finish: stops.length ? 600 : null,
  warning: null,
  ...over,
});
const page = (over: Partial<PlanPage> = {}, plan: Partial<NonNullable<PlanPage["plan"]>> | null = null): PlanPage => ({
  date: "2026-12-14",
  configured: true,
  startPoint: { lat: 43.6, lng: -79.4 },
  drivers: [{ driverId: "d1", label: "D1", shiftStart: 540, shiftEnd: 1020 }],
  deliveries: 12,
  needsPin: [],
  plan: plan && { status: "draft", plannedAt: 1, publishedAt: null, engine: "t", routes: [], unassigned: [], notOnRoute: [], removed: [], publishGate: { ok: true }, ...plan },
  ...over,
});

describe("parsePlanSearch", () => {
  it("keeps a real date only", () => {
    expect(parsePlanSearch({ date: "2026-12-09" })).toEqual({ date: "2026-12-09" });
    for (const date of ["2026-02-30", "tomorrow", "", 20261209, null, undefined]) expect(parsePlanSearch({ date })).toEqual({});
    expect(parsePlanSearch({ date: "2026-12-09", view: "map", pin: "not_found" })).toEqual({ date: "2026-12-09" });
  });
});

describe("routePins", () => {
  it("numbers stops per route from 1, colours by route, and skips a stop without a point", () => {
    const pins = routePins(
      page({}, { routes: [route("d1", "D1", [stop("a", 0), stop("b", 1, { lat: null, lng: null }), stop("c", 2)]), route("d2", "D2", [stop("x", 0)])] }),
    );
    expect(pins.map((p) => [p.externalId, p.routeIndex, p.label, p.route, p.state])).toEqual([
      ["a", 0, "1", "D1", "found"],
      ["c", 0, "3", "D1", "found"],
      ["x", 1, "1", "D2", "found"],
    ]);
  });
  it("is empty before planning", () => {
    expect(routePins(page())).toEqual([]);
  });
});

describe("stopPinLabel", () => {
  it("names the stop and the driver label, never a person or an address", () => {
    expect(stopPinLabel("3", "D1")).toBe("Stop 3 of route D1");
  });
});

describe("clock", () => {
  it("prints hours and minutes with two digits and wraps nothing", () => {
    expect(clock(0)).toBe("00:00");
    expect(clock(545)).toBe("09:05");
    expect(clock(1500)).toBe("25:00");
  });
});

describe("summaryLine", () => {
  it("counts with singulars", () => {
    expect(summaryLine(page({ deliveries: 128, needsPin: [1, 2, 3].map((n) => ({ externalId: `${n}`, name: "", address: "" })), drivers: [1, 2, 3, 4].map((n) => ({ driverId: `${n}`, label: `D${n}`, shiftStart: 0, shiftEnd: 1 })) }))).toBe(
      "128 deliveries, 3 need a pin, 4 drivers",
    );
    expect(summaryLine(page({ deliveries: 1, needsPin: [{ externalId: "a", name: "", address: "" }] }))).toBe("1 delivery, 1 needs a pin, 1 driver");
    expect(summaryLine(page({ deliveries: 0, drivers: [] }))).toBe("0 deliveries, 0 need a pin, 0 drivers");
  });
});

describe("planActionLabel", () => {
  it("says Plan again once a plan exists", () => {
    expect(planActionLabel(page())).toBe("Plan");
    expect(planActionLabel(page({}, {}))).toBe("Plan again");
  });
});

describe("publishSentence", () => {
  const routes = [route("d1", "D1", [stop("a", 0), stop("b", 1)]), route("d2", "D2", [stop("x", 0)])];
  it("names the date and the counts", () => {
    expect(publishSentence(page({}, { routes }))).toBe("Publish the routes for Dec 14, 2026: 2 routes, 3 stops.");
    expect(publishSentence(page({}, { routes: [route("d1", "D1", [stop("a", 0)])] }))).toBe("Publish the routes for Dec 14, 2026: 1 route, 1 stop.");
  });
  it("adds what will not be on a route when something is left out", () => {
    const gate = { ok: false as const, reason: "2 deliveries will not be on a route", count: 2 };
    expect(publishSentence(page({}, { routes, publishGate: gate }))).toBe("Publish the routes for Dec 14, 2026: 2 routes, 3 stops. 2 deliveries will not be on a route.");
  });
});

describe("routeColour", () => {
  it("never repeats within the palette and wraps after it", () => {
    expect(new Set(ROUTE_COLOURS).size).toBe(ROUTE_COLOURS.length);
    expect(new Set(Array.from({ length: ROUTE_COLOURS.length }, (_, i) => routeColour(i))).size).toBe(ROUTE_COLOURS.length);
    expect(routeColour(ROUTE_COLOURS.length)).toBe(routeColour(0));
    expect(routeColour(ROUTE_COLOURS.length + 2)).toBe(routeColour(2));
  });
});

describe("routeLine", () => {
  it("says stops, finish against the shift end, and drive time", () => {
    expect(routeLine(route("d1", "D1", [stop("a", 0), stop("b", 1)], { finish: 1030, driveMinutes: 95 }))).toBe("2 stops, finishes 17:10, shift ends 17:00, 95 min driving");
    expect(routeLine(route("d1", "D1", [stop("a", 0)], { finish: 545, driveMinutes: 1 }))).toBe("1 stop, finishes 09:05, shift ends 17:00, 1 min driving");
    expect(routeLine(route("d1", "D1", []))).toBe("No stops, shift 09:00 to 17:00");
  });
});

describe("totalsLine", () => {
  it("adds up routes, stops, drive time and what is left out", () => {
    const routes = [route("d1", "D1", [stop("a", 0), stop("b", 1)], { driveMinutes: 40 }), route("d2", "D2", [stop("x", 0)], { driveMinutes: 20 })];
    expect(totalsLine(page({}, { routes }))).toBe("2 routes, 3 stops, 60 min driving");
    expect(totalsLine(page({}, { routes, unassigned: [{ externalId: "u", name: "", address: "", reason: "r" }], notOnRoute: [{ externalId: "n", name: "", address: "" }] }))).toBe(
      "2 routes, 3 stops, 60 min driving, 2 not on a route",
    );
  });
});

describe("moveTarget", () => {
  it("is one place up or down inside the same route, none past the ends", () => {
    expect(moveTarget(1, 3, "up")).toBe(0);
    expect(moveTarget(1, 3, "down")).toBe(2);
    expect(moveTarget(0, 3, "up")).toBeNull();
    expect(moveTarget(2, 3, "down")).toBeNull();
  });
});

describe("CHANGE_TEXT", () => {
  it("has a sentence for each change a stop can show", () => {
    expect(CHANGE_TEXT).toEqual({ removed: "Removed", "address changed": "Address changed", "not on a route": "Not on a route" });
  });
});
