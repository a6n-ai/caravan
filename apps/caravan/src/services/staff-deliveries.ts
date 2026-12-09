import { deliveryDateSchema, deliverySchema, pointSchema, type DeliveryResult } from "@caravan/sdk";
import { ForbiddenError, NotFoundError, ValidationError } from "@foundry/commons/errors";
import { nanoid } from "nanoid";
import { issueText } from "../core/check-delivery";
import type { Actor } from "../do/audit";
import { orgFor } from "../do/client";
import { FOREIGN, NOT_HERE } from "../do/delivery-errors";
import type { Env } from "../env";
import type { DeliveryForm, DeliveryRow, EditableDelivery } from "../shared/console";
import { ignoredLabels, plainError } from "../shared/delivery-fields";
import { isStaffMade } from "../shared/staff-made";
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
      name: isStaffMade(d.source) && d.name === d.externalId ? address : d.name,
      address,
      pin: d.location.status,
      pinSource: d.location.source,
      from: isStaffMade(d.source) ? "hand" : "app",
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

const UNREADABLE = "That delivery could not be read. Reload the page and try again.";
const notHand = (verb: "changed" | "removed") => `Only deliveries added by hand can be ${verb} here. An app owns this one.`;

const staffSettings = async (env: Env, p: Principal) => (await orgFor(env, p.organizationId).fieldSettings(p.organizationId)).settings;

// Errors name fields, never what was typed: a refusal must not carry a customer's details.
async function typedDelivery(env: Env, p: Principal, input: unknown, externalId: string) {
  const { externalId: _id, revision: _revision, ...typed } = input as Record<string, unknown>;
  const parsed = deliverySchema.omit({ revision: true }).safeParse({ ...typed, externalId });
  if (!parsed.success) throw new ValidationError(plainError(issueText(parsed.error.issues[0]), await staffSettings(env, p)));
  return parsed.data;
}

/** A refusal of the store as the error staff should see; a save or an unchanged answer is returned with its ignored labels. */
async function settled(env: Env, p: Principal, result: DeliveryResult, verb: "changed" | "removed"): Promise<string[]> {
  if (result.result === "invalid") {
    if (result.error === FOREIGN) throw new ValidationError(notHand(verb));
    if (result.error === NOT_HERE) throw new NotFoundError(NOT_HERE);
    throw new ValidationError(plainError(result.error ?? "That delivery could not be saved", await staffSettings(env, p)));
  }
  return result.ignored?.length ? ignoredLabels(result.ignored, await staffSettings(env, p)) : [];
}

const readable = (input: unknown): input is Record<string, unknown> => !!input && typeof input === "object" && !Array.isArray(input);

export async function addByHand(env: Env, p: Principal, input: unknown): Promise<{ externalId: string; ignored: string[] }> {
  if (!allows(p.roles, "delivery", "write")) throw new ForbiddenError();
  if (!readable(input)) throw new ValidationError(UNREADABLE);
  const externalId = `hand_${nanoid()}`;
  const item = await typedDelivery(env, p, input, externalId);
  const result = await orgFor(env, p.organizationId).saveByStaff(p.organizationId, item, byPerson(p), "hand", "add");
  return { externalId, ignored: await settled(env, p, result, "changed") };
}

export async function editByHand(env: Env, p: Principal, input: unknown): Promise<{ ignored: string[] }> {
  if (!allows(p.roles, "delivery", "write")) throw new ForbiddenError();
  if (!readable(input) || typeof input.externalId !== "string" || !input.externalId) throw new ValidationError(UNREADABLE);
  const item = await typedDelivery(env, p, input, input.externalId);
  const result = await orgFor(env, p.organizationId).saveByStaff(p.organizationId, item, byPerson(p), "hand", "edit");
  return { ignored: await settled(env, p, result, "changed") };
}

export async function removeByHand(env: Env, p: Principal, input: { externalId: string }): Promise<void> {
  if (!allows(p.roles, "delivery", "write")) throw new ForbiddenError();
  await settled(env, p, await orgFor(env, p.organizationId).removeByStaff(p.organizationId, input.externalId, byPerson(p)), "removed");
}

export async function readEditable(env: Env, p: Principal, externalId: string): Promise<EditableDelivery> {
  if (!allows(p.roles, "delivery", "write")) throw new ForbiddenError();
  const org = orgFor(env, p.organizationId);
  const held = await org.deliveryForEdit(p.organizationId, externalId);
  if (!held) throw (await org.liveSource(p.organizationId, externalId)) ? new ValidationError(notHand("changed")) : new NotFoundError(NOT_HERE);
  const { externalId: id, date, name, phone, email, address, notes, serviceMinutes, orderRef, brand, window, load, fields } = held;
  return { externalId: id, date, name, phone, email, address, notes, serviceMinutes, orderRef, brand, window, load, fields };
}
