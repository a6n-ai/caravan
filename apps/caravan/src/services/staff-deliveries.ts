import { deliveryDateSchema, deliverySchema, pointSchema, type Delivery, type DeliveryResult } from "@caravan/sdk";
import { ForbiddenError, NotFoundError, ValidationError } from "@foundry/commons/errors";
import { nanoid } from "nanoid";
import { issueText } from "../core/check-delivery";
import type { Actor } from "../do/audit";
import { orgFor } from "../do/client";
import { FOREIGN, NOT_HERE, type StaffDelivery } from "../do/delivery-errors";
import type { Env } from "../env";
import type { DeliveryForm, DeliveryRow, EditableDelivery } from "../shared/console";
import { addressText, isFallbackName } from "../shared/address-text";
import { BUILT_IN, EXTERNAL_ID_MAX, ignoredLabels, plainError, type FieldSettings } from "../shared/delivery-fields";
import { plannedLabel } from "../shared/driver";
import { isStaffMade } from "../shared/staff-made";
import { allows } from "../shared/permissions";
import { driversOf } from "./drivers";
import type { Principal } from "./principal";

export const byPerson = (p: Principal): Actor => ({ kind: "person", id: p.userId });

// Left unnamed, a hand delivery is stored under its made-up id, which means nothing to staff.
export const staffName = (d: { source: string; name: string; externalId: string; address: { line: string; city?: string | null } }) =>
  isStaffMade(d.source) && d.name === d.externalId ? addressText(d.address) : d.name;

export async function listStaffDeliveries(env: Env, p: Principal, date: unknown): Promise<DeliveryRow[]> {
  if (!allows(p.roles, "delivery", "read")) throw new ForbiddenError();
  const parsed = deliveryDateSchema.safeParse(date);
  if (!parsed.success) throw new ValidationError("Give the date as YYYY-MM-DD");
  const org = orgFor(env, p.organizationId);
  const [rows, planned] = await Promise.all([org.deliveriesForStaff(p.organizationId, parsed.data), org.plannedDriversByStop(p.organizationId, parsed.data)]);
  const roster = Object.keys(planned).length ? new Map((await driversOf(env, p.organizationId)).map((d) => [d.userId, d])) : null;
  return rows.map((d) => {
    const address = addressText(d.address);
    return {
      externalId: d.externalId,
      name: staffName(d),
      address,
      pin: d.location.status,
      pinSource: d.location.source,
      point: d.location.point,
      from: d.source === "csv" ? "file" : isStaffMade(d.source) ? "hand" : "app",
      driver: Object.hasOwn(planned, d.externalId) ? plannedLabel(roster?.get(planned[d.externalId]!)) : null,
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
const notHand = (verb: "changed" | "removed") => `Only deliveries added by hand or from a file can be ${verb} here. An app owns this one.`;

export const staffSettings = async (env: Env, p: Principal) => (await orgFor(env, p.organizationId).fieldSettings(p.organizationId)).settings;

// Errors name fields, never what was typed: a refusal must not carry a customer's details.
export function parseTyped(input: Record<string, unknown>, externalId: string, settings: FieldSettings): { ok: true; item: StaffDelivery } | { ok: false; error: string } {
  const { externalId: _id, revision: _revision, ...typed } = input;
  const parsed = deliverySchema.omit({ revision: true }).safeParse({ ...typed, externalId });
  return parsed.success ? { ok: true, item: parsed.data } : { ok: false, error: plainError(issueText(parsed.error.issues[0]), settings) };
}

async function typedDelivery(env: Env, p: Principal, input: unknown, externalId: string) {
  const parsed = parseTyped(input as Record<string, unknown>, externalId, await staffSettings(env, p));
  if (!parsed.ok) throw new ValidationError(parsed.error);
  return parsed.item;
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

const filled = (v: unknown) => v !== null && v !== undefined && v !== "";

/** What a delivery still holds in fields the organization no longer takes: they are left out of the form, so an edit drops them. */
function hiddenKeys(held: Delivery, settings: FieldSettings): string[] {
  const builtIn = BUILT_IN.filter((key) => {
    if (settings.builtIn[key] !== "off") return false;
    const value: unknown = key.startsWith("address.") ? held.address[key.slice(8) as "unit"] : held[key as "name"];
    // Off, these two are still filled in by the store, so holding a value is not a sign they were kept.
    if (key === "name") return !isFallbackName(held);
    if (key === "serviceMinutes") return filled(value) && value !== settings.defaultServiceMinutes;
    return filled(value);
  });
  const own = Object.entries(held.fields).filter(([key, value]) => filled(value) && settings.own.find((f) => f.key === key)?.retired !== false).map(([key]) => `fields.${key}`);
  return [...builtIn, ...own];
}

const readable = (input: unknown): input is Record<string, unknown> => !!input && typeof input === "object" && !Array.isArray(input);

export async function addByHand(env: Env, p: Principal, input: unknown): Promise<{ externalId: string; ignored: string[] }> {
  if (!allows(p.roles, "delivery", "write")) throw new ForbiddenError();
  if (!readable(input)) throw new ValidationError(UNREADABLE);
  const externalId = `hand_${nanoid()}`;
  const item = await typedDelivery(env, p, input, externalId);
  const result = await orgFor(env, p.organizationId).saveByStaff(p.organizationId, item, byPerson(p), "add");
  return { externalId, ignored: await settled(env, p, result, "changed") };
}

export async function editByHand(env: Env, p: Principal, input: unknown): Promise<{ ignored: string[] }> {
  if (!allows(p.roles, "delivery", "write")) throw new ForbiddenError();
  if (!readable(input) || typeof input.externalId !== "string" || !input.externalId || input.externalId.length > EXTERNAL_ID_MAX) throw new ValidationError(UNREADABLE);
  const item = await typedDelivery(env, p, input, input.externalId);
  const org = orgFor(env, p.organizationId);
  const held = await org.deliveryForEdit(p.organizationId, input.externalId);
  const result = await org.saveByStaff(p.organizationId, item, byPerson(p), "edit");
  const ignored = await settled(env, p, result, "changed");
  if (result.result !== "saved" || !held) return { ignored };
  const settings = await staffSettings(env, p);
  return { ignored: [...new Set([...ignored, ...ignoredLabels(hiddenKeys(held, settings), settings)])] };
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
  const { externalId: id, date, name: stored, phone, email, address, notes, serviceMinutes, orderRef, brand, window, load, fields } = held;
  // A name the store made up is not something to retype, and saving it back would pin it as if typed.
  const name = isFallbackName(held) ? null : stored;
  return { externalId: id, date, name, phone, email, address, notes, serviceMinutes, orderRef, brand, window, load, fields };
}
