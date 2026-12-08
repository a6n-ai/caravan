import { ForbiddenError, NotFoundError, ValidationError } from "@foundry/commons/errors";
import { and, desc, eq } from "drizzle-orm";
import { createAuth } from "../auth";
import { securityDb } from "../db/security/client";
import { apiKey, member } from "../db/security/schema";
import type { Env } from "../env";
import { KEY_PREFIX } from "../shared/api-key";
import type { ApiKeyRow } from "../shared/console";
import { allows } from "../shared/permissions";
import type { KeyPrincipal, Principal } from "./principal";

function assertMayManage(p: Principal): void {
  if (!allows(p.roles, "apikey", "manage")) throw new ForbiddenError();
}

/** Live keys only. The stored hash is never selected. */
export async function listApiKeys(env: Env, p: Principal): Promise<ApiKeyRow[]> {
  assertMayManage(p);
  const rows = await securityDb(env)
    .select({ id: apiKey.id, name: apiKey.name, start: apiKey.start, createdAt: apiKey.createdAt })
    .from(apiKey)
    .where(and(eq(apiKey.referenceId, p.organizationId), eq(apiKey.enabled, true)))
    .orderBy(desc(apiKey.createdAt));
  return rows.map((r) => ({ id: r.id, name: r.name ?? "", start: r.start, createdAt: r.createdAt.toISOString() }));
}

/** The secret is returned once; only its hash is stored. */
export async function createApiKey(env: Env, p: Principal, input: { name: string }): Promise<{ id: string; secret: string }> {
  assertMayManage(p);
  const name = input.name.trim();
  if (!name || name.length > 32) throw new ValidationError("Give the key a name of up to 32 characters");
  // The key belongs to the organization. The plugin wants a person it lets manage keys, which is an owner.
  const [owner] = await securityDb(env)
    .select({ userId: member.userId })
    .from(member)
    .where(and(eq(member.organizationId, p.organizationId), eq(member.role, "owner")))
    .limit(1);
  if (!owner) throw new ForbiddenError("This organization has no owner");
  const created = await createAuth(env).api.createApiKey({ body: { name, organizationId: p.organizationId, userId: owner.userId } });
  return { id: created.id, secret: created.key };
}

export async function revokeApiKey(env: Env, p: Principal, id: string): Promise<void> {
  assertMayManage(p);
  const revoked = await securityDb(env)
    .update(apiKey)
    .set({ enabled: false })
    .where(and(eq(apiKey.id, id), eq(apiKey.referenceId, p.organizationId)))
    .returning({ id: apiKey.id });
  if (!revoked.length) throw new NotFoundError();
}

export async function resolveApiKey(env: Env, secret: string): Promise<KeyPrincipal | null> {
  if (!secret.startsWith(KEY_PREFIX)) return null;
  const found = await createAuth(env).api.verifyApiKey({ body: { key: secret } });
  if (!found.valid || !found.key) return null;
  return { organizationId: found.key.referenceId, keyId: found.key.id, userId: null, roles: [] };
}
