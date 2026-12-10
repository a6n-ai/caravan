import { AppError, ForbiddenError, ValidationError } from "@foundry/commons/errors";
import { and, eq, gt, inArray } from "drizzle-orm";
import { securityDb } from "../db/security/client";
import { invitation, member, user } from "../db/security/schema";
import { orgFor } from "../do/client";
import type { Env } from "../env";
import type { DriversPage } from "../shared/console";
import { driverInput, type Driver, type DriverInput } from "../shared/driver";
import { allows } from "../shared/permissions";
import { parseRoles } from "../shared/roles";
import type { Principal } from "./principal";

// Who is a driver here now, to check a profile against.
async function driverIds(env: Env, organizationId: string) {
  const rows = await securityDb(env)
    .select({ userId: member.userId, role: member.role })
    .from(member)
    .where(eq(member.organizationId, organizationId));
  return new Set(rows.filter((r) => parseRoles(r.role).includes("driver")).map((r) => r.userId));
}

export async function listDrivers(env: Env, p: Principal): Promise<Driver[]> {
  if (!allows(p.roles, "driver", "read")) throw new ForbiddenError();
  const profiles = await orgFor(env, p.organizationId).listDrivers(p.organizationId);
  const drivers = await driverIds(env, p.organizationId);
  const named = profiles.length
    ? await securityDb(env)
        .select({ id: user.id, name: user.name })
        .from(user)
        .where(inArray(user.id, profiles.map((profile) => profile.userId)))
    : [];
  const names = new Map(named.map((u) => [u.id, u.name]));
  // Active only while still a driver here, even if the store was never told.
  return profiles.map(({ note: _note, ...profile }) => ({ ...profile, active: profile.active && drivers.has(profile.userId), name: names.get(profile.userId) ?? "" }));
}

/** Everyone who drives here now, set up or not, and the drivers still to accept. */
export async function driverRoster(env: Env, p: Principal): Promise<DriversPage> {
  const profiles = new Map((await listDrivers(env, p)).map((d) => [d.userId, d]));
  const people = await securityDb(env)
    .select({ userId: member.userId, role: member.role, name: user.name, email: user.email })
    .from(member)
    .innerJoin(user, eq(user.id, member.userId))
    .where(eq(member.organizationId, p.organizationId))
    .orderBy(user.email);
  const drivers = people
    .filter((person) => parseRoles(person.role).includes("driver"))
    .map(({ userId, name, email }) => {
      const d = profiles.get(userId);
      const profile = d ? { code: d.code, shiftStart: d.shiftStart, shiftEnd: d.shiftEnd, maxStops: d.maxStops, active: d.active } : null;
      return { userId, name, email, profile };
    });
  // Only people who may invite see who is waiting: a dispatcher gets no emails.
  if (!allows(p.roles, "invitation", "create")) return { drivers, invites: [] };
  // Pending and unexpired, as on the Members page. One per email while pending, so the email is the key.
  const waiting = await securityDb(env)
    .select({ email: invitation.email, role: invitation.role })
    .from(invitation)
    .where(and(eq(invitation.organizationId, p.organizationId), eq(invitation.status, "pending"), gt(invitation.expiresAt, new Date())))
    .orderBy(invitation.email);
  const invites = waiting.filter((i) => parseRoles(i.role).includes("driver")).map(({ email }) => ({ email }));
  return { drivers, invites };
}

export async function saveDriver(env: Env, p: Principal, userId: string, input: DriverInput): Promise<void> {
  if (!allows(p.roles, "driver", "write")) throw new ForbiddenError();
  const parsed = driverInput.safeParse(input);
  if (!parsed.success) throw new ValidationError(parsed.error.issues[0].message);
  if (!(await driverIds(env, p.organizationId)).has(userId)) throw new ValidationError("That person is not a driver here");
  const result = await orgFor(env, p.organizationId).saveDriver(p.organizationId, userId, parsed.data);
  if (result === "code taken") throw new AppError("Another driver already has that code", 409);
}

export async function deactivateDriver(env: Env, organizationId: string, userId: string): Promise<void> {
  await orgFor(env, organizationId).deactivateDriver(organizationId, userId);
}
