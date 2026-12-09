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

  it("accepts a name with two places and refuses a long one that is written the IANA way", () => {
    expect(validZone("America/Argentina/Buenos_Aires")).toBe(true);
    expect(validZone(`Area/X${"x".repeat(494)}`)).toBe(false);
  });

  it("Pacific/Chatham, an EST-style name and a legacy alias are accepted and give the right local day", () => {
    // EST-style names have no area, so they stay refused: the picker lists areas and places.
    for (const zone of ["Pacific/Chatham", "Asia/Calcutta"]) expect(validZone(zone), zone).toBe(true);
    for (const zone of ["EST", "EST5EDT"]) expect(validZone(zone), zone).toBe(false);
    expect(todayIn("Pacific/Chatham", iso("2036-06-30T12:00:00Z"))).toBe("2036-07-01");
    expect(todayIn("Pacific/Chatham", iso("2036-06-30T11:00:00Z"))).toBe("2036-06-30");
    expect(todayIn("Asia/Calcutta", iso("2036-06-30T18:29:59Z"))).toBe("2036-06-30");
    expect(todayIn("Asia/Calcutta", iso("2036-06-30T18:30:00Z"))).toBe("2036-07-01");
    expect(todayIn("Asia/Calcutta", iso("2036-06-30T18:30:00Z"))).toBe(todayIn("Asia/Kolkata", iso("2036-06-30T18:30:00Z")));
  });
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

  it("moves a skipped hour to the first instant after the gap", () => {
    // Toronto jumps 02:00 to 03:00 on 2036-03-09 at 07:00Z.
    expect(nextLocalHour("America/Toronto", iso("2036-03-09T05:00:00Z"), 2)).toBe(iso("2036-03-09T07:00:00Z"));
    expect(nextLocalHour("America/Toronto", iso("2036-03-09T06:30:00Z"), 2)).toBe(iso("2036-03-09T07:00:00Z"));
    expect(nextLocalHour("America/Toronto", iso("2036-03-09T07:00:00Z"), 2)).toBe(iso("2036-03-10T06:00:00Z"));
    // Chatham jumps 02:45 to 03:45 on 2036-09-28 (2036-09-27T14:00Z): 03:00 never shows.
    expect(nextLocalHour("Pacific/Chatham", iso("2036-09-27T13:00:00Z"), 3)).toBe(iso("2036-09-27T14:00:00Z"));
    expect(nextLocalHour("Pacific/Chatham", iso("2036-09-27T14:10:00Z"), 3)).toBe(iso("2036-09-28T13:15:00Z"));
  });

  it("nextLocalHour never returns an instant at or before now when the target hour is skipped", () => {
    const local = (zone: string, at: number) => formatIn(zone, at).slice(0, 16);
    for (const [zone, from, hour] of [
      ["America/Toronto", "2036-03-07T12:00:00Z", 2],
      ["Pacific/Chatham", "2036-09-25T12:00:00Z", 3],
      ["America/Santiago", "2036-09-03T12:00:00Z", 0],
    ] as const) {
      const days: string[] = [];
      for (let q = 0; q < 6 * 24 * 4; q++) {
        const now = iso(from) + q * (HOUR / 4);
        const next = nextLocalHour(zone, now, hour);
        expect(next, `${zone} ${new Date(now).toISOString()}`).toBeGreaterThan(now);
        // The first instant on or after hour:00 of its local day, so a skipped hour lands right after the gap.
        const target = `${dayIn(zone, next)} ${String(hour).padStart(2, "0")}:00`;
        expect(local(zone, next) >= target, `${zone} ${new Date(next).toISOString()} reads ${local(zone, next)}`).toBe(true);
        expect(local(zone, next - 1000) < target, `${zone} ${new Date(next).toISOString()}`).toBe(true);
        if (!days.includes(dayIn(zone, next))) days.push(dayIn(zone, next));
      }
      days.forEach((day, i) => i && expect(day, zone).toBe(shiftDate(days[i - 1], 1)));
    }
  });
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
