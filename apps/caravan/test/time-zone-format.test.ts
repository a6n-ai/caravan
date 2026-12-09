import { afterEach, describe, expect, it, vi } from "vitest";
import { formatIn, todayIn } from "../src/shared/time-zone";

afterEach(() => vi.useRealTimers());

describe("times with no zone set", () => {
  it("shows a moment with its zone", () => {
    expect(formatIn(null, "2026-12-09T14:05:59.999Z")).toBe("2026-12-09 14:05 UTC");
    expect(formatIn(null, Date.UTC(2026, 0, 2, 3, 4))).toBe("2026-01-02 03:04 UTC");
  });

  it("reads an offset time as UTC", () => {
    expect(formatIn(null, "2026-12-09T23:30:00-05:00")).toBe("2026-12-10 04:30 UTC");
  });

  it("shows nothing for a time that cannot be read", () => {
    expect(formatIn(null, "not a date")).toBe("");
    expect(formatIn(null, Number.NaN)).toBe("");
  });

  it("gives today as a UTC date", () => {
    vi.useFakeTimers({ now: new Date("2026-12-09T23:59:59Z") });
    expect(todayIn(null)).toBe("2026-12-09");
  });
});
