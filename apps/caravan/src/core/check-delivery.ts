import { deliveryDateSchema, type Delivery, type SentDelivery } from "@caravan/sdk";
import type { z } from "zod";
import { BUILT_IN, LONG_TEXT_MAX, TEXT_MAX, type FieldSettings, type OwnField } from "../shared/delivery-fields";

export type DeliveryCheck = { ok: true; delivery: Delivery; ignored: string[] } | { ok: false; error: string };

// Empty is the same as not sent, so a form that submits "" for a box left blank is not refused.
const absent = (v: unknown) => v === null || v === undefined || v === "";

/** One refusal as `<path>: <message>`; a key that was never defined names the key. */
export function issueText(issue: z.core.$ZodIssue): string {
  if (issue.code === "unrecognized_keys") return `${[...issue.path, issue.keys[0]].join(".")}: not a field here`;
  return `${issue.path.join(".")}: ${issue.message}`;
}

function ownValue(field: OwnField, v: unknown): { value: string | number | boolean } | { problem: string } {
  switch (field.type) {
    case "text":
    case "longText": {
      const max = field.type === "text" ? TEXT_MAX : LONG_TEXT_MAX;
      if (typeof v !== "string") return { problem: "must be text" };
      return v.length > max ? { problem: `is longer than ${max} characters` } : { value: v };
    }
    case "number":
      return typeof v === "number" && Number.isFinite(v) ? { value: v } : { problem: "must be a number" };
    case "date":
      return typeof v === "string" && deliveryDateSchema.safeParse(v).success ? { value: v } : { problem: "must be a date like 2026-12-09" };
    case "yesNo":
      return typeof v === "boolean" ? { value: v } : { problem: "must be yes or no" };
    case "choice":
      return typeof v === "string" && field.choices.some((c) => c.value === v && !c.retired) ? { value: v } : { problem: "is not one of the choices" };
  }
}

/** Judges one delivery against an organization's fields. Pure: the caller records which version of the settings it used. */
export function checkDelivery(input: SentDelivery, settings: FieldSettings, fallbackName?: string): DeliveryCheck {
  const sent = input.fields;
  for (const key of Object.keys(sent)) {
    if (!settings.own.some((f) => f.key === key)) return { ok: false, error: `fields.${key}: not a field here` };
  }

  const out = { ...input, address: { ...input.address }, fields: {} as Record<string, string | number | boolean> } as Record<string, any>;
  const ignored: string[] = [];
  for (const key of BUILT_IN) {
    const [group, leaf] = key.includes(".") ? (key.split(".") as [string, string]) : [null, key];
    const holder = group ? out[group] : out;
    const here = !absent(holder[leaf]);
    const presence = settings.builtIn[key];
    if (presence === "off") {
      if (here) ignored.push(key);
      holder[leaf] = leaf === "notes" ? "" : null;
    } else if (presence === "required" && !here) {
      return { ok: false, error: `${key}: required` };
    }
  }
  if (absent(out.name)) out.name = absent(out.orderRef) ? (fallbackName || input.externalId) : out.orderRef;
  out.serviceMinutes ??= settings.defaultServiceMinutes;

  for (const field of settings.own) {
    // Own properties only: a field keyed "constructor" must not read Object.prototype.
    const sentValue = Object.hasOwn(sent, field.key) ? sent[field.key] : undefined;
    const raw = typeof sentValue === "string" ? sentValue.trim() : sentValue;
    if (field.retired) {
      if (!absent(raw)) ignored.push(`fields.${field.key}`);
    } else if (absent(raw)) {
      if (field.required) return { ok: false, error: `fields.${field.key}: required` };
    } else {
      const got = ownValue(field, raw);
      if ("problem" in got) return { ok: false, error: `fields.${field.key}: ${got.problem}` };
      out.fields[field.key] = got.value;
    }
  }
  return { ok: true, delivery: out as Delivery, ignored };
}
