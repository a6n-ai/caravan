import { describe, expect, it } from "vitest";
import type { RosterRow } from "../src/shared/console";
import { driverStatus, linkChoices } from "../src/shared/driver-rows";

const profile = (active: boolean) => ({ code: null, shiftStart: "09:00", shiftEnd: "17:00", maxStops: 40, active });
const row = (over: Partial<RosterRow>): RosterRow => ({ userId: "u1", name: "Ada", email: "ada@x.example", profile: null, pending: false, note: null, ...over });

describe("driver status text", () => {
  it("reads each kind of row", () => {
    expect(driverStatus(null)).toBe("Waiting to join");
    expect(driverStatus(row({}))).toBe("Not set up");
    expect(driverStatus(row({ profile: profile(true) }))).toBe("Active");
    expect(driverStatus(row({ profile: profile(false) }))).toBe("Paused");
    expect(driverStatus(row({ pending: true, profile: profile(true) }))).toBe("No login yet");
    expect(driverStatus(row({ pending: true, profile: profile(false) }))).toBe("Paused");
  });
});

describe("who a no-login driver can be linked to", () => {
  it("lists signed-in drivers with no profile, by name or else email", () => {
    const drivers = [
      row({ userId: "a", name: "Ada" }),
      row({ userId: "b", name: "", email: "bo@x.example" }),
      row({ userId: "c", profile: profile(true) }),
      row({ userId: "pen_d", pending: true, profile: profile(true), email: "" }),
    ];
    expect(linkChoices(drivers)).toEqual([
      { userId: "a", label: "Ada" },
      { userId: "b", label: "bo@x.example" },
    ]);
    expect(linkChoices([drivers[2], drivers[3]])).toEqual([]);
  });
});
