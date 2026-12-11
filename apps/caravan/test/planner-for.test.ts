import { afterEach, describe, expect, it, vi } from "vitest";
import { COLD_START_MS, plannerFor } from "../src/core/planner";
import type { Env } from "../src/env";

const osrm = { routes: [{ legs: [{ duration: 60 }] }] };
const point = { lat: 1, lng: 1 };

function binding() {
  const urls: string[] = [];
  const fetcher = { fetch: async (req: Request) => (urls.push(req.url), Response.json(osrm)) };
  return { fetcher, urls };
}
const envWith = (over: object) => over as unknown as Env;

afterEach(() => vi.restoreAllMocks());

describe("plannerFor", () => {
  it("calls the binding on the host planner and never the global fetch", async () => {
    const global = vi.spyOn(globalThis, "fetch");
    const b = binding();
    expect(await plannerFor(envWith({ PLANNER: b.fetcher }))!.legs(point, [point])).toEqual([1]);
    expect(new URL(b.urls[0]!).host).toBe("planner");
    expect(global).not.toHaveBeenCalled();
  });

  it("lets PLANNER_URL win over the binding, so local Docker is reachable where the binding has no Worker behind it", async () => {
    const global = vi.spyOn(globalThis, "fetch").mockImplementation(async () => Response.json(osrm));
    const b = binding();
    await plannerFor(envWith({ PLANNER: b.fetcher, PLANNER_URL: "http://local.test" }))!.legs(point, [point]);
    expect(b.urls).toHaveLength(0);
    expect(new URL((global.mock.calls[0]![0] as Request).url).host).toBe("local.test");
  });

  it("is null with neither", () => {
    expect(plannerFor(envWith({}))).toBeNull();
  });

  it("uses the global fetch with only PLANNER_URL", async () => {
    const global = vi.spyOn(globalThis, "fetch").mockImplementation(async () => Response.json(osrm));
    await plannerFor(envWith({ PLANNER_URL: "http://local.test" }))!.legs(point, [point]);
    expect(new URL((global.mock.calls[0]![0] as Request).url).host).toBe("local.test");
  });

  it("waits the cold-start time for plan and legs through the binding, the short defaults through PLANNER_URL", async () => {
    const timeouts = async (e: object) => {
      const set = vi.spyOn(globalThis, "setTimeout");
      const p = plannerFor(envWith(e))!;
      await p.legs(point, [point]);
      await p.plan({ start: point, vehicles: [{ driverId: "d", shiftStart: 0, shiftEnd: 60, maxStops: 1 }], stops: [{ externalId: "a", ...point, serviceMinutes: 1, window: null }] }).catch(() => {});
      const delays = set.mock.calls.map((c) => c[1]).filter((d) => d !== undefined && d >= 15_000);
      set.mockRestore();
      return delays;
    };
    vi.spyOn(globalThis, "fetch").mockImplementation(async () => Response.json(osrm));
    expect(await timeouts({ PLANNER: { fetch: async () => Response.json(osrm) } })).toEqual([COLD_START_MS, COLD_START_MS]);
    expect(await timeouts({ PLANNER_URL: "http://local.test" })).toEqual([15_000, 60_000]);
  });
});
