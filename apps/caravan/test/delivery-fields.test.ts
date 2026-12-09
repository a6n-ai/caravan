import { deliverySchema } from "@caravan/sdk";
import { describe, expect, it } from "vitest";
import { checkDelivery, issueText } from "../src/core/check-delivery";
import { deliveryJsonSchema } from "../src/core/delivery-json-schema";
import { BUILT_IN, BY_HAND, DEFAULT_FIELD_SETTINGS, TEXT_LIMIT, ignoredLabels, ownFieldValues, plainError, settingsProblem, windowValue, type FieldSettings, type OwnField, type Presence } from "../src/shared/delivery-fields";

const base = { externalId: "d1", date: "2026-12-09", revision: 1, address: { line: "1 Main St" } };

const own = (over: Partial<OwnField> & Pick<OwnField, "key" | "type">): OwnField => ({
  label: over.key,
  required: false,
  driverSees: false,
  retired: false,
  choices: [],
  ...over,
});
const settings = (builtIn: Partial<Record<keyof FieldSettings["builtIn"], Presence>> = {}, fields: OwnField[] = [], defaultServiceMinutes = 5): FieldSettings => ({
  builtIn: { ...DEFAULT_FIELD_SETTINGS.builtIn, ...builtIn },
  own: fields,
  defaultServiceMinutes,
});
const check = (over: Record<string, unknown>, s: FieldSettings = DEFAULT_FIELD_SETTINGS) => checkDelivery(deliverySchema.parse({ ...base, ...over }), s);
const failure = (over: Record<string, unknown>, s?: FieldSettings) => {
  const r = check(over, s);
  if (r.ok) throw new Error("expected a refusal");
  return r.error;
};
const success = (over: Record<string, unknown>, s?: FieldSettings) => {
  const r = check(over, s);
  if (!r.ok) throw new Error(r.error);
  return r;
};

describe("checking a delivery", () => {
  it("accepts a bare delivery with the defaults", () => {
    const { delivery, ignored } = success({});
    expect(ignored).toEqual([]);
    expect(delivery).toMatchObject({ name: "d1", serviceMinutes: 5, fields: {} });
  });

  it("names a missing required built-in field", () => {
    expect(failure({}, settings({ phone: "required" }))).toBe("phone: required");
    expect(failure({ phone: "" }, settings({ phone: "required" }))).toBe("phone: required");
    expect(failure({}, settings({ "address.postalCode": "required" }))).toBe("address.postalCode: required");
    expect(success({ phone: "555" }, settings({ phone: "required" })).delivery.phone).toBe("555");
  });

  it("lets false satisfy a required yes/no field, and 0 a required number", () => {
    const s = settings({}, [own({ key: "fragile", type: "yesNo", required: true }), own({ key: "floor", type: "number", required: true })]);
    expect(success({ fields: { fragile: false, floor: 0 } }, s).delivery.fields).toEqual({ fragile: false, floor: 0 });
    expect(failure({ fields: { floor: 0 } }, s)).toBe("fields.fragile: required");
    expect(failure({ fields: { fragile: null, floor: 1 } }, s)).toBe("fields.fragile: required");
  });

  it("refuses a key in fields that was never defined", () => {
    expect(failure({ fields: { gate: "12" } })).toBe("fields.gate: not a field here");
  });

  it("drops a removed built-in field and names it", () => {
    const r = success({ phone: "555", load: 4, address: { line: "1 Main St", unit: "2" } }, settings({ phone: "off", load: "off", "address.unit": "off" }));
    expect(r.ignored).toEqual(["phone", "address.unit", "load"]);
    expect(r.delivery).toMatchObject({ phone: null, load: null, address: { unit: null } });
  });

  it("never names a removed field that was left empty", () => {
    const s = settings({ phone: "off", notes: "off", window: "off" });
    expect(success({}, s).ignored).toEqual([]);
    expect(success({ phone: null, notes: "" }, s).ignored).toEqual([]);
    expect(success({ phone: "" }, s).ignored).toEqual([]);
  });

  it("drops a retired own field and names it, and keeps the rest", () => {
    const s = settings({}, [own({ key: "gate", type: "text", retired: true }), own({ key: "floor", type: "number" })]);
    const r = success({ fields: { gate: "12", floor: 3 } }, s);
    expect(r.ignored).toEqual(["fields.gate"]);
    expect(r.delivery.fields).toEqual({ floor: 3 });
    expect(success({ fields: { gate: "" } }, s).ignored).toEqual([]);
  });

  it("keeps only the values that are there, in the order the settings give", () => {
    const s = settings({}, [own({ key: "a", type: "text" }), own({ key: "b", type: "text" }), own({ key: "c", type: "text" })]);
    expect(Object.keys(success({ fields: { c: "3", b: null, a: "1" } }, s).delivery.fields)).toEqual(["a", "c"]);
  });

  it("refuses the wrong type for each kind of field", () => {
    const s = settings({}, [
      own({ key: "t", type: "text" }),
      own({ key: "l", type: "longText" }),
      own({ key: "n", type: "number" }),
      own({ key: "d", type: "date" }),
      own({ key: "y", type: "yesNo" }),
      own({ key: "c", type: "choice", choices: [{ value: "S", retired: false }] }),
    ]);
    expect(success({ fields: { t: "x", l: "y", n: 1.5, d: "2026-12-09", y: true, c: "S" } }, s).delivery.fields).toEqual({ t: "x", l: "y", n: 1.5, d: "2026-12-09", y: true, c: "S" });
    for (const [key, value] of [["t", 4], ["t", "x".repeat(201)], ["l", true], ["l", "x".repeat(2001)], ["n", "4"], ["d", "2026-02-30"], ["d", "tomorrow"], ["y", "yes"], ["c", 1]] as const) {
      expect(failure({ fields: { [key]: value } }, s), `${key}=${String(value)}`).toMatch(new RegExp(`^fields\\.${key}: `));
    }
  });

  it("refuses a retired or unknown choice", () => {
    const s = settings({}, [
      own({
        key: "size",
        type: "choice",
        choices: [
          { value: "S", retired: false },
          { value: "XL", retired: true },
        ],
      }),
    ]);
    expect(success({ fields: { size: "S" } }, s).delivery.fields).toEqual({ size: "S" });
    expect(failure({ fields: { size: "XL" } }, s)).toMatch(/^fields\.size: /);
    expect(failure({ fields: { size: "XXL" } }, s)).toMatch(/^fields\.size: /);
  });

  it("falls back from name to order number to delivery id, and to the default minutes", () => {
    expect(success({ name: "Ana", orderRef: "O-9" }).delivery.name).toBe("Ana");
    expect(success({ orderRef: "O-9" }).delivery.name).toBe("O-9");
    expect(success({}).delivery.name).toBe("d1");
    expect(success({ name: "" }).delivery.name).toBe("d1");
    expect(success({ name: "Ana", serviceMinutes: 9 }).delivery.serviceMinutes).toBe(9);
    expect(success({}, settings({}, [], 12)).delivery.serviceMinutes).toBe(12);
  });

  it("uses the delivery id when the name and order number are both removed", () => {
    const r = success({ name: "Ana", orderRef: "O-9", serviceMinutes: 9 }, settings({ name: "off", orderRef: "off", serviceMinutes: "off" }));
    expect(r.delivery).toMatchObject({ name: "d1", orderRef: null, serviceMinutes: 5 });
    expect(r.ignored).toEqual(["name", "serviceMinutes", "orderRef"]);
  });

  it("can require what has a fallback", () => {
    expect(failure({}, settings({ name: "required" }))).toBe("name: required");
    expect(failure({}, settings({ serviceMinutes: "required" }))).toBe("serviceMinutes: required");
  });

  it("always keeps the customer's choice on messages", () => {
    const everythingOff = settings(Object.fromEntries(Object.keys(DEFAULT_FIELD_SETTINGS.builtIn).map((k) => [k, "off"])));
    for (const s of [DEFAULT_FIELD_SETTINGS, everythingOff]) {
      expect(success({ messages: false }, s).delivery.messages).toBe(false);
      expect(success({}, s).delivery.messages).toBe(true);
    }
  });

  it("does not read inherited properties as sent values", () => {
    const s = settings({}, ["constructor", "toString", "valueOf", "hasOwnProperty"].map((k) => own({ key: k, type: "text" })));
    expect(success({}, s).delivery.fields).toEqual({});
    expect(success({ fields: { constructor: "x" } }, s).delivery.fields).toEqual({ constructor: "x" });
  });

  it("treats spaces like nothing sent", () => {
    const s = settings({}, [own({ key: "gate", type: "text", required: true }), own({ key: "old", type: "text", retired: true })]);
    expect(failure({ fields: { gate: "   " } }, s)).toBe("fields.gate: required");
    const r = success({ fields: { gate: " 12 ", old: "  " } }, s);
    expect(r.delivery.fields).toEqual({ gate: "12" });
    expect(r.ignored).toEqual([]);
  });

  it("keeps a map point an app sends", () => {
    expect(success({ point: { lat: 1, lng: 2 } }).delivery.point).toEqual({ lat: 1, lng: 2 });
  });
});

describe("changing the settings", () => {
  const key = (k: string, over: Partial<OwnField> = {}) => own({ key: k, type: "text", ...over });
  const before = settings({}, [key("gate", { label: "Gate" }), own({ key: "size", type: "choice", choices: [{ value: "S", retired: false }, { value: "M", retired: false }] })]);
  const next = (change: (s: FieldSettings) => void): FieldSettings => {
    const copy = structuredClone(before);
    change(copy);
    return copy;
  };

  it("takes a label change, a retirement, a new field and a new choice", () => {
    expect(settingsProblem(before, before)).toBeNull();
    expect(settingsProblem(next((s) => (s.own[0].label = "Gate code")), before)).toBeNull();
    expect(settingsProblem(next((s) => (s.own[0].retired = true)), before)).toBeNull();
    expect(settingsProblem(next((s) => s.own.push(key("floor"))), before)).toBeNull();
    expect(settingsProblem(next((s) => s.own[1].choices.push({ value: "L", retired: false })), before)).toBeNull();
    expect(settingsProblem(next((s) => (s.own[1].choices[0].retired = true)), before)).toBeNull();
  });

  it("refuses a duplicate or badly written key", () => {
    expect(settingsProblem(next((s) => s.own.push(key("gate"))), before)).toMatch(/gate/);
    for (const bad of ["", "has space", "1st", "Gate", "_x", "x".repeat(41), "dot.ted", "constructor", "toString", "valueOf", "hasOwnProperty", "__proto__"]) {
      expect(settingsProblem(next((s) => s.own.push(key(bad))), before), JSON.stringify(bad)).toEqual(expect.any(String));
    }
    expect(settingsProblem(next((s) => s.own.push(key("x".repeat(40)))), before)).toBeNull();
  });

  it("refuses more than 50 fields, and more than 50 choices in one", () => {
    const many = next((s) => (s.own = Array.from({ length: 51 }, (_, i) => key(`f${i}`))));
    expect(settingsProblem(many, settings())).toMatch(/50/);
    const fifty = next((s) => (s.own = Array.from({ length: 50 }, (_, i) => key(`f${i}`))));
    expect(settingsProblem(fifty, settings({}, fifty.own))).toBeNull();
    const choices = Array.from({ length: 51 }, (_, i) => ({ value: `v${i}`, retired: false }));
    expect(settingsProblem(next((s) => (s.own[1].choices = choices)), before)).toMatch(/50/);
  });

  it("refuses to delete a field, change its type, or delete a choice", () => {
    expect(settingsProblem(next((s) => s.own.shift()), before)).toMatch(/gate|Gate/);
    expect(settingsProblem(next((s) => (s.own[0].type = "number")), before)).toMatch(/gate|Gate/);
    expect(settingsProblem(next((s) => s.own[1].choices.shift()), before)).toMatch(/S/);
  });

  it("refuses a duplicate choice and a default of minutes the delivery cannot hold", () => {
    expect(settingsProblem(next((s) => s.own[1].choices.push({ value: "S", retired: false })), before)).toEqual(expect.any(String));
    expect(settingsProblem(next((s) => (s.defaultServiceMinutes = 0)), before)).toEqual(expect.any(String));
    expect(settingsProblem(next((s) => (s.defaultServiceMinutes = 241)), before)).toEqual(expect.any(String));
  });

  it("refuses a live choice field with no live choice, and lets a retired one through", () => {
    const none = '"Size" needs at least one choice.';
    const sized = (change: (f: OwnField) => void) =>
      next((s) => {
        s.own[1].label = "Size";
        change(s.own[1]);
      });
    expect(settingsProblem(next((s) => s.own.push(own({ key: "colour", label: "Colour", type: "choice" }))), before)).toBe('"Colour" needs at least one choice.');
    expect(settingsProblem(sized((f) => f.choices.forEach((c) => (c.retired = true))), before)).toBe(none);
    expect(settingsProblem(sized((f) => ((f.retired = true), f.choices.forEach((c) => (c.retired = true)))), before)).toBeNull();
    expect(settingsProblem(sized((f) => (f.choices[0].retired = true)), before)).toBeNull();
    expect(settingsProblem(next((s) => s.own.push(own({ key: "colour", type: "choice", choices: [{ value: "Red", retired: false }] }))), before)).toBeNull();
  });

  it("refuses a field without a label and a choice that is empty, in plain words", () => {
    for (const label of ["", "   "]) expect(settingsProblem(next((s) => (s.own[0].label = label)), before)).toBe("Every field needs a label.");
    for (const value of ["", "  "]) {
      expect(settingsProblem(next((s) => s.own[1].choices.push({ value, retired: false })), before)).toBe("A choice cannot be empty.");
    }
  });

  it("refuses settings over 32 KB", () => {
    const big = next((s) => (s.own[0].label = "x".repeat(33 * 1024)));
    expect(settingsProblem(big, before)).toMatch(/32/);
  });
});

type Schema = { $schema: string; type: string; additionalProperties: boolean; required: string[]; properties: Record<string, any> };

describe("the JSON Schema", () => {
  const schema = (s: FieldSettings) => deliveryJsonSchema(s) as Schema;

  it("requires the id, revision, date and address, and nothing else by default", () => {
    const d = schema(DEFAULT_FIELD_SETTINGS);
    expect(d.$schema).toBe("https://json-schema.org/draft/2020-12/schema");
    expect(d.additionalProperties).toBe(false);
    expect(d.required).toEqual(["externalId", "revision", "date", "address"]);
    expect(d.properties.address.required).toEqual(["line"]);
    expect(d.properties.address.additionalProperties).toBe(false);
    expect(d.properties.messages.type).toBe("boolean");
  });

  it("adds the built-ins the organization requires", () => {
    const d = schema(settings({ phone: "required", "address.postalCode": "required" }));
    expect(d.required).toEqual(["externalId", "revision", "date", "address", "phone"]);
    expect(d.properties.address.required).toEqual(["line", "postalCode"]);
    expect(d.properties.phone.type).toBe("string");
    expect(schema(DEFAULT_FIELD_SETTINGS).properties.phone.type).toEqual(["string", "null"]);
  });

  it("leaves out the removed and retired", () => {
    const d = schema(
      settings({ phone: "off", "address.unit": "off" }, [
        own({ key: "gate", type: "text", retired: true }),
        own({ key: "size", type: "choice", required: true, choices: [{ value: "S", retired: false }, { value: "XL", retired: true }] }),
      ]),
    );
    expect(d.properties).not.toHaveProperty("phone");
    expect(d.properties.address.properties).not.toHaveProperty("unit");
    expect(Object.keys(d.properties.fields.properties)).toEqual(["size"]);
    expect(d.properties.fields.properties.size.enum).toEqual(["S"]);
    expect(d.properties.fields.additionalProperties).toBe(false);
    expect(d.properties.fields.required).toEqual(["size"]);
    expect(d.required).toContain("fields");
  });

  it("lets an optional choice field be null, and a required one not", () => {
    const choices = [{ value: "S", retired: false }, { value: "M", retired: false }];
    const d = schema(settings({}, [own({ key: "size", type: "choice", required: false, choices }), own({ key: "tier", type: "choice", required: true, choices })]));
    const p = d.properties.fields.properties;
    expect(p.size).toMatchObject({ type: ["string", "null"], enum: ["S", "M", null] });
    expect(p.tier).toMatchObject({ type: "string", enum: ["S", "M"] });
  });

  it("describes each kind of own field", () => {
    const d = schema(settings({}, ["text", "longText", "number", "date", "yesNo"].map((type) => own({ key: type, type: type as OwnField["type"], label: `L ${type}` }))));
    const p = d.properties.fields.properties;
    expect(p.text).toMatchObject({ title: "L text", type: ["string", "null"], maxLength: 200 });
    expect(p.longText.maxLength).toBe(2000);
    expect(p.number.type).toEqual(["number", "null"]);
    expect(p.date.format).toBe("date");
    expect(p.yesNo.type).toEqual(["boolean", "null"]);
    expect(d.required).not.toContain("fields");
  });

  it("does not accept null for notes, which the SDK refuses", () => {
    const notes = schema(DEFAULT_FIELD_SETTINGS).properties.notes;
    expect(notes.type).toBe("string");
    expect(deliverySchema.safeParse({ ...base, notes: null }).success).toBe(false);
    expect(schema(settings({ notes: "required" })).properties.notes.type).toBe("string");
  });

  it("stays well under 32 KB for the most fields allowed", () => {
    const fields = Array.from({ length: 50 }, (_, i) => own({ key: `f${i}`, type: "text", label: "x".repeat(80) }));
    expect(JSON.stringify(schema(settings({}, fields))).length).toBeLessThan(32 * 1024);
  });
});

describe("saying a refusal in plain words", () => {
  const s = settings();
  it("names a built-in field, an own field and the date by their labels", () => {
    expect(plainError("address.city: required", s)).toBe("City: required");
    expect(plainError("fields.size: must be a number", settings({}, [own({ key: "size", type: "number", label: "Box size" })]))).toBe("Box size: must be a number");
    expect(plainError("date: Invalid ISO date", s)).toBe("Date: check this value");
  });

  const zodRefusal = (over: Record<string, unknown>) => {
    const r = deliverySchema.safeParse({ ...base, ...over });
    if (r.success) throw new Error("expected a refusal");
    return issueText(r.error.issues[0]);
  };

  it("says too long for a text over its limit, without repeating it", () => {
    const refusal = zodRefusal({ name: "x".repeat(121) });
    expect(plainError(refusal, s)).toBe("Name is too long");
    expect(plainError(zodRefusal({ address: { line: "a", country: "Canada" } }), s)).toBe("Country is too long");
  });

  it("says too short for a text under its minimum", () => {
    expect(plainError(zodRefusal({ address: { line: "a", country: "C" } }), s)).toBe("Country is too short");
  });

  it('a load of -1 says "Load cannot be below 0", not "too short"', () => {
    expect(plainError(zodRefusal({ load: -1 }), s)).toBe("Load cannot be below 0");
    expect(plainError(zodRefusal({ serviceMinutes: 0 }), s)).toBe("Minutes at the door cannot be below 1");
    expect(plainError(zodRefusal({ load: -1 }), s)).not.toContain("-1");
  });

  it("a window refusal for a required window does not read \"Time window (required) from\"", () => {
    const required = settings({ window: "required" });
    for (const window of [{ from: "9", to: "10:00" }, { from: "10:00", to: "09:00" }]) {
      const sentence = plainError(zodRefusal({ window }), required);
      expect(sentence).not.toContain("(required)");
      expect(sentence).toMatch(/^Time window[: ]/);
    }
    expect(plainError("window.from: required", required)).toBe("Time window: required");
  });

  it("says whole number for minutes that are not one", () => {
    expect(plainError(zodRefusal({ serviceMinutes: 2.5 }), s)).toBe("Minutes at the door must be a whole number");
    expect(plainError(zodRefusal({ serviceMinutes: Number.NaN }), s)).toBe("Minutes at the door must be a whole number");
  });

  it("falls back to check this value for any other zod text with a field", () => {
    expect(plainError(zodRefusal({ email: "not an email" }), s)).toBe("Email: check this value");
    expect(plainError(zodRefusal({ date: "someday" }), s)).toBe("Date: check this value");
    expect(plainError(zodRefusal({ phone: 5 }), s)).toBe("Phone: check this value");
  });

  it('reads "... received undefined" as "<label>: required" and leaves other messages as they were', () => {
    expect(plainError("name: Invalid input: expected string, received undefined", s)).toBe("Name: required");
    expect(plainError("address.line: expected string, received undefined", s)).toBe("Address line: required");
    expect(plainError("name: something unexpected", s)).toBe("Name: something unexpected");
  });
  it("leaves zod text without a known field as it was", () => {
    const refusal = zodRefusal({ messages: "yes" });
    expect(plainError(refusal, s)).toBe(refusal);
  });

  it("says a window must end after it starts, and never repeats its times", () => {
    expect(plainError(zodRefusal({ window: { from: "09:30", to: "09:00" } }), s)).toBe("Time window must end after it starts");
    expect(plainError(zodRefusal({ window: { from: "9", to: "10:00" } }), s)).toBe("Time window: check this value");
  });

  it("names a field that was turned off or retired by its label, and leaves what it cannot place", () => {
    const fields = [own({ key: "gate", type: "text", label: "Gate label" }), own({ key: "gone", type: "text", label: "Gone label", retired: true })];
    expect(ignoredLabels(["phone", "fields.gate", "fields.gone", "weird"], settings({}, fields))).toEqual(["Phone", "Gate label", "Gone label", "weird"]);
  });

  it("keeps the form's limits equal to the SDK's", () => {
    expect(TEXT_LIMIT.brand).toBe(40);
    for (const [key, max] of Object.entries(TEXT_LIMIT)) {
      if (key === "email") continue;
      const at = (n: number) => (key.startsWith("address.") ? { address: { line: "a", [key.slice(8)]: "x".repeat(n) } } : { [key]: "x".repeat(n) });
      expect(deliverySchema.safeParse({ ...base, ...at(max) }).success, `${key} at ${max}`).toBe(true);
      expect(deliverySchema.safeParse({ ...base, ...at(max + 1) }).success, `${key} over ${max}`).toBe(false);
    }
  });

  it("leaves a refusal it cannot place as it was", () => {
    expect(plainError("odd", s)).toBe("odd");
    expect(plainError("fields.gone: required", s)).toBe("fields.gone: required");
    expect(plainError("constructor: required", s)).toBe("constructor: required");
  });

  it("leaves an own choice out once it is set back to none, a yes or no only when answered", () => {
    const fields = [own({ key: "gate", type: "choice" }), own({ key: "fragile", type: "yesNo" }), own({ key: "sealed", type: "yesNo", required: true }), own({ key: "boxes", type: "number" })];
    const typed = (v: Record<string, string>) => (name: string) => v[name] ?? "";
    expect(ownFieldValues(fields, typed({ "fields.boxes": "3" }), {}, { gate: "Front door" })).toEqual({ gate: "Front door", boxes: 3 });
    expect(ownFieldValues(fields, typed({}), {}, { gate: "" })).toEqual({});
    expect(ownFieldValues(fields, typed({}), { fragile: true }, {})).toEqual({ fragile: true });
    expect(ownFieldValues(fields, typed({}), { fragile: false, sealed: false }, {})).toEqual({ fragile: false, sealed: false });
  });

  it("{ fragile: false } alone is stored and read back", () => {
    const fields = [own({ key: "fragile", type: "yesNo" })];
    const typed = () => "";
    expect(ownFieldValues(fields, typed, { fragile: false }, {})).toEqual({ fragile: false });
    expect(success({ fields: ownFieldValues(fields, typed, { fragile: false }, {}) }, settings({}, fields)).delivery.fields).toEqual({ fragile: false });
  });

  it("own-field values are read with Object.hasOwn", () => {
    const fields = [own({ key: "constructor", type: "yesNo" }), own({ key: "toString", type: "choice" }), own({ key: "valueOf", type: "text" })];
    const typed = () => "";
    // Nothing answered: an inherited property of the plain objects is not an answer.
    expect(ownFieldValues(fields, typed, {}, {})).toEqual({});
    expect(ownFieldValues(fields, typed, { constructor: true }, { toString: "x" })).toEqual({ constructor: true, toString: "x" });
  });

  it("builds a window from two times, none, or refuses half of one", () => {
    expect(windowValue("", "")).toBeNull();
    expect(windowValue("09:00", "12:00")).toEqual({ from: "09:00", to: "12:00" });
    expect(windowValue("09:00", "")).toBe("half");
    expect(windowValue("", "12:00")).toBe("half");
  });

  it("offers every built-in field, brand, window and load among them", () => {
    expect(BY_HAND).toEqual(BUILT_IN);
    for (const key of ["brand", "window", "load"] as const) expect(BY_HAND).toContain(key);
  });
});
