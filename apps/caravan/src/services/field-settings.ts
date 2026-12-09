import { ForbiddenError, ValidationError } from "@foundry/commons/errors";
import { RETENTION_PROBLEM, validRetention } from "../do/cleanup";
import { orgFor } from "../do/client";
import type { Env } from "../env";
import { fieldSettingsSchema, type FieldSettings } from "../shared/delivery-fields";
import { allows } from "../shared/permissions";
import type { KeyPrincipal, Principal } from "./principal";

export async function readFieldSettings(env: Env, p: Principal): Promise<{ version: number; settings: FieldSettings }> {
  if (!allows(p.roles, "settings", "manage")) throw new ForbiddenError();
  const { version, settings } = await orgFor(env, p.organizationId).fieldSettings(p.organizationId);
  return { version, settings };
}

export async function saveFieldSettings(env: Env, p: Principal, input: unknown): Promise<{ version: number }> {
  if (!allows(p.roles, "settings", "manage")) throw new ForbiddenError();
  const parsed = fieldSettingsSchema.safeParse(input);
  if (!parsed.success) throw new ValidationError("Those fields could not be read. Reload the page and try again.");
  const saved = await orgFor(env, p.organizationId).saveFieldSettings(p.organizationId, parsed.data, { kind: "person", id: p.userId });
  if ("problem" in saved) throw new ValidationError(saved.problem);
  return saved;
}

// A key has no role: holding one is the permission to read its own organization's schema.
export async function readSchema(env: Env, key: KeyPrincipal): Promise<{ version: number; schema: object }> {
  const { version, json } = await orgFor(env, key.organizationId).fieldSettings(key.organizationId);
  return { version, schema: json };
}

export async function readRetention(env: Env, p: Principal): Promise<number> {
  if (!allows(p.roles, "settings", "manage")) throw new ForbiddenError();
  return orgFor(env, p.organizationId).retention(p.organizationId);
}

export async function saveRetention(env: Env, p: Principal, days: number): Promise<void> {
  if (!allows(p.roles, "settings", "manage")) throw new ForbiddenError();
  const saved = await orgFor(env, p.organizationId).saveRetention(p.organizationId, days, { kind: "person", id: p.userId });
  if ("problem" in saved) throw new ValidationError(saved.problem);
}

export async function countExpired(env: Env, p: Principal, days: number): Promise<number> {
  if (!allows(p.roles, "settings", "manage")) throw new ForbiddenError();
  if (!validRetention(days)) throw new ValidationError(RETENTION_PROBLEM);
  return orgFor(env, p.organizationId).countExpired(p.organizationId, days);
}
