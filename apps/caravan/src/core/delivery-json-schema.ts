import { BUILT_IN, LONG_TEXT_MAX, TEXT_MAX, type BuiltIn, type FieldSettings, type OwnField } from "../shared/delivery-fields";

type Json = Record<string, unknown>;

const TIME = "^([01]\\d|2[0-3]):[0-5]\\d$";
const str = (maxLength: number, extra: Json = {}): Json => ({ type: "string", maxLength, ...extra });

// The same limits as the SDK's own schema, so what this accepts is what Caravan accepts.
const BUILT_IN_SHAPE: Record<BuiltIn, Json> = {
  name: str(120),
  serviceMinutes: { type: "integer", minimum: 1, maximum: 240 },
  orderRef: str(64),
  phone: str(40),
  email: { type: "string", format: "email" },
  "address.unit": str(40),
  "address.city": str(80),
  "address.region": str(80),
  "address.postalCode": str(20),
  "address.country": str(3, { minLength: 2 }),
  brand: str(40),
  window: {
    type: "object",
    additionalProperties: false,
    required: ["from", "to"],
    properties: { from: { type: "string", pattern: TIME }, to: { type: "string", pattern: TIME } },
  },
  load: { type: "number", minimum: 0 },
  notes: str(2000),
};

// A field that is not required may be sent as null, which counts as not sent.
const shape = (base: Json, required: boolean, nullable = true): Json => {
  if (required || !nullable) return base;
  const type = [base.type, "null"];
  return Array.isArray(base.enum) ? { ...base, type, enum: [...base.enum, null] } : { ...base, type };
};

function ownShape(f: OwnField): Json {
  const base: Json =
    f.type === "text"
      ? str(TEXT_MAX)
      : f.type === "longText"
        ? str(LONG_TEXT_MAX)
        : f.type === "number"
          ? { type: "number" }
          : f.type === "date"
            ? { type: "string", format: "date" }
            : f.type === "yesNo"
              ? { type: "boolean" }
              : { type: "string", enum: f.choices.filter((c) => !c.retired).map((c) => c.value) };
  return { title: f.label, ...shape(base, f.required) };
}

/** The saved description of a delivery for one organization, drawn from its field settings (JSON Schema draft 2020-12). */
export function deliveryJsonSchema(settings: FieldSettings): object {
  const top: Json = {};
  const address: Json = { line: str(200, { minLength: 1 }) };
  const required = ["externalId", "revision", "date", "address"];
  const addressRequired = ["line"];
  for (const key of BUILT_IN) {
    const presence = settings.builtIn[key];
    if (presence === "off") continue;
    const inAddress = key.startsWith("address.");
    const name = inAddress ? key.slice("address.".length) : key;
    // The SDK defaults notes to "" and refuses null.
    (inAddress ? address : top)[name] = shape(BUILT_IN_SHAPE[key], presence === "required", key !== "notes");
    if (presence === "required") (inAddress ? addressRequired : required).push(name);
  }

  const own = settings.own.filter((f) => !f.retired);
  const requiredOwn = own.filter((f) => f.required).map((f) => f.key);
  if (requiredOwn.length) required.push("fields");

  return {
    $schema: "https://json-schema.org/draft/2020-12/schema",
    type: "object",
    additionalProperties: false,
    required,
    properties: {
      externalId: str(64, { minLength: 1 }),
      revision: { type: "integer", minimum: 0 },
      date: { type: "string", format: "date" },
      address: { type: "object", additionalProperties: false, required: addressRequired, properties: address },
      point: {
        type: ["object", "null"],
        additionalProperties: false,
        required: ["lat", "lng"],
        properties: { lat: { type: "number", minimum: -90, maximum: 90 }, lng: { type: "number", minimum: -180, maximum: 180 } },
      },
      messages: { type: "boolean" },
      ...top,
      fields: {
        type: "object",
        additionalProperties: false,
        required: requiredOwn,
        properties: Object.fromEntries(own.map((f) => [f.key, ownShape(f)])),
      },
    },
  };
}
