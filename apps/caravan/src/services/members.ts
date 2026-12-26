import { AppError, ForbiddenError, NotFoundError } from "@foundry/commons/errors";
import { isAPIError } from "better-auth/api";
import { getOrgAdapter } from "better-auth/plugins/organization";
import { and, eq, gt } from "drizzle-orm";
import { createAuth, inviteUrl } from "../auth";
import { requireSession } from "../auth/session";
import { ensureDriversTeam } from "../core/drivers-team";
import { securityDb } from "../db/security/client";
import { invitation, member, user } from "../db/security/schema";
import type { Env } from "../env";
import type { MembersPage } from "../shared/console";
import { allows, canAssign } from "../shared/permissions";
import { deactivateDriver } from "./drivers";
import { ORG_ROLES, parseRoles, type OrgRole } from "../shared/roles";
import type { Principal } from "./principal";

// Better Auth's refusals keep their text and status; anything else is a 500 further up.
export async function authCall<T>(fn: () => Promise<T>): Promise<T> {
  try {
    return await fn();
  } catch (err) {
    if (!isAPIError(err) || err.statusCode >= 500) throw err;
    throw new AppError(err.message, [403, 404, 429].includes(err.statusCode) ? err.statusCode : 400);
  }
}

// The one place everything about being a driver follows the role. A role of null means they have left.
async function followRole(env: Env, organizationId: string, userId: string, role: OrgRole | null): Promise<void> {
  // The context type is narrower per plugin set than the helper declares; it is the same object.
  const context = (await createAuth(env).$context) as unknown as Parameters<typeof getOrgAdapter>[0];
  const teams = getOrgAdapter(context, { teams: { enabled: true } });
  const teamId = await ensureDriversTeam(env, organizationId);
  if (role === "driver") await teams.findOrCreateTeamMember({ teamId, userId });
  else {
    await teams.removeTeamMember({ teamId, userId });
    await deactivateDriver(env, organizationId, userId);
  }
}

// Another organization's row is a 404, the same as a missing one.
async function ownMember(env: Env, p: Principal, memberId: string) {
  const [row] = await securityDb(env)
    .select({ userId: member.userId, role: member.role })
    .from(member)
    .where(and(eq(member.id, memberId), eq(member.organizationId, p.organizationId)));
  if (!row) throw new NotFoundError();
  return { userId: row.userId, roles: parseRoles(row.role) };
}

// Nobody changes access wider than their own, either what is given or what the person already holds.
function assertMay(p: Principal, resource: "member" | "invitation", action: string, ...touched: OrgRole[]): void {
  if (!allows(p.roles, resource, action) || !touched.every((role) => canAssign(p.roles, role))) throw new ForbiddenError();
}

export async function listMembers(env: Env, p: Principal): Promise<MembersPage> {
  assertMay(p, "member", "update");
  const db = securityDb(env);
  const members = await db
    .select({ id: member.id, userId: member.userId, role: member.role, name: user.name, email: user.email })
    .from(member)
    .innerJoin(user, eq(user.id, member.userId))
    .where(eq(member.organizationId, p.organizationId))
    .orderBy(user.email);
  const invites = await db
    .select({ id: invitation.id, email: invitation.email, role: invitation.role })
    .from(invitation)
    .where(and(eq(invitation.organizationId, p.organizationId), eq(invitation.status, "pending"), gt(invitation.expiresAt, new Date())))
    .orderBy(invitation.email);
  const within = (roles: OrgRole[]) => roles.every((role) => canAssign(p.roles, role));
  return {
    members: members.map(({ userId, role, ...m }) => {
      const roles = parseRoles(role);
      return { ...m, role: roles[0] ?? null, manageable: userId !== p.userId && within(roles) };
    }),
    invites: invites.map(({ role, ...i }) => ({ ...i, role: parseRoles(role)[0] ?? null, cancellable: within(parseRoles(role)) })),
    assignable: ORG_ROLES.filter((role) => canAssign(p.roles, role)),
  };
}

export async function inviteMember(env: Env, p: Principal, headers: Headers, input: { email: string; role: OrgRole }): Promise<{ id: string; sent: boolean; inviteLink: string }> {
  assertMay(p, "invitation", "create", input.role);
  const email = input.email.trim().toLowerCase();
  let delivery = Promise.resolve(false);
  const auth = createAuth(env, (sent) => (delivery = sent));
  const { id } = await authCall(() =>
    auth.api.createInvitation({ headers, body: { email, role: input.role, organizationId: p.organizationId } }),
  );
  // Sign-up is closed, so an invite is the only thing that makes a person. An existing one is left alone.
  await securityDb(env).insert(user).values({ name: email.split("@")[0], email }).onConflictDoNothing({ target: user.email });
  return { id, sent: await delivery, inviteLink: inviteUrl(env, id) };
}

export async function cancelInvite(env: Env, p: Principal, headers: Headers, invitationId: string): Promise<void> {
  const [row] = await securityDb(env)
    .select({ role: invitation.role })
    .from(invitation)
    .where(and(eq(invitation.id, invitationId), eq(invitation.organizationId, p.organizationId)));
  if (!row) throw new NotFoundError();
  assertMay(p, "invitation", "cancel", ...parseRoles(row.role));
  await authCall(() => createAuth(env).api.cancelInvitation({ headers, body: { invitationId } }));
}

// Better Auth checks that the invite is pending, unexpired and addressed to this verified person.
export async function acceptInvite(env: Env, headers: Headers, invitationId: string): Promise<void> {
  const { userId } = await requireSession(env, headers);
  const [row] = await securityDb(env)
    .select({ organizationId: invitation.organizationId, role: invitation.role })
    .from(invitation)
    .where(eq(invitation.id, invitationId));
  if (!row) throw new NotFoundError();
  await authCall(() => createAuth(env).api.acceptInvitation({ headers, body: { invitationId } }));
  const [role] = parseRoles(row.role);
  await followRole(env, row.organizationId, userId, role);
}

export async function changeRole(env: Env, p: Principal, headers: Headers, memberId: string, role: OrgRole): Promise<void> {
  const target = await ownMember(env, p, memberId);
  assertMay(p, "member", "update", role, ...target.roles);
  await authCall(() => createAuth(env).api.updateMemberRole({ headers, body: { memberId, role, organizationId: p.organizationId } }));
  await followRole(env, p.organizationId, target.userId, role);
}

export async function removeMember(env: Env, p: Principal, headers: Headers, memberId: string): Promise<void> {
  const target = await ownMember(env, p, memberId);
  assertMay(p, "member", "delete", ...target.roles);
  await authCall(() => createAuth(env).api.removeMember({ headers, body: { memberIdOrEmail: memberId, organizationId: p.organizationId } }));
  await followRole(env, p.organizationId, target.userId, null);
}
