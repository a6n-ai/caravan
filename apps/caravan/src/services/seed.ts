import { and, eq } from "drizzle-orm";
import { createAuth } from "../auth";
import { ensureDriversTeam } from "../core/drivers-team";
import type { SeedInput } from "../core/ops-params";
import { securityDb } from "../db/security/client";
import { member, organization, user } from "../db/security/schema";
import { orgFor } from "../do/client";
import type { Env } from "../env";

// Looks up before it writes, so a run that stopped half way is finished by running it again.
export async function seed(env: Env, input: SeedInput): Promise<{ userId: string; organizationId: string }> {
  const db = securityDb(env);
  const auth = createAuth(env);
  const email = input.ownerEmail.trim().toLowerCase();

  const [existingUser] = await db.select({ id: user.id }).from(user).where(eq(user.email, email));
  const [existingOrg] = await db.select({ id: organization.id }).from(organization).where(eq(organization.slug, input.slug));
  if (existingOrg) {
    // A mistyped slug must not hand one client's organization to another's owner.
    const owners = await db
      .select({ userId: member.userId })
      .from(member)
      .where(and(eq(member.organizationId, existingOrg.id), eq(member.role, "owner")));
    if (owners.length && !owners.some((o) => o.userId === existingUser?.id)) throw new Error("organization already has a different owner");
  }

  const userId = existingUser?.id ?? (await auth.api.createUser({ body: { email, name: input.ownerName } })).user.id;
  const organizationId = existingOrg?.id ?? (await auth.api.createOrganization({ body: { name: input.orgName, slug: input.slug, userId } }))!.id;

  const [membership] = await db
    .select({ id: member.id })
    .from(member)
    .where(and(eq(member.organizationId, organizationId), eq(member.userId, userId)));
  if (!membership) await auth.api.addMember({ body: { userId, organizationId, role: "owner" } });

  await ensureDriversTeam(env, organizationId);
  await orgFor(env, organizationId, input.region).listDrivers(organizationId);
  return { userId, organizationId };
}
