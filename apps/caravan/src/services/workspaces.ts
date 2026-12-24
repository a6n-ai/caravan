import { AppError, ForbiddenError } from "@foundry/commons/errors";
import { eq } from "drizzle-orm";
import { createAuth } from "../auth";
import { assertSameOrigin, requireSession } from "../auth/session";
import { ensureDriversTeam } from "../core/drivers-team";
import { securityDb } from "../db/security/client";
import { apiKey, organization } from "../db/security/schema";
import { orgFor } from "../do/client";
import type { Env } from "../env";
import { allows } from "../shared/permissions";
import { parseRoles } from "../shared/roles";
import { MAX_OWNED_WORKSPACES, type Region } from "../shared/workspace";
import { authCall } from "./members";
import { myOrganizations, setActiveOrganization } from "./organizations";
import type { Principal } from "./principal";

export const ownedBy = async (env: Env, userId: string) => (await myOrganizations(env, userId)).filter((o) => parseRoles(o.role).includes("owner"));

/** Only someone who already owns a workspace may add one; Better Auth's own create route stays closed. */
export async function createWorkspace(env: Env, headers: Headers, input: { name: string; slug: string; region: Region }): Promise<{ id: string }> {
  assertSameOrigin(env, headers);
  const { userId } = await requireSession(env, headers);
  const owned = await ownedBy(env, userId);
  if (!owned.length) throw new ForbiddenError("Only a workspace owner can add a workspace.");
  // shortcut: two requests at the same moment can pass this count; make it a database rule if the limit ever matters.
  if (owned.length >= MAX_OWNED_WORKSPACES) throw new AppError(`You can own up to ${MAX_OWNED_WORKSPACES} workspaces.`, 409);
  const [taken] = await securityDb(env).select({ id: organization.id }).from(organization).where(eq(organization.slug, input.slug));
  if (taken) throw new AppError("That short name is taken.", 409);
  const created = await authCall(() => createAuth(env).api.createOrganization({ body: { name: input.name, slug: input.slug, userId } }));
  const id = created!.id;
  await ensureDriversTeam(env, id);
  // The first call places the store in this part of the world, for good.
  await orgFor(env, id, input.region).listDrivers(id);
  await setActiveOrganization(env, headers, userId, id);
  return { id };
}

/** Deletes the caller's current workspace, only while it holds no deliveries and no drivers. */
export async function deleteWorkspace(env: Env, p: Principal, headers: Headers, slug: string): Promise<void> {
  if (!allows(p.roles, "organization", "delete") || !p.userId) throw new ForbiddenError();
  const db = securityDb(env);
  const [row] = await db.select({ slug: organization.slug }).from(organization).where(eq(organization.id, p.organizationId));
  if (row?.slug !== slug) throw new AppError("Type the short name exactly.", 400);
  const next = (await ownedBy(env, p.userId)).find((o) => o.id !== p.organizationId);
  if (!next) throw new AppError("This is your only workspace, so it cannot be deleted.", 409);
  const store = orgFor(env, p.organizationId);
  const busy = () => new AppError("Only an empty workspace can be deleted. This one has deliveries or drivers.", 409);
  if (!(await store.isEmpty(p.organizationId))) throw busy();
  // Keys go before the data, so a connected app cannot send into a workspace that is going. They have no foreign key.
  await db.delete(apiKey).where(eq(apiKey.referenceId, p.organizationId));
  if (!(await store.wipeIfEmpty(p.organizationId))) throw busy();
  await setActiveOrganization(env, headers, p.userId, next.id);
  // Members, invites and teams go with it by foreign key.
  await db.delete(organization).where(eq(organization.id, p.organizationId));
}
