import { describe, expect, it } from "vitest";
import { formatUtc, todayUtc } from "../src/shared/console";

describe("UTC times", () => {
  it("shows a moment with its zone", () => {
    expect(formatUtc("2026-12-09T14:05:59.999Z")).toBe("2026-12-09 14:05 UTC");
    expect(formatUtc(Date.UTC(2026, 0, 2, 3, 4))).toBe("2026-01-02 03:04 UTC");
  });

  it("reads an offset time as UTC", () => {
    expect(formatUtc("2026-12-09T23:30:00-05:00")).toBe("2026-12-10 04:30 UTC");
  });

  it("gives today as a UTC date", () => {
    expect(todayUtc()).toBe(new Date().toISOString().slice(0, 10));
  });
});
