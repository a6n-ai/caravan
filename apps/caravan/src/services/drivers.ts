import { AppError, ForbiddenError, ValidationError } from "@foundry/commons/errors";
import { and, eq, gt, inArray } from "drizzle-orm";
import { securityDb } from "../db/security/client";
import { invitation, member, user } from "../db/security/schema";
import { orgFor } from "../do/client";
import type { Env } from "../env";
import type { DriversPage } from "../shared/console";
import { driverInput, isPendingDriver, parseDriverLines, type Driver, type DriverInput } from "../shared/driver";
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

export type NotedDriver = Driver & { note: string | null };

async function readDrivers(env: Env, p: Principal): Promise<NotedDriver[]> {
  if (!allows(p.roles, "driver", "read")) throw new ForbiddenError();
  return driversOf(env, p.organizationId);
}

/** For a caller that has already checked its own permission: planning needs the drivers without the right to manage them. */
export async function driversOf(env: Env, organizationId: string): Promise<NotedDriver[]> {
  const profiles = await orgFor(env, organizationId).listDrivers(organizationId);
  const drivers = await driverIds(env, organizationId);
  const signedIn = profiles.filter((profile) => !isPendingDriver(profile.userId));
  const named = signedIn.length
    ? await securityDb(env)
        .select({ id: user.id, name: user.name })
        .from(user)
        .where(inArray(user.id, signedIn.map((profile) => profile.userId)))
    : [];
  const names = new Map(named.map((u) => [u.id, u.name]));
  // Active only while still a driver here, even if the store was never told; a driver without a login has no membership to lose.
  return profiles.map((profile) =>
    isPendingDriver(profile.userId)
      ? { ...profile, name: profile.name ?? "" }
      : { ...profile, active: profile.active && drivers.has(profile.userId), name: names.get(profile.userId) ?? "" },
  );
}

export async function listDrivers(env: Env, p: Principal): Promise<Driver[]> {
  return (await readDrivers(env, p)).map(({ note: _note, ...driver }) => driver);
}

/** Everyone who drives here now, set up or not, and the drivers still to accept. */
export async function driverRoster(env: Env, p: Principal): Promise<DriversPage> {
  const profiles = new Map((await readDrivers(env, p)).map((d) => [d.userId, d]));
  const people = await securityDb(env)
    .select({ userId: member.userId, role: member.role, name: user.name, email: user.email })
    .from(member)
    .innerJoin(user, eq(user.id, member.userId))
    .where(eq(member.organizationId, p.organizationId))
    .orderBy(user.email);
  const profileOf = (d: NotedDriver | undefined) => (d ? { code: d.code, shiftStart: d.shiftStart, shiftEnd: d.shiftEnd, maxStops: d.maxStops, active: d.active } : null);
  const signedIn = people
    .filter((person) => parseRoles(person.role).includes("driver"))
    .map(({ userId, name, email }) => ({ userId, name, email, profile: profileOf(profiles.get(userId)), pending: false, note: profiles.get(userId)?.note ?? null }));
  const waitingForPerson = [...profiles.values()]
    .filter((d) => isPendingDriver(d.userId))
    .map((d) => ({ userId: d.userId, name: d.name, email: "", profile: profileOf(d), pending: true, note: d.note }));
  const drivers = [...signedIn, ...waitingForPerson];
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
  // A driver without a login has no membership: the store checks that the id is one of this organization's.
  if (!isPendingDriver(userId) && !(await driverIds(env, p.organizationId)).has(userId)) throw new ValidationError("That person is not a driver here");
  const result = await orgFor(env, p.organizationId).saveDriver(p.organizationId, userId, parsed.data);
  if (result === "not here") throw new ValidationError("That driver is not here");
  if (result === "code taken") throw new AppError("Another driver already has that code", 409);
}

export async function addDrivers(env: Env, p: Principal, text: string): Promise<{ added: number }> {
  if (!allows(p.roles, "driver", "write")) throw new ForbiddenError();
  const parsed = parseDriverLines(text);
  if (!parsed.ok) throw new ValidationError(parsed.problems.join(" "));
  const result = await orgFor(env, p.organizationId).addPendingDrivers(p.organizationId, parsed.drivers, { kind: "person", id: p.userId });
  if (!result.ok) throw new ValidationError(result.problems.join(" "));
  return { added: result.ids.length };
}

export async function linkDriver(env: Env, p: Principal, pendingId: string, userId: string): Promise<void> {
  if (!allows(p.roles, "driver", "write")) throw new ForbiddenError();
  if (!(await driverIds(env, p.organizationId)).has(userId)) throw new ValidationError("That person is not a driver here");
  const result = await orgFor(env, p.organizationId).linkDriver(p.organizationId, pendingId, userId, { kind: "person", id: p.userId });
  if (result === "already set up") throw new ValidationError("That person is already set up as a driver");
  if (result === "not pending") throw new ValidationError("That driver is not waiting for a person");
}

export async function deactivateDriver(env: Env, organizationId: string, userId: string): Promise<void> {
  await orgFor(env, organizationId).deactivateDriver(organizationId, userId);
}
