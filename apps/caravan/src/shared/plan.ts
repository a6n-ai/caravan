export type PlanVehicle = { driverId: string; shiftStart: number; shiftEnd: number; maxStops: number };
export type PlanStop = { externalId: string; lat: number; lng: number; serviceMinutes: number; window: { from: number; to: number } | null };
export type PlanInput = { start: { lat: number; lng: number }; vehicles: PlanVehicle[]; stops: PlanStop[] };
export type PlannedStop = { externalId: string; arrival: number; legMinutes: number };
export type PlannedRoute = { driverId: string; stops: PlannedStop[]; driveMinutes: number; distanceMetres: number };
export type PlanOutput = { routes: PlannedRoute[]; unassigned: { externalId: string; reason: string }[]; engine: string };

export const MAX_PLAN_STOPS = 200;
export const UNPLACED = "Could not fit within the drivers' shifts and limits";
export const WINDOW_UNMET = "Its time window cannot be met";

/** A driver's share of the day plus 15%, so the engine balances the load without leaving a stop out for want of room. */
export function evenCap(stopCount: number, vehicleCount: number, maxStops: number): number {
  if (vehicleCount === 0 || stopCount === 0) return maxStops;
  return Math.min(maxStops, Math.ceil((stopCount / vehicleCount) * 1.15));
}
