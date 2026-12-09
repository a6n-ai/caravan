import { describe, expect, it } from "vitest";
import { dayIn, formatIn, nextLocalHour, shiftDate, todayIn, validZone, zoneChoices, zoneLabel, zoneNames } from "../src/shared/time-zone";

const HOUR = 3_600_000;
const iso = (s: string) => Date.parse(s);

describe("todayIn", () => {
  it("gives the calendar date in the zone", () => {
    const at = iso("2026-12-10T03:30:00Z");
    expect(todayIn("America/Toronto", at)).toBe("2026-12-09");
    expect(todayIn("Europe/Paris", at)).toBe("2026-12-10");
    expect(todayIn(null, at)).toBe("2026-12-10");
    const late = iso("2026-12-09T20:00:00Z");
    expect(todayIn("Asia/Kolkata", late)).toBe("2026-12-10");
    expect(todayIn("Asia/Dubai", late)).toBe("2026-12-10");
  });
});

describe("formatIn", () => {
  it("shows UTC with no zone", () => {
    expect(formatIn(null, "2026-12-09T14:05:59.999Z")).toBe("2026-12-09 14:05 UTC");
  });
  it("shows local time with the zone's short name", () => {
    expect(formatIn("America/Toronto", "2026-12-09T14:05:00Z")).toMatch(/^2026-12-09 09:05 \S+/);
  });
  it("is empty for an unreadable moment", () => {
    expect(formatIn(null, "not a date")).toBe("");
  });
});

describe("validZone", () => {
  it.each(["America/Toronto", "Asia/Kolkata", "Europe/Paris", "Asia/Dubai"])("accepts %s", (z) => expect(validZone(z)).toBe(true));
  it.each(["", "EST", "utc", "UTC", "Mars/Base", "asia/kolkata", "ASIA/KOLKATA", "a".repeat(500), 5, null])("refuses %j", (z) => expect(validZone(z)).toBe(false));
});

describe("zoneNames", () => {
  it("lists valid zones", () => {
    const names = zoneNames();
    expect(names).toContain("America/Toronto");
    expect(names.every(validZone)).toBe(true);
    expect(names).toEqual([...names].sort());
  });
});

describe("zoneLabel", () => {
  it.each([
    ["Asia/Calcutta", "Asia/Kolkata (Calcutta, India)"],
    ["Asia/Kolkata", "Asia/Kolkata (Calcutta, India)"],
    ["Europe/Kiev", "Europe/Kyiv (Kiev)"],
    ["Europe/Kyiv", "Europe/Kyiv (Kiev)"],
    ["Asia/Saigon", "Asia/Ho Chi Minh (Saigon)"],
    ["Asia/Ho_Chi_Minh", "Asia/Ho Chi Minh (Saigon)"],
    ["Asia/Rangoon", "Asia/Yangon (Rangoon)"],
    ["Asia/Yangon", "Asia/Yangon (Rangoon)"],
    ["Asia/Katmandu", "Asia/Kathmandu (Katmandu)"],
    ["Asia/Kathmandu", "Asia/Kathmandu (Katmandu)"],
  ])("names both spellings of %s alike", (zone, label) => expect(zoneLabel(zone)).toBe(label));
  it("leaves a plain name alone", () => expect(zoneLabel("Europe/Paris")).toBe("Europe/Paris"));
  it("shows underscores as spaces", () => expect(zoneLabel("America/Los_Angeles")).toBe("America/Los Angeles"));
});

describe("zoneChoices", () => {
  it("adds a stored zone the list lacks, in order", () => expect(zoneChoices(["Asia/Dubai", "Europe/Paris"], "America/Toronto")).toEqual(["America/Toronto", "Asia/Dubai", "Europe/Paris"]));
  it("lists a place once, as the stored name", () => {
    expect(zoneChoices(["Asia/Calcutta", "Asia/Dubai"], "Asia/Kolkata")).toEqual(["Asia/Dubai", "Asia/Kolkata"]);
    expect(zoneChoices(["Asia/Kolkata", "Asia/Dubai"], "Asia/Calcutta")).toEqual(["Asia/Calcutta", "Asia/Dubai"]);
  });
  it("keeps the runtime's name when nothing is stored", () => expect(zoneChoices(["Asia/Calcutta", "Asia/Dubai"], null)).toEqual(["Asia/Calcutta", "Asia/Dubai"]));
  it("gives only the stored zone for an empty list", () => expect(zoneChoices([], "Asia/Kolkata")).toEqual(["Asia/Kolkata"]));
  it("gives nothing for an empty list and no stored zone", () => expect(zoneChoices([], null)).toEqual([]));
  it("has no duplicates", () => {
    const out = zoneChoices(["Asia/Calcutta", "Asia/Kolkata", "Asia/Dubai", "Asia/Dubai"], "Asia/Dubai");
    expect(new Set(out).size).toBe(out.length);
    expect(out.filter((z) => zoneLabel(z) === zoneLabel("Asia/Kolkata"))).toHaveLength(1);
  });
});

describe("nextLocalHour", () => {
  it("matches the UTC rule for null", () => {
    expect(nextLocalHour(null, iso("2026-12-09T02:59:59Z"), 3)).toBe(iso("2026-12-09T03:00:00Z"));
    expect(nextLocalHour(null, iso("2026-12-09T03:00:00Z"), 3)).toBe(iso("2026-12-10T03:00:00Z"));
    expect(nextLocalHour(null, iso("2026-12-09T03:00:01Z"), 3)).toBe(iso("2026-12-10T03:00:00Z"));
  });

  it("follows Toronto's offset in winter and summer", () => {
    expect(nextLocalHour("America/Toronto", iso("2026-12-09T00:00:00Z"), 3)).toBe(iso("2026-12-09T08:00:00Z"));
    expect(nextLocalHour("America/Toronto", iso("2026-07-09T00:00:00Z"), 3)).toBe(iso("2026-07-09T07:00:00Z"));
  });

  const runsOncePerLocalDay = (zone: string, from: string, days: number) => {
    let prev: number | null = null;
    for (let h = 0; h < days * 24; h++) {
      const now = iso(from) + h * HOUR;
      const next = nextLocalHour(zone, now, 3);
      expect(next).toBeGreaterThan(now);
      expect(formatIn(zone, next).slice(11, 16)).toBe("03:00");
      if (prev !== null && next !== prev) expect([23, 24, 25]).toContain((next - prev) / HOUR);
      prev = next;
    }
  };

  it.each([
    ["America/Toronto", "2027-03-12T00:00:00Z"],
    ["America/Toronto", "2027-11-05T00:00:00Z"],
    ["Europe/Paris", "2027-03-26T00:00:00Z"],
    ["Europe/Paris", "2027-10-29T00:00:00Z"],
  ])("runs once per local day for %s from %s", (zone, from) => runsOncePerLocalDay(zone, from, 5));
});

describe("shiftDate", () => {
  it("moves by calendar days", () => {
    expect(shiftDate("2026-12-01", -1)).toBe("2026-11-30");
    expect(shiftDate("2027-03-01", -1)).toBe("2027-02-28");
    expect(shiftDate("2028-03-01", -1)).toBe("2028-02-29");
    expect(shiftDate("2026-12-31", 1)).toBe("2027-01-01");
  });
});

describe("dayIn", () => {
  it("follows the zone", () => {
    expect(dayIn("America/Toronto", "2026-12-09T00:30:00.000Z")).toBe("2026-12-08");
    expect(dayIn("Asia/Kolkata", "2026-12-09T20:00:00Z")).toBe("2026-12-10");
  });
  it("is the UTC date with no zone", () => {
    expect(dayIn(null, "2026-12-09T00:30:00.000Z")).toBe("2026-12-09");
  });
  it("takes a number", () => {
    expect(dayIn(null, iso("2026-12-09T23:59:59Z"))).toBe("2026-12-09");
  });
  it("is empty for an unreadable moment", () => {
    expect(dayIn("America/Toronto", "garbage")).toBe("");
  });
});
