import { describe, expect, it } from "vitest";
import { pinAfterBoxEdit, pinToast, readTypedPin, startPointKey, pointToSend, type StartPoint, type StartPointEdit } from "../src/shared/start-point";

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

describe("the pin typed by hand", () => {
  it("a typed pin loses to a newer address edit", () => {
    const typed = { lat: "43.2", lng: "-79.8" };
    for (const key of ["line", "unit", "city", "region", "postalCode", "country"] as const) expect(pinAfterBoxEdit(typed, key)).toEqual({ lat: "", lng: "" });
  });

  it("the name is not part of where the pin is, so editing it keeps a typed pin", () => {
    const typed = { lat: "43.2", lng: "-79.8" };
    expect(pinAfterBoxEdit(typed, "name")).toEqual(typed);
  });

  it("latitude outside -90..90 or longitude outside -180..180 is refused in the form with a plain sentence", () => {
    for (const [lat, lng] of [["90.5", "0"], ["-91", "0"], ["0", "180.1"], ["0", "-181"]]) {
      expect(readTypedPin(lat, lng)).toEqual({ error: "The latitude must be between -90 and 90, and the longitude between -180 and 180." });
    }
    expect(readTypedPin("90", "-180")).toEqual({ point: { lat: 90, lng: -180 } });
    expect(readTypedPin("-90", "180")).toEqual({ point: { lat: -90, lng: 180 } });
  });

  it("reads nothing when both boxes are empty and asks for numbers when one is not", () => {
    expect(readTypedPin("", "  ")).toEqual({ point: null });
    expect(readTypedPin("43", "")).toEqual({ error: "Enter the latitude and the longitude as numbers." });
    expect(readTypedPin("north", "5")).toEqual({ error: "Enter the latitude and the longitude as numbers." });
  });
});

describe("what a save shows", () => {
  it('a "missing" answer does not also say "Start point saved"', () => {
    expect(pinToast("missing")).not.toContain("Start point saved");
    expect(pinToast("missing")).toMatch(/pin/i);
  });

  it("the other answers keep the shipped sentences", () => {
    expect(pinToast("doubtful")).toBe("Start point saved. Check the pin: the match was not exact.");
    for (const pin of ["found", "given", "cleared"] as const) expect(pinToast(pin)).toBe("Start point saved");
  });

  it("the form is keyed on the saved value so a save shows what was saved", () => {
    expect(startPointKey({ ...loaded })).toBe(startPointKey(loaded));
    expect(startPointKey({ ...loaded, point: { lat: 1, lng: 2 } })).not.toBe(startPointKey(loaded));
    expect(startPointKey({ ...loaded, name: "Depot" })).not.toBe(startPointKey(loaded));
    expect(startPointKey(null)).not.toBe(startPointKey(loaded));
  });
});
