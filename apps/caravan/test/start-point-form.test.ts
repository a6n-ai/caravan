import { describe, expect, it } from "vitest";
import { pointToSend, type StartPoint, type StartPointEdit } from "../src/shared/start-point";

const pin = { lat: 43.25, lng: -79.87 };
const loaded: StartPoint = {
  name: "Kitchen",
  address: { line: "77 Quarry Lane", unit: null, city: "Hamilton", region: null, postalCode: null, country: "CA" },
  point: pin,
};
const same: StartPointEdit = {
  name: "Kitchen",
  address: { line: "77 Quarry Lane", unit: "", city: "Hamilton", region: "", postalCode: "", country: "CA" },
  typedPoint: null,
};
const changed = (address: Partial<StartPointEdit["address"]>, rest: Partial<StartPointEdit> = {}): StartPointEdit => ({
  ...same,
  ...rest,
  address: { ...same.address, ...address },
});

describe("pointToSend", () => {
  it("keeps the loaded pin when nothing changed and none was typed", () => {
    expect(pointToSend(loaded, same)).toEqual(pin);
  });

  it("treats an empty box and a missing value as the same, and ignores surrounding spaces", () => {
    expect(pointToSend(loaded, changed({ line: "  77 Quarry Lane ", city: "Hamilton  ", unit: "  " }, { name: " Kitchen " }))).toEqual(pin);
  });

  it.each([
    ["line", { line: "78 Quarry Lane" }],
    ["unit", { unit: "2" }],
    ["city", { city: "Toronto" }],
    ["region", { region: "ON" }],
    ["postal code", { postalCode: "L8L 1A1" }],
    ["country", { country: "US" }],
  ])("drops the pin when the %s changed", (_, address) => {
    expect(pointToSend(loaded, changed(address))).toBeNull();
  });

  it("drops the pin when the name changed", () => {
    expect(pointToSend(loaded, changed({}, { name: "Depot" }))).toBeNull();
  });

  it("sends what was typed, whether or not the address changed", () => {
    const typed = { lat: 1, lng: 2 };
    expect(pointToSend(loaded, changed({}, { typedPoint: typed }))).toEqual(typed);
    expect(pointToSend(loaded, changed({ line: "1 New Road" }, { typedPoint: typed }))).toEqual(typed);
    expect(pointToSend(null, changed({}, { typedPoint: typed }))).toEqual(typed);
  });

  it("sends none when nothing was loaded and nothing was typed", () => {
    expect(pointToSend(null, same)).toBeNull();
  });

  it("sends none when the loaded start point had no pin", () => {
    expect(pointToSend({ ...loaded, point: null }, same)).toBeNull();
  });
});
