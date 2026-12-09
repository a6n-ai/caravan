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

describe("formatIn", () => {
  it("formatIn reuses one formatter per zone and options", () => {
    const Real = Intl.DateTimeFormat;
    let made = 0;
    // Counted from outside, so the cache needs no test-only export.
    Intl.DateTimeFormat = new Proxy(Real, {
      construct(target, args, newTarget) {
        made++;
        return Reflect.construct(target, args, newTarget);
      },
    });
    try {
      const at = "2036-06-30T12:00:00Z";
      const first = formatIn("Pacific/Auckland", at);
      const day = todayIn("Pacific/Auckland", Date.parse(at));
      expect(first).toMatch(/^2036-07-01 00:00 /);
      const built = made;
      expect(built).toBeGreaterThan(0);
      for (let i = 0; i < 1000; i++) {
        expect(formatIn("Pacific/Auckland", at)).toBe(first);
        expect(todayIn("Pacific/Auckland", Date.parse(at))).toBe(day);
      }
      expect(made).toBe(built);
      formatIn("Asia/Tokyo", at);
      expect(made).toBeGreaterThan(built);
    } finally {
      Intl.DateTimeFormat = Real;
    }
  });
});
