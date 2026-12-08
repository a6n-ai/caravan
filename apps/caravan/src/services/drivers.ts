import { AppError, ForbiddenError, ValidationError } from "@foundry/commons/errors";
import { eq, inArray } from "drizzle-orm";
import { securityDb } from "../db/security/client";
import { member, user } from "../db/security/schema";
import { orgFor } from "../do/client";
import type { Env } from "../env";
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
  return profiles.map((profile) => ({ ...profile, active: profile.active && drivers.has(profile.userId), name: names.get(profile.userId) ?? "" }));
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
