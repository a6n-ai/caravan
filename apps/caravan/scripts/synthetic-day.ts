// A deterministic day for checking a planner engine: about 150 stops over the Greater Toronto Area, 4 drivers (a driver per 60 stops past 240).
// Print it with `node scripts/synthetic-day.ts [stops]`; the live planner test imports `syntheticDay`.
import type { PlanInput } from "../src/shared/plan.ts";

// A small seeded generator (mulberry32), so the same day comes out every time.
function seeded(seed: number): () => number {
  let a = seed;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export const DEPOT = { lat: 43.7, lng: -79.45 };

export function syntheticDay(stopCount = 150, seed = 7): PlanInput {
  const next = seeded(seed);
  // North of the lake shore, inside the built-up area, so nearly every pin is within a street of a road.
  const between = (lo: number, hi: number) => lo + next() * (hi - lo);
  return {
    start: DEPOT,
    vehicles: Array.from({ length: Math.max(4, Math.ceil(stopCount / 60)) }, (_, i) => `d${i + 1}`).map((driverId) => ({ driverId, shiftStart: 9 * 60, shiftEnd: 17 * 60, maxStops: 60 })),
    stops: Array.from({ length: stopCount }, (_, i) => ({
      externalId: `s${i}`,
      lat: Number(between(43.68, 43.86).toFixed(5)),
      lng: Number(between(-79.62, -79.3).toFixed(5)),
      serviceMinutes: 5,
      window: i % 15 === 0 && i < 150 ? { from: 10 * 60 + (i % 3) * 60, to: 13 * 60 + (i % 3) * 60 } : null,
    })),
  };
}

declare const process: { argv: string[] };

if ((import.meta as { main?: boolean }).main) {
  const count = Number(process.argv[2] ?? 150);
  console.log(JSON.stringify(syntheticDay(count)));
}
