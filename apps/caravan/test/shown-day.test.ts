import { describe, expect, it } from "vitest";
import { isDate, shownDay } from "../src/shared/shown-day";

describe("shownDay", () => {
  it("takes a valid day from the search", () => {
    expect(shownDay("2026-12-01", "2026-12-09")).toBe("2026-12-01");
  });
  it.each([undefined, "", "2026-13-01", "2026-02-30", "tomorrow", 5, null])("falls back to the loaded day for %j", (bad) => {
    expect(shownDay(bad, "2026-12-09")).toBe("2026-12-09");
  });
});

describe("isDate", () => {
  it("round-trips the calendar", () => {
    expect(isDate("2026-12-09")).toBe(true);
    expect(isDate("2026-02-30")).toBe(false);
  });
});
