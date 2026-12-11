import { describe, expect, it } from "vitest";
import type { DeliveryRow } from "../src/shared/console";
import { boundsOf, pinLabel, pinsOf, type Pin } from "../src/shared/pins";

const row = (externalId: string, over: Partial<DeliveryRow> = {}): DeliveryRow => ({
  externalId,
  name: externalId,
  address: "1 Main St",
  pin: "found",
  pinSource: "lookup",
  from: "app",
  driver: null,
  point: { lat: 43.65, lng: -79.38 },
  ...over,
});
const pin = (externalId: string, lat: number, lng: number): Pin => ({ externalId, lat, lng, state: "found" });

describe("pinsOf", () => {
  it("turns found, doubtful and staff-placed points into pins with their state, in row order", () => {
    const { pins, withoutPin } = pinsOf([
      row("a", { point: { lat: 1, lng: 2 } }),
      row("b", { pin: "doubtful", pinSource: "lookup", point: { lat: 3, lng: 4 } }),
      row("c", { pinSource: "staff", point: { lat: 5, lng: 6 } }),
      row("d", { pinSource: "app", point: { lat: 7, lng: 8 } }),
    ]);
    expect(pins).toEqual([
      { externalId: "a", lat: 1, lng: 2, state: "found" },
      { externalId: "b", lat: 3, lng: 4, state: "doubtful" },
      { externalId: "c", lat: 5, lng: 6, state: "staff" },
      { externalId: "d", lat: 7, lng: 8, state: "found" },
    ]);
    expect(withoutPin).toBe(0);
  });

  it("counts rows without a point in withoutPin, even one whose pin says found", () => {
    const { pins, withoutPin } = pinsOf([
      row("nf", { pin: "not_found", pinSource: null, point: null }),
      row("pe", { pin: "pending", pinSource: null, point: null }),
      row("odd", { pin: "found", point: null }),
      row("ok"),
    ]);
    expect(pins.map((p) => p.externalId)).toEqual(["ok"]);
    expect(withoutPin).toBe(3);
  });

  it("keeps two deliveries on one point as two pins", () => {
    const { pins } = pinsOf([row("a"), row("b")]);
    expect(pins.map((p) => p.externalId)).toEqual(["a", "b"]);
  });
});

describe("boundsOf", () => {
  it("is null for no pins", () => expect(boundsOf([])).toBeNull());

  it("gives a box with positive size around a single pin", () => {
    const [[w, s], [e, n]] = boundsOf([pin("a", 43.65, -79.38)])!;
    expect(w).toBeLessThan(-79.38);
    expect(e).toBeGreaterThan(-79.38);
    expect(s).toBeLessThan(43.65);
    expect(n).toBeGreaterThan(43.65);
  });

  it("is the south-west and north-east corner of several pins, as lng/lat", () => {
    expect(boundsOf([pin("a", 43, -80), pin("b", 44, -79), pin("c", 43.5, -81)])).toEqual([
      [-81, 43],
      [-79, 44],
    ]);
  });
});

describe("pin labels", () => {
  it("say the state in words and never carry a name", () => {
    expect(pinLabel("found")).toBe("Pin on the map, found");
    expect(pinLabel("doubtful")).toBe("Pin on the map, doubtful");
    expect(pinLabel("staff")).toBe("Pin on the map, placed by staff");
  });
});
