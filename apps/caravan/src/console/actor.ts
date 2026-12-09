import { ForbiddenError } from "@foundry/commons/errors";
import { and, eq } from "drizzle-orm";
import { assertSameOrigin, requireSession } from "../auth/session";
import { securityDb } from "../db/security/client";
import { member } from "../db/security/schema";
import type { Env } from "../env";
import type { Principal } from "../services/principal";
import { allows, type Resource } from "../shared/permissions";
import { parseRoles } from "../shared/roles";

export type Need = { resource: Resource; action: string; write?: boolean };

export async function requireActor(env: Env, headers: Headers, need: Need): Promise<Principal> {
  // Origin first, so a cross-origin write never learns whether it was signed in.
  if (need.write) assertSameOrigin(env, headers);
  const { userId, activeOrganizationId } = await requireSession(env, headers);
  if (!activeOrganizationId) throw new ForbiddenError("Choose an organization first.");
  // Read each time, so a removed or demoted member stops at once.
  const [row] = await securityDb(env)
    .select({ role: member.role })
    .from(member)
    .where(and(eq(member.userId, userId), eq(member.organizationId, activeOrganizationId)));
  const roles = parseRoles(row?.role);
  if (!allows(roles, need.resource, need.action)) throw new ForbiddenError();
  return { organizationId: activeOrganizationId, userId, roles };
}
