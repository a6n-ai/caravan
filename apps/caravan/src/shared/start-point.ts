import { addressSchema, pointSchema } from "@caravan/sdk";
import { z } from "zod";

/** The organization's own depot, where routes begin: not a customer, so it is kept with its name and address. */
export const startPointSchema = z.strictObject({
  name: z.string().trim().min(1).max(60),
  address: addressSchema,
  point: pointSchema.nullable(),
});

export type StartPoint = z.output<typeof startPointSchema>;

type Point = NonNullable<StartPoint["point"]>;

/** What the form holds: every box as typed text, and a pin only when the person typed one. */
export type StartPointEdit = {
  name: string;
  address: Record<"line" | "unit" | "city" | "region" | "postalCode" | "country", string>;
  typedPoint: Point | null;
};

const same = (a: string | null, b: string | null) => (a ?? "").trim() === (b ?? "").trim();

/**
 * The pin to send. The store keeps a pin that is sent, so one that belonged to an earlier address must not
 * travel with a changed one: it is kept only while the name and address read the same as when they were loaded.
 */
export function pointToSend(loaded: StartPoint | null, edit: StartPointEdit): Point | null {
  if (edit.typedPoint) return edit.typedPoint;
  if (!loaded) return null;
  const unchanged = same(loaded.name, edit.name) && (Object.keys(edit.address) as (keyof StartPointEdit["address"])[]).every((k) => same(loaded.address[k], edit.address[k]));
  return unchanged ? loaded.point : null;
}
