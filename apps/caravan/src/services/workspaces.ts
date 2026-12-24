import { AppError, ForbiddenError } from "@foundry/commons/errors";
import { and, eq, inArray } from "drizzle-orm";
import { createAuth } from "../auth";
import { assertSameOrigin, requireSession } from "../auth/session";
import { ensureDriversTeam } from "../core/drivers-team";
import { securityDb } from "../db/security/client";
import { apiKey, member, organization } from "../db/security/schema";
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
  const busy = () => new AppError("Only an empty workspace can be deleted. This one has deliveries or drivers.", 409);
  // A driver who has not been set up yet is not in the store, only here.
  const members = await db.select({ role: member.role }).from(member).where(eq(member.organizationId, p.organizationId));
  if (members.some((m) => parseRoles(m.role).includes("driver"))) throw busy();
  // Keys are only switched off until the workspace is surely going, so a connected app cannot send into it
  // and a refused or failed delete gives them back.
  const off = await db
    .update(apiKey)
    .set({ enabled: false })
    .where(and(eq(apiKey.referenceId, p.organizationId), eq(apiKey.enabled, true)))
    .returning({ id: apiKey.id });
  let gone = false;
  try {
    // Before the wipe: if this fails, nothing has been lost.
    await setActiveOrganization(env, headers, p.userId, next.id);
    if (!(await orgFor(env, p.organizationId).wipeIfEmpty(p.organizationId))) {
      await setActiveOrganization(env, headers, p.userId, p.organizationId);
      throw busy();
    }
    // Members, invites, teams and keys go with it by foreign key.
    await db.delete(organization).where(eq(organization.id, p.organizationId));
    gone = true;
  } finally {
    if (!gone && off.length) await db.update(apiKey).set({ enabled: true }).where(inArray(apiKey.id, off.map((k) => k.id)));
  }
}
