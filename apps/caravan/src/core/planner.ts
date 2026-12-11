import { z } from "zod";
import type { Env } from "../env";
import { MAX_PLAN_STOPS, UNPLACED, WINDOW_UNMET, type PlanInput, type PlanOutput } from "../shared/plan";

export type Point = { lat: number; lng: number };

export interface Planner {
  plan(input: PlanInput): Promise<PlanOutput>;
  /** Drive minutes, rounded up: start to stop 1, stop 1 to stop 2, and so on. */
  legs(start: Point, stops: Point[]): Promise<number[]>;
}

export class PlannerUnavailable extends Error {
  constructor() {
    super("The planner is not available, try again");
  }
}

const vroomSchema = z.object({
  routes: z.array(
    z.object({
      vehicle: z.number().int(),
      duration: z.number(),
      distance: z.number().optional(),
      steps: z.array(z.object({ type: z.string(), id: z.number().int().optional(), job: z.number().int().optional(), arrival: z.number(), duration: z.number() })),
    }),
  ),
  unassigned: z.array(z.object({ id: z.number().int() })).default([]),
});

const osrmSchema = z.object({ routes: z.array(z.object({ legs: z.array(z.object({ duration: z.number() })) })).min(1) });

const minutesUp = (seconds: number) => Math.max(0, Math.ceil(seconds / 60));
const coord = (p: Point) => `${p.lng},${p.lat}`;

export function httpPlanner(url: string, fetcher: typeof fetch = (input, init) => fetch(input, init), timeoutMs?: number): Planner {
  const base = url.replace(/\/+$/, "");

  // Whatever the engine says stays in the logs' reach, never in the error: its text can repeat addresses.
  async function call<T>(path: string, schema: z.ZodType<T>, limit: number, body?: unknown): Promise<T> {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), limit);
    try {
      const res = await fetcher(
        new Request(`${base}${path}`, {
          method: body === undefined ? "GET" : "POST",
          headers: body === undefined ? undefined : { "content-type": "application/json" },
          body: body === undefined ? undefined : JSON.stringify(body),
          signal: controller.signal,
        }),
      );
      if (res.status !== 200) throw new Error(`status ${res.status}`);
      return schema.parse(await res.json());
    } catch (error) {
      console.error(`planner call failed: ${path.split("?")[0].split("/")[1]} ${(error as Error).name}`);
      throw new PlannerUnavailable();
    } finally {
      clearTimeout(timer);
    }
  }

  return {
    async plan(input) {
      if (input.stops.length > MAX_PLAN_STOPS) throw new Error(`Plan at most ${MAX_PLAN_STOPS} deliveries at once`);
      const { stops, vehicles } = input;
      if (stops.length === 0) return { routes: [], unassigned: [], engine: "vroom" };
      if (vehicles.length === 0) return { routes: [], unassigned: stops.map((s) => ({ externalId: s.externalId, reason: UNPLACED })), engine: "vroom" };

      const body = {
        vehicles: vehicles.map((v, id) => ({
          id,
          start: [input.start.lng, input.start.lat],
          time_window: [v.shiftStart * 60, v.shiftEnd * 60],
          max_tasks: v.maxStops,
        })),
        jobs: stops.map((s, id) => ({
          id,
          location: [s.lng, s.lat],
          service: s.serviceMinutes * 60,
          ...(s.window ? { time_windows: [[s.window.from * 60, s.window.to * 60]] } : {}),
        })),
        options: {},
      };
      const out = await call("/plan", vroomSchema, timeoutMs ?? 60_000, body);

      const byVehicle = new Map(out.routes.map((r) => [r.vehicle, r]));
      const routes = vehicles.map((v, i) => {
        const r = byVehicle.get(i);
        if (!r) return { driverId: v.driverId, stops: [], driveMinutes: 0, distanceMetres: 0 };
        let before = 0;
        const placed = r.steps.flatMap((s) => {
          const leg = s.duration - before;
          before = s.duration;
          // VROOM 1.7 renamed a step's `job` to `id`; `job` is read for older builds.
          const at = s.id ?? s.job;
          const stop = s.type === "job" && at !== undefined ? stops[at] : undefined;
          return stop ? [{ externalId: stop.externalId, arrival: Math.round(s.arrival / 60), legMinutes: minutesUp(leg) }] : [];
        });
        return { driverId: v.driverId, stops: placed, driveMinutes: minutesUp(r.duration), distanceMetres: r.distance ?? 0 };
      });
      const named = new Set(out.unassigned.map(({ id }) => id));
      const placed = new Set(routes.flatMap((r) => r.stops.map((s) => s.externalId)));
      // A stop the engine neither routed nor reported must not vanish: it is listed as not placed.
      const unassigned = stops.flatMap((s, id) => (named.has(id) || !placed.has(s.externalId) ? [{ externalId: s.externalId, reason: s.window ? WINDOW_UNMET : UNPLACED }] : []));
      return { routes, unassigned, engine: "vroom" };
    },

    async legs(start, stops) {
      if (stops.length === 0) return [];
      const path = `/route/v1/driving/${[start, ...stops].map(coord).join(";")}?overview=false`;
      const out = await call(path, osrmSchema, timeoutMs ?? 15_000);
      const legs = out.routes[0].legs;
      if (legs.length !== stops.length) {
        console.error("planner call failed: route wrong leg count");
        throw new PlannerUnavailable();
      }
      return legs.map((l) => minutesUp(l.duration));
    },
  };
}

export const plannerFor = (env: Env): Planner | null => (env.PLANNER_URL ? httpPlanner(env.PLANNER_URL) : null);
