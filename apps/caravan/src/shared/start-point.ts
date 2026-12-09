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

/** What the save answered about the pin (`org-settings.ts` decides it). */
export type PinAnswer = "found" | "doubtful" | "given" | "missing" | "cleared";

/** The sentence after a save. A start point that was saved says so; one saved without a pin says that instead, since the form then asks for the pin. */
export function pinToast(pin: PinAnswer): string {
  if (pin === "missing") return "Saved, but no pin was found for that address.";
  return pin === "doubtful" ? "Start point saved. Check the pin: the match was not exact." : "Start point saved";
}

export type TypedPin = { lat: string; lng: string };

/** A pin typed before an address edit belonged to the old address, so the newer edit wins. The name says nothing about where the pin is. */
export function pinAfterBoxEdit(typed: TypedPin, box: keyof StartPointEdit["address"] | "name"): TypedPin {
  return box === "name" ? typed : { lat: "", lng: "" };
}

/** The typed pin as a point (none when both boxes are empty), or the sentence that says what to fix. */
export function readTypedPin(lat: string, lng: string): { point: Point | null } | { error: string } {
  if (!lat.trim() && !lng.trim()) return { point: null };
  const point = { lat: lat.trim() === "" ? NaN : Number(lat), lng: lng.trim() === "" ? NaN : Number(lng) };
  if (!Number.isFinite(point.lat) || !Number.isFinite(point.lng)) return { error: "Enter the latitude and the longitude as numbers." };
  if (Math.abs(point.lat) > 90 || Math.abs(point.lng) > 180) return { error: "The latitude must be between -90 and 90, and the longitude between -180 and 180." };
  return { point };
}

/** Changes whenever the saved start point does, so the form is rebuilt from what was saved. */
export const startPointKey = (value: StartPoint | null): string => (value ? JSON.stringify(value) : "none");
