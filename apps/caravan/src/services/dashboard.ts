import { ForbiddenError } from "@foundry/commons/errors";
import { and, eq, inArray } from "drizzle-orm";
import { securityDb } from "../db/security/client";
import { apiKey, member, user } from "../db/security/schema";
import { orgFor } from "../do/client";
import type { Env } from "../env";
import { groupActivity, type ActivityLine } from "../shared/activity";
import type { DashboardPage } from "../shared/console";
import { allows } from "../shared/permissions";
import { todayIn } from "../shared/time-zone";
import { listApps } from "./api-keys";
import { driverRoster, listDrivers } from "./drivers";
import type { Principal } from "./principal";

const ACTIVITY_LINES = 10;
const APP_CARDS = 5;

type Group = ReturnType<typeof groupActivity>[number];

// People who left and keys that were revoked stay nameable by what they did; only names, never anything about a delivery.
async function activityLines(env: Env, organizationId: string, groups: Group[]): Promise<ActivityLine[]> {
  const idsOf = (kind: Group["actorKind"]) => [...new Set(groups.filter((g) => g.actorKind === kind).map((g) => g.actorId))];
  const db = securityDb(env);
  const [people, keys] = await Promise.all([
    idsOf("person").length
      ? db
          .select({ id: user.id, name: user.name })
          .from(member)
          .innerJoin(user, eq(user.id, member.userId))
          .where(and(eq(member.organizationId, organizationId), inArray(member.userId, idsOf("person"))))
      : [],
    idsOf("key").length
      ? db
          .select({ id: apiKey.id, name: apiKey.name })
          .from(apiKey)
          .where(and(eq(apiKey.referenceId, organizationId), inArray(apiKey.id, idsOf("key"))))
      : [],
  ]);
  const named = { person: new Map(people.map((r) => [r.id, r.name || "A member"])), key: new Map(keys.map((r) => [r.id, r.name || "An app"])) };
  return groups.map((g) => ({
    at: new Date(g.at).toISOString(),
    actor: g.actorKind === "system" ? "Caravan" : (named[g.actorKind].get(g.actorId) ?? (g.actorKind === "person" ? "A former member" : "An app")),
    actorKind: g.actorKind,
    action: g.action,
    count: g.count,
  }));
}

export async function readDashboard(env: Env, p: Principal): Promise<DashboardPage> {
  if (!allows(p.roles, "delivery", "read")) throw new ForbiddenError();
  const org = orgFor(env, p.organizationId);
  const date = todayIn(await org.timeZone(p.organizationId));
  const may = (resource: "apikey" | "settings" | "invitation", action: string) => allows(p.roles, resource, action);
  const wantRoster = may("invitation", "create");
  const [today, allApps, fields, roster, listed] = await Promise.all([
    org.dashboard(p.organizationId, date),
    may("apikey", "manage") ? listApps(env, p) : null,
    may("settings", "manage") ? org.fieldSettings(p.organizationId).then((f) => f.version > 0) : null,
    wantRoster ? driverRoster(env, p) : null,
    wantRoster ? null : listDrivers(env, p),
  ]);
  const onShift = roster ? roster.drivers.filter((d) => d.profile?.active).length : listed!.filter((d) => d.active).length;
  const items = { fields, driver: roster && roster.drivers.length + roster.invites.length > 0, app: allApps && allApps.length > 0 };
  const open = Object.values(items).some((done) => done === false);

  return {
    today: { date, deliveries: today.deliveries, driversOnShift: onShift, lookingUp: today.lookingUp, notFound: today.notFound },
    apps: allApps && allApps.slice(0, APP_CARDS),
    gettingStarted: open ? items : null,
    activity: allows(p.roles, "member", "update") ? await activityLines(env, p.organizationId, groupActivity(today.activity, ACTIVITY_LINES)) : null,
  };
}
