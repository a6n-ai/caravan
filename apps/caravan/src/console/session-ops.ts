// What a signed-in person may do before any organization permission applies: see where they belong, join, switch.
import { createAuth } from "../auth";
import { assertSameOrigin, requireSession } from "../auth/session";
import { orgFor } from "../do/client";
import type { Env } from "../env";
import { acceptInvite } from "../services/members";
import { inviteForUser, myOrganizations, pendingInviteId, setActiveOrganization } from "../services/organizations";
import type { Shell } from "../shared/console";
import { parseRoles } from "../shared/roles";
import { MAX_OWNED_WORKSPACES } from "../shared/workspace";

const canAddTo = (owned: number) => owned > 0 && owned < MAX_OWNED_WORKSPACES;

export async function loadShell(env: Env, headers: Headers): Promise<Shell | null> {
  const found = await createAuth(env).api.getSession({ headers, query: { disableCookieCache: true } });
  if (!found) return null;
  const [mine, invite] = await Promise.all([myOrganizations(env, found.user.id), pendingInviteId(env, found.user.email)]);
  const active = mine.find((o) => o.id === found.session.activeOrganizationId);
  return {
    user: { name: found.user.name, email: found.user.email },
    organization: active ? { id: active.id, name: active.name } : null,
    organizations: mine.map(({ id, name }) => ({ id, name })),
    roles: parseRoles(active?.role),
    canCreateWorkspace: canAddTo(mine.filter((o) => parseRoles(o.role).includes("owner")).length),
    pendingInviteId: invite,
    timeZone: active ? await orgFor(env, active.id).timeZone(active.id) : null,
  };
}

export async function invitePage(env: Env, headers: Headers, invitationId: string) {
  const { userId } = await requireSession(env, headers);
  return inviteForUser(env, userId, invitationId);
}

export async function acceptInviteFor(env: Env, headers: Headers, input: { invitationId: string }) {
  assertSameOrigin(env, headers);
  await acceptInvite(env, headers, input.invitationId);
}

export async function switchOrganization(env: Env, headers: Headers, input: { organizationId: string }) {
  assertSameOrigin(env, headers);
  const { userId } = await requireSession(env, headers);
  await setActiveOrganization(env, headers, userId, input.organizationId);
}
