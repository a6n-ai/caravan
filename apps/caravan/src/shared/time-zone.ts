const DAY = 86_400_000;

export const MAX_ZONE_LENGTH = 64;

// Building a formatter is the slow part of a format call. A zone is a stored, validated name, so the map stays a few hundred entries at most.
const formatters = new Map<string, Intl.DateTimeFormat>();
const formatter = (zone: string | null, short: boolean) => {
  const key = `${zone ?? "UTC"}|${short}`;
  let found = formatters.get(key);
  if (!found) {
    found = new Intl.DateTimeFormat("en-CA", {
      timeZone: zone ?? "UTC",
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
      hour: "2-digit",
      minute: "2-digit",
      second: "2-digit",
      // h23, because hour12:false can print midnight as "24".
      hourCycle: "h23",
      ...(short && { timeZoneName: "short" as const }),
    });
    formatters.set(key, found);
  }
  return found;
};

/** The calendar and clock fields of `at` on the wall of `zone`; `null` is UTC. */
const parts = (zone: string | null, at: number, short = false) => {
  const out: Record<string, string> = {};
  for (const p of formatter(zone, short).formatToParts(at)) out[p.type] = p.value;
  return out;
};

const wall = (zone: string | null, at: number) => {
  const p = parts(zone, at);
  return { date: `${p.year}-${p.month}-${p.day}`, clock: `${p.hour}:${p.minute}`, p };
};

/** Milliseconds the zone's wall clock runs ahead of UTC at `at`. */
const offsetAt = (zone: string, at: number) => {
  const { p } = wall(zone, at);
  return Date.UTC(+p.year, +p.month - 1, +p.day, +p.hour, +p.minute, +p.second) - Math.floor(at / 1000) * 1000;
};

/** An IANA name with an area and a place, such as `America/Toronto`. */
export const validZone = (name: unknown): name is string => {
  // Intl takes any casing, so the segments must be written the IANA way (`Kolkata`, not `KOLKATA`).
  if (typeof name !== "string" || name.length > MAX_ZONE_LENGTH || !name.includes("/") || !name.split("/").every((s) => /^[A-Z][a-z0-9]/.test(s))) return false;
  try {
    // Not a resolvedOptions() round trip: workerd resolves Asia/Kolkata to its old name Asia/Calcutta.
    new Intl.DateTimeFormat("en-CA", { timeZone: name });
    return true;
  } catch {
    return false;
  }
};

/** The zones to offer in a picker. Empty where the runtime cannot list them. */
export const zoneNames = (): string[] =>
  typeof Intl.supportedValuesOf === "function" ? Intl.supportedValuesOf("timeZone").filter(validZone).sort() : [];

// Old and new IANA names of one place; a runtime may list either, and people search by the city's current name.
const RENAMED: Record<string, string> = {};
for (const [old, now, label] of [
  ["Asia/Calcutta", "Asia/Kolkata", "Asia/Kolkata (Calcutta, India)"],
  ["Europe/Kiev", "Europe/Kyiv", "Europe/Kyiv (Kiev)"],
  ["Asia/Saigon", "Asia/Ho_Chi_Minh", "Asia/Ho Chi Minh (Saigon)"],
  ["Asia/Rangoon", "Asia/Yangon", "Asia/Yangon (Rangoon)"],
  ["Asia/Katmandu", "Asia/Kathmandu", "Asia/Kathmandu (Katmandu)"],
])
  RENAMED[old] = RENAMED[now] = label;

/** How a zone reads in a picker, and the text a search matches on. */
export const zoneLabel = (zone: string): string => RENAMED[zone] ?? zone.replaceAll("_", " ");

/** The picker's zones: the runtime's, plus `stored`, with one entry per place (the stored name wins). */
export const zoneChoices = (runtimeNames: string[], stored: string | null): string[] => {
  const byLabel = new Map<string, string>();
  for (const name of runtimeNames) if (!byLabel.has(zoneLabel(name))) byLabel.set(zoneLabel(name), name);
  if (stored) byLabel.set(zoneLabel(stored), stored);
  return [...byLabel.values()].sort();
};

/** The calendar date `YYYY-MM-DD` at `now` in `zone`; `null` is UTC. */
export const todayIn = (zone: string | null, now: number = Date.now()): string => wall(zone, now).date;

/** The calendar date of a moment in `zone`; `null` is UTC. Empty for an unreadable moment. */
export const dayIn = (zone: string | null, at: number | string): string => {
  const time = new Date(at).getTime();
  return Number.isNaN(time) ? "" : todayIn(zone, time);
};

/** A calendar date as "Dec 25, 2026". It names a day, not a moment, so no zone moves it. */
export const formatDay = (date: string): string => {
  const time = new Date(`${date}T00:00:00Z`);
  return Number.isNaN(time.getTime()) ? date : time.toLocaleDateString("en-US", { dateStyle: "medium", timeZone: "UTC" });
};

/** A moment as `YYYY-MM-DD HH:MM` and the zone's short name; `null` is UTC. */
export const formatIn = (zone: string | null, at: number | string): string => {
  const time = new Date(at).getTime();
  if (Number.isNaN(time)) return "";
  const { date, clock } = wall(zone, time);
  return `${date} ${clock} ${zone === null ? "UTC" : parts(zone, time, true).timeZoneName}`;
};

/**
 * The first instant strictly after `now` whose clock in `zone` reads `hour:00`; `null` is UTC.
 * Where the zone skips that time, the first instant after the gap.
 */
export const nextLocalHour = (zone: string | null, now: number, hour: number): number => {
  const [y, m, d] = wall(zone, now).date.split("-").map(Number);
  const at = (days: number) => {
    const guess = Date.UTC(y, m - 1, d + days, hour);
    if (zone === null) return guess;
    // The offset at the guess can differ from the offset at the result across a clock change, so correct once more.
    const first = guess - offsetAt(zone, guess);
    const result = guess - offsetAt(zone, first);
    if (offsetAt(zone, result) === guess - result) return result;
    // The clock never reads that time: the change of offset lies between the two tries. Find its first second.
    let [before, after] = result < first ? [result, first] : [first, result];
    const was = offsetAt(zone, before);
    while (after - before > 1000) {
      const middle = Math.floor((before + after) / 2000) * 1000;
      if (offsetAt(zone, middle) === was) before = middle;
      else after = middle;
    }
    return after;
  };
  const today = at(0);
  return today > now ? today : at(1);
};

/** The calendar date `days` days from `date`; no time zone is involved. */
export const shiftDate = (date: string, days: number): string => new Date(Date.parse(`${date}T00:00:00Z`) + days * DAY).toISOString().slice(0, 10);
