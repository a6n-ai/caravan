import { z } from "zod";

export type Presence = "required" | "optional" | "off";

/** What an organization may require or remove. `messages` is not here: a customer's opt-out is always honoured. */
export const BUILT_IN = [
  "name",
  "serviceMinutes",
  "orderRef",
  "phone",
  "email",
  "address.unit",
  "address.city",
  "address.region",
  "address.postalCode",
  "address.country",
  "brand",
  "window",
  "load",
  "notes",
] as const;
export type BuiltIn = (typeof BUILT_IN)[number];

export const BUILT_IN_LABEL: Record<BuiltIn, string> = {
  name: "Name",
  serviceMinutes: "Minutes at the door",
  orderRef: "Order number",
  phone: "Phone",
  email: "Email",
  "address.unit": "Unit",
  "address.city": "City",
  "address.region": "Region",
  "address.postalCode": "Postal code",
  "address.country": "Country",
  brand: "Brand",
  window: "Time window",
  load: "Load",
  notes: "Notes",
};

/** What a person can type in: every built-in field. */
export const BY_HAND: readonly BuiltIn[] = BUILT_IN;

// A missing `address` object is the missing line: the line is its only required key.
const ALWAYS_LABEL: Record<string, string> = { date: "Date", address: "Address line", "address.line": "Address line" };

/** The longest text the form takes per built-in field. Keep in step with packages/sdk/src/deliveries.ts (a test checks it). */
export const TEXT_LIMIT: Partial<Record<BuiltIn, number>> = {
  name: 120,
  brand: 40,
  phone: 40,
  email: 200,
  orderRef: 64,
  "address.unit": 40,
  "address.city": 80,
  "address.region": 80,
  "address.postalCode": 20,
  "address.country": 3,
  notes: 2000,
};

/** The longest id for a delivery, as in the SDK (a test checks it). */
export const EXTERNAL_ID_MAX = 64;

/** What follows a field's label in a refusal; shared with the csv import so both read alike. */
export const REASON = { tooLong: " is too long", wholeNumber: " must be a whole number", checkValue: ": check this value" } as const;

/** Zod's wording for a refusal, as a sentence about the field. Never repeats what was typed. */
function plainMessage(label: string, message: string): string {
  if (message.endsWith("received undefined")) return `${label}: required`;
  if (message.startsWith("Too big")) return `${label}${REASON.tooLong}`;
  // A number under its minimum is not "short"; the limit is a bound, not typed text.
  const bound = /^Too small: expected number to be (>=?)\s*(-?[\d.]+)/.exec(message);
  if (bound) return bound[1] === ">=" ? `${label} cannot be below ${bound[2]}` : `${label} must be above ${bound[2]}`;
  if (message.startsWith("Too small")) return `${label} is too short`;
  if (/expected (int|number)/.test(message)) return `${label}${REASON.wholeNumber}`;
  if (message.startsWith("The window")) return `${label} must end after it starts`;
  if (/^(Invalid|Times look like)/.test(message)) return `${label}${REASON.checkValue}`;
  return `${label}: ${message}`;
}

/** A refusal `<path>: <message>` with the path as the label staff know it; a path it cannot place stays as it was. */
export function plainError(error: string, settings: Pick<FieldSettings, "own">): string {
  const cut = error.indexOf(": ");
  if (cut < 0) return error;
  // The two times of a window are refused under their own names, but staff know one field.
  const path = error.slice(0, cut).replace(/^window\.(from|to)$/, "window");
  const label = Object.hasOwn(BUILT_IN_LABEL, path)
    ? BUILT_IN_LABEL[path as BuiltIn]
    : Object.hasOwn(ALWAYS_LABEL, path)
      ? ALWAYS_LABEL[path]
      : path.startsWith("fields.")
        ? settings.own.find((f) => f.key === path.slice(7))?.label
        : undefined;
  return label ? plainMessage(label, error.slice(cut + 2)) : error;
}

/** The labels staff know for keys a save left out; a key it cannot place stays as it was. */
export function ignoredLabels(ignored: string[], settings: Pick<FieldSettings, "own">): string[] {
  return ignored.map((key) =>
    Object.hasOwn(BUILT_IN_LABEL, key) ? BUILT_IN_LABEL[key as BuiltIn] : key.startsWith("fields.") ? (settings.own.find((f) => f.key === key.slice(7))?.label ?? key) : key,
  );
}

/** The two times of a window as one value: none when both are empty, "half" when only one is filled. */
export function windowValue(from: string, to: string): { from: string; to: string } | null | "half" {
  if (!from && !to) return null;
  return from && to ? { from, to } : "half";
}

/** What goes under `fields` for the own fields a person filled in; an empty one is left out. */
export function ownFieldValues(
  own: readonly OwnField[],
  typed: (name: string) => string,
  flags: Record<string, boolean>,
  choices: Record<string, string>,
): Record<string, string | number | boolean> {
  const out: Record<string, string | number | boolean> = {};
  for (const f of own) {
    const entered = typed(`fields.${f.key}`);
    if (f.type === "yesNo") {
      // No key when unanswered: a required one is refused by name on the server.
      if (Object.hasOwn(flags, f.key)) out[f.key] = flags[f.key];
    } else if (f.type === "choice") {
      if (Object.hasOwn(choices, f.key) && choices[f.key]) out[f.key] = choices[f.key];
    } else if (entered) {
      out[f.key] = f.type === "number" ? Number(entered) : entered;
    }
  }
  return out;
}

export type FieldType = "text" | "longText" | "number" | "date" | "yesNo" | "choice";
export type OwnField = {
  key: string;
  label: string;
  type: FieldType;
  required: boolean;
  driverSees: boolean;
  retired: boolean;
  choices: { value: string; retired: boolean }[];
};
export type FieldSettings = { builtIn: Record<BuiltIn, Presence>; own: OwnField[]; defaultServiceMinutes: number };

export const DEFAULT_FIELD_SETTINGS: FieldSettings = {
  builtIn: Object.fromEntries(BUILT_IN.map((k) => [k, "optional"])) as Record<BuiltIn, Presence>,
  own: [],
  defaultServiceMinutes: 5,
};

export const MIN_RETENTION_DAYS = 30;
export const MAX_RETENTION_DAYS = 730;
export const MAX_OWN_FIELDS = 50;
export const MAX_CHOICES = 50;
export const MAX_SETTINGS_BYTES = 32 * 1024;
export const TEXT_MAX = 200;
export const LONG_TEXT_MAX = 2000;

const KEY = /^[a-z][a-zA-Z0-9_]{0,39}$/;
const RESERVED = (key: string) => key in Object.prototype;

/** Why `next` cannot replace `previous`, in a sentence for staff; null when it can. */
export function settingsProblem(next: FieldSettings, previous: FieldSettings): string | null {
  if (!Number.isInteger(next.defaultServiceMinutes) || next.defaultServiceMinutes < 1 || next.defaultServiceMinutes > 240) {
    return "Minutes at the door must be a whole number from 1 to 240.";
  }
  if (next.own.length > MAX_OWN_FIELDS) return `A delivery can have at most ${MAX_OWN_FIELDS} fields of your own.`;
  const seen = new Set<string>();
  for (const f of next.own) {
    if (!KEY.test(f.key)) return `"${f.key}" is not a usable field key. Start with a lowercase letter, then letters, digits or _, up to 40 characters.`;
    if (RESERVED(f.key)) return `"${f.key}" is a name the system keeps for itself. Pick another key.`;
    if (seen.has(f.key)) return `Two fields use the key "${f.key}".`;
    seen.add(f.key);
    if (!f.label.trim()) return "Every field needs a label.";
    if (f.choices.length > MAX_CHOICES) return `"${f.label}" can have at most ${MAX_CHOICES} choices.`;
    const values = new Set<string>();
    for (const c of f.choices) {
      if (!c.value.trim()) return "A choice cannot be empty.";
      if (values.has(c.value)) return `"${f.label}" lists the choice "${c.value}" twice.`;
      values.add(c.value);
    }
    if (f.type === "choice" && !f.retired && !f.choices.some((c) => !c.retired)) return `"${f.label}" needs at least one choice.`;
  }
  for (const old of previous.own) {
    const now = next.own.find((f) => f.key === old.key);
    if (!now) return `"${old.label}" cannot be deleted. Retire it instead; values already saved stay.`;
    if (now.type !== old.type) return `"${old.label}" cannot change what kind of field it is.`;
    for (const c of old.choices) {
      if (!now.choices.some((n) => n.value === c.value)) return `The choice "${c.value}" of "${old.label}" cannot be deleted. Retire it instead.`;
    }
  }
  if (new TextEncoder().encode(JSON.stringify(next)).length > MAX_SETTINGS_BYTES) return "These fields are too big to save. The limit is 32 KB.";
  return null;
}

const presence = z.enum(["required", "optional", "off"]);
// Loose caps so a huge body stops early; the exact limits and their sentences are in `settingsProblem`.
const SHAPE_CAP = 100;
const ownField = z.strictObject({
  key: z.string().max(TEXT_MAX),
  label: z.string().trim().max(TEXT_MAX),
  type: z.enum(["text", "longText", "number", "date", "yesNo", "choice"]),
  required: z.boolean(),
  driverSees: z.boolean(),
  retired: z.boolean(),
  choices: z.array(z.strictObject({ value: z.string().max(TEXT_MAX), retired: z.boolean() })).max(SHAPE_CAP),
});

/** The shape only; `settingsProblem` holds the rules. */
export const fieldSettingsSchema: z.ZodType<FieldSettings> = z.strictObject({
  builtIn: z.strictObject(Object.fromEntries(BUILT_IN.map((k) => [k, presence])) as Record<BuiltIn, typeof presence>),
  own: z.array(ownField).max(SHAPE_CAP),
  defaultServiceMinutes: z.number(),
});
