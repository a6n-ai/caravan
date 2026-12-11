import { deliveryDateSchema, type RouteView } from "@caravan/sdk";
import { ValidationError } from "@foundry/commons/errors";
import { orgFor } from "../do/client";
import type { Env } from "../env";
import { plannedLabel } from "../shared/driver";
import { clock } from "../shared/plan-view";
import { driversOf } from "./drivers";
import type { KeyPrincipal } from "./principal";

/** Only a published plan is answered, and only with ids, positions, times and who drives: no names, addresses or pins. */
export async function listRoutes(env: Env, key: KeyPrincipal, date: unknown): Promise<RouteView> {
  const parsed = deliveryDateSchema.safeParse(date);
  if (!parsed.success) throw new ValidationError("Give the date as YYYY-MM-DD");
  const held = await orgFor(env, key.organizationId).readPlan(key.organizationId, parsed.data);
  if (held?.plan.status !== "published") return { date: parsed.data, published: false, routes: [] };
  const roster = new Map((await driversOf(env, key.organizationId)).map((d) => [d.userId, d]));
  return {
    date: parsed.data,
    published: true,
    routes: held.plan.routes.map((r) => ({
      driverId: r.driverId,
      driver: plannedLabel(roster.get(r.driverId)),
      stops: r.stops.map((s, position) => ({ externalId: s.externalId, position, arrival: clock(s.arrival) })),
    })),
  };
}
