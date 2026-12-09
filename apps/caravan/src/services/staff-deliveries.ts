import { deliveryDateSchema, deliverySchema, pointSchema } from "@caravan/sdk";
import { ForbiddenError, NotFoundError, ValidationError } from "@foundry/commons/errors";
import { nanoid } from "nanoid";
import { issueText } from "../core/check-delivery";
import type { Actor } from "../do/audit";
import { orgFor } from "../do/client";
import type { Env } from "../env";
import type { DeliveryForm, DeliveryRow } from "../shared/console";
import { allows } from "../shared/permissions";
import type { Principal } from "./principal";

const byPerson = (p: Principal): Actor => ({ kind: "person", id: p.userId });

export async function listStaffDeliveries(env: Env, p: Principal, date: unknown): Promise<DeliveryRow[]> {
  if (!allows(p.roles, "delivery", "read")) throw new ForbiddenError();
  const parsed = deliveryDateSchema.safeParse(date);
  if (!parsed.success) throw new ValidationError("Give the date as YYYY-MM-DD");
  const rows = await orgFor(env, p.organizationId).deliveriesForStaff(p.organizationId, parsed.data);
  return rows.map((d) => {
    const address = [d.address.line, d.address.city].filter(Boolean).join(", ");
    return {
      externalId: d.externalId,
      // Left unnamed, a hand delivery is stored under its made-up id, which means nothing to staff.
      name: d.source === "hand" && d.name === d.externalId ? address : d.name,
      address,
      pin: d.location.status,
      pinSource: d.location.source,
      from: d.source === "hand" ? "hand" : "app",
    };
  });
}

export async function readDeliveryForm(env: Env, p: Principal): Promise<DeliveryForm> {
  if (!allows(p.roles, "delivery", "write")) throw new ForbiddenError();
  const { settings } = await orgFor(env, p.organizationId).fieldSettings(p.organizationId);
  return {
    builtIn: settings.builtIn,
    own: settings.own.filter((f) => !f.retired).map((f) => ({ ...f, choices: f.choices.filter((c) => !c.retired) })),
    defaultServiceMinutes: settings.defaultServiceMinutes,
  };
}

export async function fixAddress(env: Env, p: Principal, input: { externalId: string } & ({ lat: number; lng: number } | { retry: true })): Promise<void> {
  if (!allows(p.roles, "delivery", "write")) throw new ForbiddenError();
  let fix: { lat: number; lng: number } | "retry" = "retry";
  if (!("retry" in input)) {
    const point = pointSchema.safeParse({ lat: input.lat, lng: input.lng });
    if (!point.success) throw new ValidationError("That pin is not on the map");
    fix = point.data;
  }
  const done = await orgFor(env, p.organizationId).fixPin(p.organizationId, input.externalId, fix, byPerson(p));
  if (done === "no delivery") throw new NotFoundError("That delivery is not here");
  if (done === "not retryable") throw new ValidationError("Only an address that could not be found can be looked up again");
}

// Errors name fields, never what was typed: a refusal must not carry a customer's details.
export async function addByHand(env: Env, p: Principal, input: unknown): Promise<{ externalId: string }> {
  if (!allows(p.roles, "delivery", "write")) throw new ForbiddenError();
  if (!input || typeof input !== "object" || Array.isArray(input)) throw new ValidationError("That delivery could not be read. Reload the page and try again.");
  const { externalId: _id, revision: _revision, ...typed } = input as Record<string, unknown>;
  const externalId = `hand_${nanoid()}`;
  const parsed = deliverySchema.safeParse({ ...typed, externalId, revision: 1 });
  if (!parsed.success) throw new ValidationError(issueText(parsed.error.issues[0]));
  const [result] = await orgFor(env, p.organizationId).putDeliveries(p.organizationId, [parsed.data], byPerson(p), "hand");
  if (result.result !== "saved") throw new ValidationError(result.error ?? "That delivery could not be added");
  return { externalId };
}
