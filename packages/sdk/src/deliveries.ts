import { z } from "zod";

export const MAX_BATCH = 500;

const text = (max: number) => z.string().trim().max(max);
const needed = (max: number) => text(max).min(1);
const optional = (max: number) => text(max).nullable().default(null);
const time = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, "Times look like 09:30");
const revision = z.number().int().min(0);
const externalId = needed(64);

export const pointSchema = z.object({ lat: z.number().min(-90).max(90), lng: z.number().min(-180).max(180) });

export const addressSchema = z.strictObject({
  line: needed(200),
  unit: optional(40),
  city: optional(80),
  region: optional(80),
  postalCode: optional(20),
  country: z.string().trim().min(2).max(3).nullable().default(null),
});

export const deliveryDateSchema = z.iso.date();

export const deliverySchema = z.strictObject({
  externalId,
  date: deliveryDateSchema,
  /** The app's change number. A change with a lower one than Caravan holds is ignored. */
  revision,
  brand: optional(40),
  name: optional(120),
  phone: optional(40),
  email: z.email().nullable().default(null),
  address: addressSchema,
  point: pointSchema.nullable().default(null),
  notes: text(2000).default(""),
  serviceMinutes: z.number().int().min(1).max(240).nullable().default(null),
  load: z.number().min(0).nullable().default(null),
  window: z
    .object({ from: time, to: time })
    .refine((w) => w.to > w.from, { message: "The window must end after it starts", path: ["to"] })
    .nullable()
    .default(null),
  messages: z.boolean().default(true),
  // Last, so a stored delivery that gains them keeps the key order of one just parsed.
  orderRef: optional(64),
  fields: z.record(z.string(), z.union([z.string(), z.number(), z.boolean(), z.null()])).default({}),
});

export const deliveryRemovalSchema = z.object({ externalId, revision });

/** What the schema makes of a send: the name and minutes may still be missing. */
export type SentDelivery = z.output<typeof deliverySchema>;
/** As stored, once the organization's fallbacks have filled the name and the minutes. */
export type Delivery = SentDelivery & { name: string; serviceMinutes: number };
/** What an app sends: everything with a default may be left out. */
export type DeliveryInput = z.input<typeof deliverySchema>;
export type DeliveryRemoval = z.output<typeof deliveryRemovalSchema>;
export type Point = z.output<typeof pointSchema>;

export type DeliveryLocation = {
  status: "pending" | "found" | "doubtful" | "not_found";
  point: Point | null;
  source: "app" | "lookup" | "staff" | null;
};
export type DeliveryView = Delivery & { location: DeliveryLocation };
export type DeliveryResult = {
  externalId: string;
  result: "saved" | "removed" | "unchanged" | "stale" | "invalid";
  error?: string;
  /** Fields the organization no longer takes that were still sent. They were not stored. */
  ignored?: string[];
};
export type Result<T> = { ok: true; data: T } | { ok: false; status: number; error: string };
