import { describe, expect, it } from "vitest";
import { loaderDepsOf, mapLine, parseSearch, pinFilterOptions, pinText } from "../src/shared/delivery-view";
import type { DeliveryRow } from "../src/shared/console";

describe("parseSearch", () => {
  it("keeps only the map view", () => {
    expect(parseSearch({ view: "map" })).toEqual({ view: "map" });
    for (const view of ["list", "", "MAP", 1, null, true]) expect(parseSearch({ view })).toEqual({});
  });
  it("still keeps a real date and the not-found filter next to it", () => {
    expect(parseSearch({ date: "2026-12-09", pin: "not_found", view: "map" })).toEqual({ date: "2026-12-09", pin: "not_found", view: "map" });
    expect(parseSearch({ date: "2026-02-30", pin: "other", view: "map" })).toEqual({ view: "map" });
  });
});

describe("the pin filter", () => {
  it("keeps the two pins the list can filter by, and drops anything else", () => {
    for (const pin of ["pending", "not_found"]) expect(parseSearch({ pin })).toEqual({ pin });
    for (const pin of ["found", "doubtful", "", 1, null]) expect(parseSearch({ pin })).toEqual({});
  });
  it("offers them under the words the Pin column uses", () => {
    expect(pinFilterOptions).toEqual([{ value: "pending", label: "Looking up" }, { value: "not_found", label: "Not found" }]);
  });
});

describe("loaderDepsOf", () => {
  it("sees the day alone, so a view or filter change never reloads the rows", () => {
    expect(loaderDepsOf({ date: "2026-12-09", view: "map", pin: "not_found" })).toEqual({ date: "2026-12-09" });
    expect(loaderDepsOf({ view: "map" })).toEqual({ date: undefined });
    expect(loaderDepsOf({ date: "2026-12-09", view: "map" })).toEqual(loaderDepsOf({ date: "2026-12-09" }));
  });
});

describe("mapLine", () => {
  it("is nothing when every delivery has a pin", () => {
    expect(mapLine(0, 0)).toBeNull();
  });
  it("says how many have no pin, singular and plural", () => {
    expect(mapLine(1, 0)).toBe("1 delivery has no pin yet. Show it in the list.");
    expect(mapLine(3, 0)).toBe("3 deliveries have no pin yet. Show them in the list.");
  });
  it("says the one, not the ones, when exactly one is not found", () => {
    expect(mapLine(3, 1)).toBe("3 deliveries have no pin yet, 1 of them not found. Show the one not found in the list.");
  });
  it("never counts more not found than deliveries without a pin", () => {
    expect(mapLine(1, 4)).toBe("1 delivery has no pin yet and its address was not found. Show it in the list.");
  });
  it("names the ones not found", () => {
    expect(mapLine(1, 1)).toBe("1 delivery has no pin yet and its address was not found. Show it in the list.");
    expect(mapLine(3, 2)).toBe("3 deliveries have no pin yet, 2 of them not found. Show the ones not found in the list.");
  });
});

describe("pinText", () => {
  const row = (over: Partial<DeliveryRow>): DeliveryRow => ({ externalId: "a", name: "A", address: "1 Main St", pin: "found", pinSource: "lookup", from: "app", point: null, driver: null, ...over });
  it("reads as the table's pin column always has", () => {
    expect(pinText(row({}))).toBe("Found");
    expect(pinText(row({ pinSource: "staff" }))).toBe("Placed by staff");
    expect(pinText(row({ pin: "not_found" }))).toBe("Not found");
    expect(pinText(row({ pin: "doubtful" }))).toBe("Check");
    expect(pinText(row({ pin: "pending" }))).toBe("Looking up");
  });
});
