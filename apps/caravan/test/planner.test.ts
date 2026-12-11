import { describe, expect, it, vi } from "vitest";
import { httpPlanner, PlannerRejected, PlannerUnavailable } from "../src/core/planner";
import allFarAnswer from "../../planner/fixtures/plan-all-far-answer.json";
import allFarRequest from "../../planner/fixtures/plan-all-far-request.json";
import planAnswer from "../../planner/fixtures/plan-answer.json";
import farAnswer from "../../planner/fixtures/plan-far-answer.json";
import farRequest from "../../planner/fixtures/plan-far-request.json";
import farVehicleAnswer from "../../planner/fixtures/plan-far-vehicle-answer.json";
import farVehicleRequest from "../../planner/fixtures/plan-far-vehicle-request.json";
import planRequest from "../../planner/fixtures/plan-request.json";
import routeAnswer from "../../planner/fixtures/route-answer.json";
import { evenCap, MAX_PLAN_STOPS, UNPLACED, WINDOW_UNMET, type PlanInput, type PlanStop } from "../src/shared/plan";

const stop = (i: number, window: PlanStop["window"] = null): PlanStop => ({ externalId: `s${i}`, lat: 43 + i / 100, lng: -79 - i / 100, serviceMinutes: 3, window });
const input = (n: number, maxStops = 60): PlanInput => ({
  start: { lat: 43, lng: -79 },
  vehicles: [
    { driverId: "d1", shiftStart: 540, shiftEnd: 1020, maxStops },
    { driverId: "d2", shiftStart: 480, shiftEnd: 960, maxStops },
  ],
  stops: Array.from({ length: n }, (_, i) => stop(i, i === 1 ? { from: 600, to: 660 } : null)),
});

function fake(reply: unknown, status = 200) {
  const calls: { url: string; body: any }[] = [];
  const fetcher = (async (req: Request) => {
    const text = req.method === "POST" ? await req.text() : "";
    calls.push({ url: req.url, body: text ? JSON.parse(text) : null });
    return typeof reply === "string" ? new Response(reply, { status }) : Response.json(reply, { status });
  }) as unknown as typeof fetch;
  return { fetcher, calls };
}

const answer = {
  routes: [
    {
      vehicle: 1,
      duration: 601,
      distance: 12345,
      steps: [
        { type: "start", arrival: 28800, duration: 0 },
        { type: "job", id: 2, arrival: 29400, duration: 600 },
        { type: "job", id: 0, arrival: 30000, duration: 1201 },
        { type: "job", id: 1, arrival: 30630, duration: 1500 },
        { type: "end", arrival: 31000, duration: 1800 },
      ],
    },
  ],
  unassigned: [],
};

describe("httpPlanner.plan", () => {
  it("sends vehicles with shift windows in seconds, max_tasks as given, and jobs with service seconds", async () => {
    const f = fake(answer);
    await httpPlanner("http://p", f.fetcher).plan(input(10));
    expect(f.calls[0].url).toBe("http://p/plan");
    const b = f.calls[0].body;
    expect(b.vehicles[0]).toMatchObject({ id: 0, start: [-79, 43], time_window: [32400, 61200] });
    expect(b.vehicles[1].time_window).toEqual([28800, 57600]);
    // The cap for an even split is the service's to apply, so a plan without it really is uncapped.
    expect(b.vehicles.map((v: any) => v.max_tasks)).toEqual([60, 60]);
    expect(b.jobs).toHaveLength(10);
    expect(b.jobs[0]).toMatchObject({ id: 0, location: [-79, 43], service: 180 });
    expect(b.jobs[0]).not.toHaveProperty("time_windows");
    expect(b.jobs[1].time_windows).toEqual([[36000, 39600]]);
    expect(JSON.stringify(b)).not.toContain("amount");
  });

  it("maps VROOM's answer back to external ids, arrival minutes and leg minutes", async () => {
    const out = await httpPlanner("http://p", fake(answer).fetcher).plan(input(3));
    expect(out.engine).toBeTruthy();
    expect(out.routes).toHaveLength(2);
    expect(out.routes[0]).toEqual({ driverId: "d1", stops: [], driveMinutes: 0, distanceMetres: 0 });
    expect(out.routes[1]).toEqual({
      driverId: "d2",
      stops: [
        { externalId: "s2", arrival: 490, legMinutes: 10 },
        { externalId: "s0", arrival: 500, legMinutes: 11 },
        { externalId: "s1", arrival: 511, legMinutes: 5 },
      ],
      driveMinutes: 11,
      distanceMetres: 12345,
    });
  });

  it("names every unassigned stop with the honest reason", async () => {
    const f = fake({ routes: [], unassigned: [{ id: 1 }, { id: 0 }] });
    const out = await httpPlanner("http://p", f.fetcher).plan(input(2));
    // In the order the stops were sent, whatever order the engine named them in.
    expect(out.unassigned).toEqual([
      { externalId: "s0", reason: UNPLACED },
      { externalId: "s1", reason: WINDOW_UNMET },
    ]);
  });

  it("lists a stop the engine neither routed nor reported, so the counts always add up", async () => {
    const f = fake({ routes: [{ vehicle: 0, duration: 60, steps: [{ type: "start", arrival: 0, duration: 0 }, { type: "job", id: 0, arrival: 100, duration: 60 }, { type: "job", id: 9, arrival: 200, duration: 90 }] }], unassigned: [] });
    const out = await httpPlanner("http://p", f.fetcher).plan(input(3));
    const routed = out.routes.flatMap((r) => r.stops.map((s) => s.externalId));
    expect(routed).toEqual(["s0"]);
    expect(out.unassigned).toEqual([
      { externalId: "s1", reason: WINDOW_UNMET },
      { externalId: "s2", reason: UNPLACED },
    ]);
    expect(routed.length + out.unassigned.length).toBe(3);
  });

  it("does not call the engine with no stops or no drivers", async () => {
    const f = fake(answer);
    const planner = httpPlanner("http://p", f.fetcher);
    expect(await planner.plan({ ...input(0) })).toEqual({ routes: [], unassigned: [], engine: "vroom" });
    const none = await planner.plan({ ...input(2), vehicles: [] });
    expect(none.routes).toEqual([]);
    expect(none.unassigned.map((u) => u.externalId)).toEqual(["s0", "s1"]);
    expect(f.calls).toHaveLength(0);
  });

  it("refuses more than MAX_PLAN_STOPS before calling the engine", async () => {
    const f = fake(answer);
    const err = await httpPlanner("http://p", f.fetcher).plan(input(MAX_PLAN_STOPS + 1)).catch((e) => e);
    expect(err).not.toBeInstanceOf(PlannerUnavailable);
    expect(err.message).toBe("Plan at most 200 deliveries at once");
    expect(f.calls).toHaveLength(0);
  });

  it("is unavailable on a network error, a non-200, a body that is not VROOM's shape, or a timeout, and never leaks the body", async () => {
    const secret = "engine-secret-text";
    const hang = ((req: Request) => new Promise((_, rej) => req.signal.addEventListener("abort", () => rej(new Error(secret))))) as unknown as typeof fetch;
    const cases: [string, typeof fetch, number?][] = [
      ["network", (async () => { throw new Error(secret); }) as unknown as typeof fetch],
      ["500", fake(secret, 500).fetcher],
      ["shape", fake({ routes: "nope", note: secret }).fetcher],
      ["not json", fake(secret).fetcher],
      ["timeout", hang, 20],
    ];
    for (const [name, fetcher, timeout] of cases) {
      const err = await httpPlanner("http://p", fetcher, timeout).plan(input(3)).catch((e) => e);
      expect(err, name).toBeInstanceOf(PlannerUnavailable);
      expect(err.message, name).toBe("The planner is not available, try again");
    }
  });
});

describe("httpPlanner.legs", () => {
  const osrm = (...secs: number[]) => ({ routes: [{ legs: secs.map((duration) => ({ duration })) }] });

  it("asks OSRM for the ordered points and returns minutes", async () => {
    const f = fake(osrm(61, 0, 600));
    const out = await httpPlanner("http://p", f.fetcher).legs({ lat: 43, lng: -79 }, [
      { lat: 43.1, lng: -79.1 },
      { lat: 43.1, lng: -79.1 },
      { lat: 43.2, lng: -79.2 },
    ]);
    expect(out).toEqual([2, 0, 10]);
    const url = new URL(f.calls[0].url);
    expect(url.pathname).toBe("/route/v1/driving/-79,43;-79.1,43.1;-79.1,43.1;-79.2,43.2");
    expect(url.search).toBe("?overview=false");
  });

  it("gives one leg for one stop and no call for none", async () => {
    const f = fake(osrm(30));
    const p = httpPlanner("http://p", f.fetcher);
    expect(await p.legs({ lat: 1, lng: 1 }, [{ lat: 1, lng: 1 }])).toEqual([1]);
    expect(await p.legs({ lat: 1, lng: 1 }, [])).toEqual([]);
    expect(f.calls).toHaveLength(1);
  });

  it("is unavailable when OSRM answers wrongly", async () => {
    const p = httpPlanner("http://p", fake({ code: "NoRoute" }).fetcher);
    await expect(p.legs({ lat: 1, lng: 1 }, [{ lat: 2, lng: 2 }])).rejects.toBeInstanceOf(PlannerUnavailable);
  });
});

describe("httpPlanner failure classes", () => {
  const SENTENCE = "The planner could not plan this day, check the deliveries and try again";
  const stops = [{ lat: 2, lng: 2 }];

  it("treats a timeout or throttle answer (408, 429) as an engine to retry, not a request to fix", async () => {
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    try {
      for (const status of [408, 429]) {
        const p = httpPlanner("http://p", fake("x", status).fetcher);
        await expect(p.plan(input(3))).rejects.toBeInstanceOf(PlannerUnavailable);
      }
    } finally {
      log.mockRestore();
    }
  });

  it("treats any 4xx as a request the dispatcher can fix, for plan and legs, and logs the status only", async () => {
    const secret = "engine-secret-address";
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    try {
      const p = httpPlanner("http://p", fake(secret, 400).fetcher);
      for (const call of [() => p.plan(input(3)), () => p.legs({ lat: 1, lng: 1 }, stops)]) {
        const err = await call().catch((e) => e);
        expect(err).toBeInstanceOf(PlannerRejected);
        expect(err).not.toBeInstanceOf(PlannerUnavailable);
        expect(err.message).toBe(SENTENCE);
      }
      const logged = log.mock.calls.flat().join(" ");
      expect(logged).toContain("400");
      expect(logged).not.toContain(secret);
    } finally {
      log.mockRestore();
    }
  });

  it("keeps 5xx, a network error, a timeout and a malformed 200 as unavailable, for plan and legs", async () => {
    const hang = ((req: Request) => new Promise((_, rej) => req.signal.addEventListener("abort", () => rej(new Error("aborted"))))) as unknown as typeof fetch;
    const cases: [string, typeof fetch, number?][] = [
      ["500", fake("x", 500).fetcher],
      ["503", fake("x", 503).fetcher],
      ["network", (async () => { throw new Error("down"); }) as unknown as typeof fetch],
      ["timeout", hang, 20],
      ["malformed 200", fake({ routes: "nope" }).fetcher],
    ];
    for (const [name, fetcher, timeout] of cases) {
      const p = httpPlanner("http://p", fetcher, timeout);
      for (const call of [() => p.plan(input(3)), () => p.legs({ lat: 1, lng: 1 }, stops)]) {
        const err = await call().catch((e) => e);
        expect(err, name).toBeInstanceOf(PlannerUnavailable);
        expect(err, name).not.toBeInstanceOf(PlannerRejected);
      }
    }
  });

  it("sends no options key to /plan", async () => {
    const f = fake(answer);
    await httpPlanner("http://p", f.fetcher).plan(input(3));
    expect(f.calls[0].body).not.toHaveProperty("options");
  });
});

// The answers in apps/planner/fixtures were recorded from the real image (OSRM + VROOM); the requests are what the adapter sends.
describe("httpPlanner against recorded real engine answers", () => {
  const day = (moved: Record<number, { lat: number; lng: number }> = {}): PlanInput => {
    const stops: PlanStop[] = [
      { externalId: "s0", lat: 43.6629, lng: -79.3957, serviceMinutes: 5, window: null },
      { externalId: "s1", lat: 43.65, lng: -79.42, serviceMinutes: 5, window: null },
      { externalId: "s2", lat: 43.67, lng: -79.35, serviceMinutes: 5, window: { from: 600, to: 720 } },
    ];
    return {
      start: { lat: 43.6532, lng: -79.3832 },
      vehicles: [{ driverId: "d1", shiftStart: 540, shiftEnd: 1020, maxStops: 60 }],
      stops: stops.map((s, i) => ({ ...s, ...moved[i] })),
    };
  };
  const far = { lat: 0, lng: 0 };

  it("maps a real route: ids to external ids, whole-minute arrivals, rounded-up legs, distance in metres", async () => {
    const f = fake(planAnswer);
    const out = await httpPlanner("http://p", f.fetcher).plan(day());
    expect(f.calls[0].body).toEqual(planRequest);
    expect(out.unassigned).toEqual([]);
    expect(out.routes).toEqual([
      {
        driverId: "d1",
        stops: [
          { externalId: "s1", arrival: 568, legMinutes: 8 },
          { externalId: "s0", arrival: 582, legMinutes: 9 },
          { externalId: "s2", arrival: 600, legMinutes: 14 },
        ],
        driveMinutes: 30,
        distanceMetres: 12981,
      },
    ]);
  });

  it("a far stop the engine took out comes back unassigned while the others stay planned", async () => {
    const f = fake(farAnswer);
    const out = await httpPlanner("http://p", f.fetcher).plan(day({ 1: far }));
    expect(f.calls[0].body).toEqual(farRequest);
    expect(out.routes[0].stops.map((s) => s.externalId)).toEqual(["s0", "s2"]);
    expect(out.routes[0].distanceMetres).toBe(8352);
    expect(out.unassigned).toEqual([{ externalId: "s1", reason: UNPLACED }]);
  });

  it("lists every stop when all of them were outside the map, and the driver keeps an empty route", async () => {
    const f = fake(allFarAnswer);
    const out = await httpPlanner("http://p", f.fetcher).plan(day({ 0: far, 1: far, 2: far }));
    expect(f.calls[0].body).toEqual(allFarRequest);
    expect(out.routes).toEqual([{ driverId: "d1", stops: [], driveMinutes: 0, distanceMetres: 0 }]);
    expect(out.unassigned).toEqual([
      { externalId: "s0", reason: UNPLACED },
      { externalId: "s1", reason: UNPLACED },
      { externalId: "s2", reason: WINDOW_UNMET },
    ]);
  });

  it("rejects a day whose starting point is outside the map (the engine's 400), without leaking its text", async () => {
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    try {
      const f = fake(farVehicleAnswer, 400);
      const err = await httpPlanner("http://p", f.fetcher).plan({ ...day(), start: far }).catch((e) => e);
      expect(f.calls[0].body).toEqual(farVehicleRequest);
      expect(err).toBeInstanceOf(PlannerRejected);
      expect(log.mock.calls.flat().join(" ")).not.toContain("outside the map");
    } finally {
      log.mockRestore();
    }
  });

  it("reads a real OSRM route answer as drive minutes", async () => {
    const f = fake(routeAnswer);
    expect(await httpPlanner("http://p", f.fetcher).legs({ lat: 43.6532, lng: -79.3832 }, [{ lat: 43.6629, lng: -79.3957 }])).toEqual([7]);
  });
});

describe("evenCap", () => {
  it.each([
    [10, 2, 60, 6],
    [10, 2, 3, 3],
    [0, 3, 60, 60],
    [5, 0, 60, 60],
    [1, 4, 60, 1],
  ])("(%i stops, %i vehicles, max %i) -> %i", (s, v, m, want) => {
    expect(evenCap(s, v, m)).toBe(want);
  });
});
