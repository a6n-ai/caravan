import { z } from "zod";

const time = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, "Times look like 09:30");

export const driverInput = z
  .object({
    code: z.string().trim().min(1).max(8, "A code is at most 8 characters").nullable(),
    shiftStart: time,
    shiftEnd: time,
    maxStops: z.number().int().min(1).max(300),
    active: z.boolean(),
  })
  // shortcut: no overnight shifts, add an overnight flag when a client delivers past midnight.
  .refine((d) => d.shiftEnd > d.shiftStart, { message: "The shift must end after it starts", path: ["shiftEnd"] });

export type DriverInput = z.output<typeof driverInput>;
export type DriverProfile = DriverInput & { userId: string };
/** A driver as the store keeps one: a name and a note until a person is linked, then only the note. */
export type StoredDriver = DriverProfile & { name: string | null; note: string | null };
export type Driver = DriverProfile & { name: string };

/** How a driver reads on a plan or a delivery: the code, else the name. */
export const driverLabel = (d: { code: string | null; name: string }) => d.code || d.name || "Driver";

/** The same, saying so when the driver is gone from the roster or no longer active. */
export const plannedLabel = (d: { active: boolean; code: string | null; name: string } | undefined) => (d?.active ? driverLabel(d) : "Driver no longer active");

/** A driver added by name, before they have a login, is stored under an id with this prefix. */
export const PENDING_PREFIX = "pen_";
export const isPendingDriver = (userId: string): boolean => userId.startsWith(PENDING_PREFIX);

/** `line` is the pasted line the driver came from, so a later refusal can name it. */
export type NewDriver = { name: string; code: string | null; note: string | null; line?: number };

export const MAX_NEW_DRIVERS = 50;
// 50 lines of the longest name, code and note, with their commas and line ends, and room to spare.
export const MAX_DRIVER_TEXT = 10_000;

/** One driver per line: name, code, note. Problems name the line and never repeat what was typed. */
export function parseDriverLines(text: string): { ok: true; drivers: NewDriver[] } | { ok: false; problems: string[] } {
  const lines = text.split(/\r\n|\n|\r/).map((raw, i) => ({ n: i + 1, text: raw.trim() })).filter((l) => l.text !== "");
  if (lines.length === 0) return { ok: false, problems: ["Add at least one driver"] };
  if (lines.length > MAX_NEW_DRIVERS) return { ok: false, problems: [`Add at most ${MAX_NEW_DRIVERS} drivers at once`] };
  const problems: string[] = [];
  const drivers: NewDriver[] = [];
  const seen = new Set<string>();
  for (const { n, text: line } of lines) {
    const first = line.indexOf(",");
    const second = first < 0 ? -1 : line.indexOf(",", first + 1);
    const name = (first < 0 ? line : line.slice(0, first)).trim();
    const code = first < 0 ? "" : line.slice(first + 1, second < 0 ? undefined : second).trim();
    const note = second < 0 ? null : line.slice(second + 1).trim() || null;
    if (!name) problems.push(`Line ${n}: a name is required`);
    else if (name.length > 60) problems.push(`Line ${n}: a name is at most 60 characters`);
    if (code && code.length > 8) problems.push(`Line ${n}: a code is at most 8 characters`);
    if (note && note.length > 100) problems.push(`Line ${n}: a note is at most 100 characters`);
    if (code) {
      if (seen.has(code.toLowerCase())) problems.push(`Line ${n}: that code is used twice in this list`);
      seen.add(code.toLowerCase());
    }
    drivers.push({ name, code: code || null, note, line: n });
  }
  return problems.length ? { ok: false, problems } : { ok: true, drivers };
}
