import { deliverySchema } from "@caravan/sdk";
import { describe, expect, it } from "vitest";

const min = { externalId: "d1", date: "2026-12-09", revision: 1, address: { line: "1 Main St" } };

describe("delivery contract", () => {
  it("needs only the id, revision, date and address line", () => {
    expect(deliverySchema.parse(min)).toMatchObject({
      name: null,
      serviceMinutes: null,
      point: null,
      notes: "",
      orderRef: null,
      fields: {},
      messages: true,
      address: { postalCode: null, country: null },
    });
    expect(deliverySchema.parse({ ...min, name: "A", serviceMinutes: 3 })).toMatchObject({ name: "A", serviceMinutes: 3 });
  });

  it("refuses a key it never defined, at the top and in the address", () => {
    expect(deliverySchema.safeParse({ ...min, colour: "red" }).success).toBe(false);
    expect(deliverySchema.safeParse({ ...min, address: { line: "1 Main St", planet: "Mars" } }).success).toBe(false);
  });

  it("refuses the old extras instead of dropping them", () => {
    expect(deliverySchema.safeParse({ ...min, extras: [{ label: "Gate", value: "12" }] }).success).toBe(false);
  });

  it("refuses a date, a map point or a time window that cannot exist", () => {
    expect(deliverySchema.safeParse({ ...min, date: "2026-02-30" }).success).toBe(false);
    expect(deliverySchema.safeParse({ ...min, point: { lat: 91, lng: 0 } }).success).toBe(false);
    expect(deliverySchema.safeParse({ ...min, window: { from: "12:00", to: "11:00" } }).success).toBe(false);
  });
});
