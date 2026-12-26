import { AppError, ForbiddenError } from "@foundry/commons/errors";
import { eq } from "drizzle-orm";
import { createAuth } from "../auth";
import { securityDb } from "../db/security/client";
import { member, organization } from "../db/security/schema";
import type { Env } from "../env";
import { permissionGroups } from "../shared/permission-labels";
import { allows, type Resource } from "../shared/permissions";
import { ORG_ROLES, parseRoles } from "../shared/roles";
import { authCall } from "./members";
import type { Principal } from "./principal";

export async function listRoles(env: Env, p: Principal) {
  if (!allows(p.roles, "organization", "update")) throw new ForbiddenError();
  const rows = await securityDb(env).select({ role: member.role }).from(member).where(eq(member.organizationId, p.organizationId));
  const held = rows.flatMap((r) => parseRoles(r.role));
  const all = permissionGroups().flatMap((g) => g.actions.map((a) => ({ permission: a.permission, resource: g.resource as Resource })));
  return ORG_ROLES.map((name) => ({
    name,
    builtIn: true,
    memberCount: held.filter((role) => role === name).length,
    permissions: all.filter((a) => allows([name], a.resource, a.permission.split(":")[1])).map((a) => a.permission),
  }));
}

export async function readOrganizationName(env: Env, p: Principal): Promise<{ name: string; slug: string; canDelete: boolean }> {
  if (!allows(p.roles, "organization", "update")) throw new ForbiddenError();
  const [row] = await securityDb(env).select({ name: organization.name, slug: organization.slug }).from(organization).where(eq(organization.id, p.organizationId));
  return { name: row?.name ?? "", slug: row?.slug ?? "", canDelete: allows(p.roles, "organization", "delete") };
}

export async function renameOrganization(env: Env, p: Principal, headers: Headers, name: string): Promise<void> {
  if (!allows(p.roles, "organization", "update")) throw new ForbiddenError();
  const trimmed = name.trim();
  if (!trimmed || trimmed.length > 64) throw new AppError("Give the workspace a name of up to 64 characters", 400);
  await authCall(() => createAuth(env).api.updateOrganization({ headers, body: { organizationId: p.organizationId, data: { name: trimmed } } }));
}
