import { ForbiddenError, ValidationError } from "@foundry/commons/errors";
import { issueText } from "../core/check-delivery";
import { canLookUp, lookupAddress } from "../core/geocode";
import { orgFor } from "../do/client";
import type { Env } from "../env";
import { allows } from "../shared/permissions";
import { MAX_ZONE_LENGTH } from "../shared/time-zone";
import { startPointSchema, type PinAnswer, type StartPoint } from "../shared/start-point";
import type { Principal } from "./principal";

export async function readTimeZone(env: Env, p: Principal): Promise<string | null> {
  if (!allows(p.roles, "settings", "manage")) throw new ForbiddenError();
  return orgFor(env, p.organizationId).timeZone(p.organizationId);
}

export async function saveTimeZone(env: Env, p: Principal, zone: unknown): Promise<void> {
  if (!allows(p.roles, "settings", "manage")) throw new ForbiddenError();
  if (typeof zone === "string" && zone.length > MAX_ZONE_LENGTH) throw new ValidationError(`A time zone name has at most ${MAX_ZONE_LENGTH} characters.`);
  if (zone !== null && typeof zone !== "string") throw new ValidationError("Choose a time zone from the list.");
  const saved = await orgFor(env, p.organizationId).saveTimeZone(p.organizationId, zone, { kind: "person", id: p.userId });
  if ("problem" in saved) throw new ValidationError(saved.problem);
}

export async function readStartPoint(env: Env, p: Principal): Promise<StartPoint | null> {
  if (!allows(p.roles, "settings", "manage")) throw new ForbiddenError();
  return orgFor(env, p.organizationId).startPoint(p.organizationId);
}

export async function saveStartPoint(env: Env, p: Principal, input: unknown, fetcher?: typeof fetch): Promise<{ pin: PinAnswer }> {
  if (!allows(p.roles, "settings", "manage")) throw new ForbiddenError();
  const org = orgFor(env, p.organizationId);
  const by = { kind: "person", id: p.userId } as const;
  if (input === null) {
    await org.saveStartPoint(p.organizationId, null, by);
    return { pin: "cleared" };
  }
  const parsed = startPointSchema.safeParse(input);
  if (!parsed.success) {
    const issue = parsed.error.issues[0];
    // Field and rule only: an unknown key is something the person typed, so it is not repeated.
    const where = issue.path.join(".");
    throw new ValidationError(
      issue.code === "unrecognized_keys" ? `${where || "start point"}: has a field that is not allowed` : where ? issueText(issue) : "start point: check this value",
    );
  }
  let value = parsed.data;
  let pin: PinAnswer = value.point ? "given" : "missing";
  // Looked up before the write, which stays one synchronous call in the store.
  if (!value.point && canLookUp(env) && (await org.reserveLookup(p.organizationId))) {
    const found = await lookupAddress(env, value.address, fetcher);
    if (found.kind === "found" || found.kind === "doubtful") {
      value = { ...value, point: { lat: found.lat, lng: found.lng } };
      pin = found.kind;
    }
  }
  await org.saveStartPoint(p.organizationId, value, by);
  return { pin };
}
