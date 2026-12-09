import { ForbiddenError, ValidationError } from "@foundry/commons/errors";
import { orgFor } from "../do/client";
import type { Env } from "../env";
import { allows } from "../shared/permissions";
import type { Principal } from "./principal";

export async function readTimeZone(env: Env, p: Principal): Promise<string | null> {
  if (!allows(p.roles, "settings", "manage")) throw new ForbiddenError();
  return orgFor(env, p.organizationId).timeZone(p.organizationId);
}

export async function saveTimeZone(env: Env, p: Principal, zone: unknown): Promise<void> {
  if (!allows(p.roles, "settings", "manage")) throw new ForbiddenError();
  if (zone !== null && typeof zone !== "string") throw new ValidationError("Choose a time zone from the list.");
  const saved = await orgFor(env, p.organizationId).saveTimeZone(p.organizationId, zone, { kind: "person", id: p.userId });
  if ("problem" in saved) throw new ValidationError(saved.problem);
}
