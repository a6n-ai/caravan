import { NotFoundError } from "@foundry/commons/errors";
import { and, eq, gt } from "drizzle-orm";
import { createAuth } from "../auth";
import { securityDb } from "../db/security/client";
import { invitation, member, organization, user } from "../db/security/schema";
import type { Env } from "../env";
import type { OrgRef } from "../shared/console";
import { parseRoles, type OrgRole } from "../shared/roles";

export const myOrganizations = (env: Env, userId: string): Promise<(OrgRef & { role: string })[]> =>
  securityDb(env)
    .select({ id: organization.id, name: organization.name, role: member.role })
    .from(member)
    .innerJoin(organization, eq(organization.id, member.organizationId))
    .where(eq(member.userId, userId))
    .orderBy(member.createdAt);

const open = () => and(eq(invitation.status, "pending"), gt(invitation.expiresAt, new Date()));

export async function pendingInviteId(env: Env, email: string): Promise<string | null> {
  const [row] = await securityDb(env)
    .select({ id: invitation.id })
    .from(invitation)
    .where(and(eq(invitation.email, email), open()))
    .orderBy(invitation.createdAt)
    .limit(1);
  return row?.id ?? null;
}

/** What an invite offers, only to the person it was sent to. */
export async function inviteForUser(env: Env, userId: string, invitationId: string): Promise<{ organizationName: string; role: OrgRole | null } | null> {
  const [row] = await securityDb(env)
    .select({ organizationName: organization.name, role: invitation.role })
    .from(invitation)
    .innerJoin(organization, eq(organization.id, invitation.organizationId))
    .innerJoin(user, and(eq(user.email, invitation.email), eq(user.id, userId)))
    .where(and(eq(invitation.id, invitationId), open()));
  return row ? { organizationName: row.organizationName, role: parseRoles(row.role)[0] ?? null } : null;
}

export async function setActiveOrganization(env: Env, headers: Headers, userId: string, organizationId: string): Promise<void> {
  // Someone else's organization is a 404, the same as a missing one.
  if (!(await myOrganizations(env, userId)).some((o) => o.id === organizationId)) throw new NotFoundError();
  await createAuth(env).api.setActiveOrganization({ headers, body: { organizationId } });
}
