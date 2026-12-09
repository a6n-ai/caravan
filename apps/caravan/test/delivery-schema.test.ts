import { deliverySchema } from "@caravan/sdk";
import { describe, expect, it } from "vitest";

const min = { externalId: "d1", date: "2026-12-09", revision: 1, name: "A", address: { line: "1 Main St" }, serviceMinutes: 3 };

describe("delivery contract", () => {
  it("fills what an app may leave out", () => {
    expect(deliverySchema.parse(min)).toMatchObject({ point: null, notes: "", orderRef: null, fields: {}, messages: true, address: { postalCode: null, country: null } });
  });

  it("drops the old extras instead of keeping them", () => {
    expect(deliverySchema.parse({ ...min, extras: [{ label: "Gate", value: "12" }] })).not.toHaveProperty("extras");
  });

  it("refuses a date, a map point or a time window that cannot exist", () => {
    expect(deliverySchema.safeParse({ ...min, date: "2026-02-30" }).success).toBe(false);
    expect(deliverySchema.safeParse({ ...min, point: { lat: 91, lng: 0 } }).success).toBe(false);
    expect(deliverySchema.safeParse({ ...min, window: { from: "12:00", to: "11:00" } }).success).toBe(false);
  });
});
