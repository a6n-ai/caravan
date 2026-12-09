import { MAX_BATCH, deliverySchema } from "@caravan/sdk";
import { describe, expect, it } from "vitest";
import type { DeliveryForm } from "../src/shared/console";
import {
  IMPORT_BATCH,
  chunk,
  dedupeRows,
  guessMapping,
  importTargets,
  mapRow,
  missingRequired,
  needsDateFormat,
  parseDate,
  parseNumber,
  parseTime,
  parseYesNo,
  type DateFormat,
  type Mapped,
  type Mapping,
  type Target,
} from "../src/shared/csv-import";
import { DEFAULT_FIELD_SETTINGS, type OwnField, type Presence } from "../src/shared/delivery-fields";

const own = (over: Partial<OwnField> & Pick<OwnField, "key" | "type">): OwnField => ({
  label: over.key,
  required: false,
  driverSees: false,
  retired: false,
  choices: [],
  ...over,
});
const form = (builtIn: Partial<Record<keyof DeliveryForm["builtIn"], Presence>> = {}, fields: OwnField[] = []): DeliveryForm => ({
  builtIn: { ...DEFAULT_FIELD_SETTINGS.builtIn, ...builtIn },
  own: fields,
  defaultServiceMinutes: 5,
});
const keys = (targets: Target[]) => targets.map((t) => t.key);
const options: { format: DateFormat | null; decimalComma: boolean } = { format: "ymd", decimalComma: false };

describe("importTargets", () => {
  it("leaves out a field that is off and a retired own field", () => {
    const t = importTargets(form({ brand: "off" }, [own({ key: "gate", type: "text", retired: true }), own({ key: "floor", type: "number" })]));
    expect(keys(t)).not.toContain("brand");
    expect(keys(t)).not.toContain("fields.gate");
    expect(keys(t)).toContain("fields.floor");
    expect(keys(t)).toContain("name");
  });

  it("marks required fields and the always-required date and address line", () => {
    const t = importTargets(form({ phone: "required" }, [own({ key: "gate", type: "text", required: true })]));
    const required = (k: string) => t.find((x) => x.key === k)?.required;
    expect(required("date")).toBe(true);
    expect(required("address.line")).toBe(true);
    expect(required("phone")).toBe(true);
    expect(required("fields.gate")).toBe(true);
    expect(required("name")).toBe(false);
  });

  it("splits the window into two times, required together", () => {
    const optional = importTargets(form());
    expect(keys(optional)).not.toContain("window");
    expect(optional.filter((t) => t.key.startsWith("window."))).toEqual([
      { key: "window.from", label: "Window starts", required: false, kind: "time" },
      { key: "window.to", label: "Window ends", required: false, kind: "time" },
    ]);
    const required = importTargets(form({ window: "required" }));
    expect(required.filter((t) => t.key.startsWith("window.")).map((t) => t.required)).toEqual([true, true]);
    expect(keys(importTargets(form({ window: "off" })).filter((t) => t.key.startsWith("window")))).toEqual([]);
  });

  it("types the fields and gives text its limit", () => {
    const t = importTargets(
      form({}, [
        own({ key: "gate", type: "text" }),
        own({ key: "story", type: "longText" }),
        own({ key: "size", type: "choice", choices: [{ value: "S", retired: false }, { value: "M", retired: true }] }),
      ]),
    );
    const get = (k: string) => t.find((x) => x.key === k)!;
    expect(get("serviceMinutes").kind).toBe("whole");
    expect(get("load").kind).toBe("number");
    expect(get("notes")).toMatchObject({ kind: "longText", max: 2000 });
    expect(get("phone")).toMatchObject({ kind: "text", max: 40 });
    expect(get("fields.gate")).toMatchObject({ kind: "text", max: 200 });
    expect(get("fields.story")).toMatchObject({ kind: "longText", max: 2000 });
    expect(get("fields.size")).toMatchObject({ kind: "choice", choices: ["S"] });
  });

  it("does not offer the customer's message opt-out", () => {
    expect(keys(importTargets(form())).some((k) => k.includes("messages"))).toBe(false);
  });
});

describe("guessMapping", () => {
  it("matches common headers to the right fields", () => {
    const headers = ["Delivery Date", "Customer", "Street Address", "Apt", "City", "Postal Code", "Phone", "Order No", "Notes"];
    expect(guessMapping(headers, importTargets(form()))).toEqual(["date", "name", "address.line", "address.unit", "address.city", "address.postalCode", "phone", "orderRef", "notes"]);
  });

  it("matches an own field by its label and by its key", () => {
    const t = importTargets(form({}, [own({ key: "gateCode", label: "Gate code", type: "text" }), own({ key: "floor", label: "Level", type: "number" })]));
    expect(guessMapping(["Gate code", "floor"], t)).toEqual(["fields.gateCode", "fields.floor"]);
  });

  it("never gives one target to two columns", () => {
    expect(guessMapping(["Phone", "Phone", "Mobile"], importTargets(form()))).toEqual(["phone", null, null]);
  });

  it("leaves an unknown header on Skip", () => {
    expect(guessMapping(["Colour", "", "Date"], importTargets(form()))).toEqual([null, null, "date"]);
  });

  it("works without a country: ZIP, Pincode and Postcode all find the postal code", () => {
    for (const h of ["ZIP", "Pincode", "Postcode", "Zip code"]) {
      expect(guessMapping([h], importTargets(form()))).toEqual(["address.postalCode"]);
    }
  });

  it("finds the window, minutes and load by their usual names", () => {
    expect(guessMapping(["From", "To", "Minutes", "Weight"], importTargets(form()))).toEqual(["window.from", "window.to", "serviceMinutes", "load"]);
  });
});

describe("parseDate", () => {
  it("reads the three orders with -, / and .", () => {
    expect(parseDate("2026-12-09", "ymd")).toBe("2026-12-09");
    expect(parseDate("2026/12/09", "ymd")).toBe("2026-12-09");
    expect(parseDate("09/12/2026", "dmy")).toBe("2026-12-09");
    expect(parseDate("09.12.2026", "dmy")).toBe("2026-12-09");
    expect(parseDate("12-09-2026", "mdy")).toBe("2026-12-09");
  });

  it("reads single-digit days and months", () => {
    expect(parseDate("2026-1-5", "ymd")).toBe("2026-01-05");
    expect(parseDate("9/2/2026", "dmy")).toBe("2026-02-09");
  });

  it("ignores a time after the date", () => {
    expect(parseDate("2026-12-09 00:00", "ymd")).toBe("2026-12-09");
    expect(parseDate("09/12/2026 14:30", "dmy")).toBe("2026-12-09");
    expect(parseDate("2026-12-09T08:00:00", "ymd")).toBe("2026-12-09");
  });

  it("refuses text after the date that is not a time", () => {
    expect(parseDate("2026-12-09 garbage", "ymd")).toBeNull();
    expect(parseDate("09/12/2026 later", "dmy")).toBeNull();
    expect(parseDate("2026-12-09 14:30", "ymd")).toBe("2026-12-09");
    expect(parseDate("2026-12-09T10:00", "ymd")).toBe("2026-12-09");
    expect(parseDate("09/12/2026 14:30", "dmy")).toBe("2026-12-09");
  });
  it("refuses a year before 2000 or after 2100", () => {
    for (const bad of ["0202-12-09", "1999-12-31", "2101-01-01"]) expect(parseDate(bad, "ymd")).toBeNull();
    expect(parseDate("01/01/1999", "dmy")).toBeNull();
    expect(parseDate("2000-01-01", "ymd")).toBe("2000-01-01");
    expect(parseDate("2100-12-31", "ymd")).toBe("2100-12-31");
  });
  it("refuses 31 February, month 13, a two-digit year, and 29 February 2027 but takes 29 February 2028", () => {
    expect(parseDate("2026-02-31", "ymd")).toBeNull();
    expect(parseDate("2026-13-01", "ymd")).toBeNull();
    expect(parseDate("09/12/26", "dmy")).toBeNull();
    expect(parseDate("2027-02-29", "ymd")).toBeNull();
    expect(parseDate("2028-02-29", "ymd")).toBe("2028-02-29");
    expect(parseDate("not a date", "ymd")).toBeNull();
  });

  it("the same text reads differently in dmy and mdy", () => {
    expect(parseDate("03/04/2026", "dmy")).toBe("2026-04-03");
    expect(parseDate("03/04/2026", "mdy")).toBe("2026-03-04");
  });
});

describe("parseTime", () => {
  it("reads 24-hour and 12-hour times", () => {
    expect(parseTime("9:30")).toBe("09:30");
    expect(parseTime("09:30")).toBe("09:30");
    expect(parseTime("9:30 PM")).toBe("21:30");
    expect(parseTime("9:30pm")).toBe("21:30");
    expect(parseTime("12:00 AM")).toBe("00:00");
    expect(parseTime("12:15 PM")).toBe("12:15");
    expect(parseTime("23:59")).toBe("23:59");
  });

  it("refuses what is not a time", () => {
    expect(parseTime("24:00")).toBeNull();
    expect(parseTime("9")).toBeNull();
    expect(parseTime("9:60")).toBeNull();
    expect(parseTime("13:00 PM")).toBeNull();
    expect(parseTime("")).toBeNull();
  });
});

describe("parseNumber", () => {
  it("reads whole and decimal numbers", () => {
    expect(parseNumber("12", false)).toBe(12);
    expect(parseNumber("-3", false)).toBe(-3);
    expect(parseNumber("2.5", false)).toBe(2.5);
    expect(parseNumber("2,5", true)).toBe(2.5);
    expect(parseNumber("0,125", true)).toBe(0.125);
  });

  it("takes the decimal sign it was told and nothing else", () => {
    expect(parseNumber("2,5", false)).toBeNull();
    expect(parseNumber("1e3", false)).toBeNull();
    expect(parseNumber("12 kg", false)).toBeNull();
    expect(parseNumber("", false)).toBeNull();
  });

  it("with a decimal comma, a plain dot decimal is read too, but both separators in one text are not", () => {
    expect(parseNumber("2.5", true)).toBe(2.5);
    expect(parseNumber("0.125", true)).toBe(0.125);
    expect(parseNumber("1.250,5", true)).toBeNull();
    expect(parseNumber("1,250.5", true)).toBeNull();
  });

  it("refuses 1,250 either way: it could be a thousands separator", () => {
    expect(parseNumber("1,250", false)).toBeNull();
    expect(parseNumber("1,250", true)).toBeNull();
  });

  it("with a decimal comma, a dot before three digits is a thousands group too, so refused", () => {
    expect(parseNumber("1.250", true)).toBeNull();
    expect(parseNumber("12.500", true)).toBeNull();
    expect(parseNumber("12.75", true)).toBe(12.75);
    expect(parseNumber("1.250", false)).toBe(1.25);
  });
});

describe("parseYesNo", () => {
  it("reads yes, no and their usual spellings in any case", () => {
    for (const t of ["yes", "Y", "TRUE", "1"]) expect(parseYesNo(t)).toBe(true);
    for (const t of ["no", "N", "False", "0"]) expect(parseYesNo(t)).toBe(false);
    expect(parseYesNo("maybe")).toBeNull();
    expect(parseYesNo("")).toBeNull();
  });
});

describe("mapRow", () => {
  const targets = importTargets(
    form({}, [
      own({ key: "gate", label: "Gate code", type: "text" }),
      own({ key: "floor", label: "Floor", type: "number" }),
      own({ key: "fragile", label: "Fragile", type: "yesNo" }),
      own({ key: "size", label: "Size", type: "choice", choices: [{ value: "Small", retired: false }, { value: "Large", retired: false }] }),
      own({ key: "due", label: "Due", type: "date" }),
    ]),
  );
  const by = (headers: string[]): Mapping => headers.map((h) => h || null);
  const map = (headers: string[], cells: string[], opts = options) => mapRow({ row: 2, cells }, by(headers), targets, opts);

  it("keeps leading zeros, plus signs and brackets as typed", () => {
    const { delivery, problems } = map(["address.postalCode", "phone", "orderRef"], ["01234", "+1 (555) 010-2000", "00123"]);
    expect(problems).toEqual([]);
    expect(delivery).toEqual({ address: { postalCode: "01234" }, phone: "+1 (555) 010-2000", orderRef: "00123" });
  });

  it("builds the delivery shape the sdk expects", () => {
    const { delivery, problems } = map(
      ["date", "address.line", "address.city", "name", "serviceMinutes", "load", "window.from", "window.to", "fields.gate", "fields.floor", "fields.fragile", "fields.size", "fields.due"],
      [" 2026-12-09 ", "1 Main St", "Calgary", "Ada", "10", "2.5", "9:00", "17:30", "A12", "3", "yes", "large", "2026-12-20"],
    );
    expect(problems).toEqual([]);
    expect(delivery).toEqual({
      date: "2026-12-09",
      address: { line: "1 Main St", city: "Calgary" },
      name: "Ada",
      serviceMinutes: 10,
      load: 2.5,
      window: { from: "09:00", to: "17:30" },
      fields: { gate: "A12", floor: 3, fragile: true, size: "Large", due: "2026-12-20" },
    });
    expect(deliverySchema.omit({ revision: true, externalId: true }).safeParse(delivery).success).toBe(true);
  });

  it("a column mapped twice: the first column wins", () => {
    const m = map(["name", "name", "date", "address.line"], ["Ada", "Bo", "2026-12-09", "1 Main St"]);
    expect(m.delivery.name).toBe("Ada");
    expect(m.problems).toEqual([]);
    expect(map(["name", "date", "date"], ["Ada", "2026-12-09", "not a date"]).problems).not.toContain("Date: check this value");
    expect(map(["date", "address.line", "address.line"], ["2026-12-09", "", "1 Main St"]).problems).toEqual(["Address line: required"]);
  });

  it("leaves out empty cells", () => {
    const { delivery } = map(["name", "phone", "fields.gate", "address.line", "window.from"], ["Ada", "  ", "", "1 Main St", ""]);
    expect(delivery).toEqual({ name: "Ada", address: { line: "1 Main St" } });
  });

  it("leaves a column on Skip and a missing cell out", () => {
    const { delivery } = map(["name", "", "phone"], ["Ada", "ignored"]);
    expect(delivery).toEqual({ name: "Ada" });
  });

  it("one window time alone is a problem", () => {
    expect(map(["window.from"], ["9:00"]).problems).toEqual(["Time window: fill in both times"]);
    expect(map(["window.to"], ["9:00"]).problems).toEqual(["Time window: fill in both times"]);
    expect(map(["window.from", "window.to"], ["9:00", ""]).problems).toEqual(["Time window: fill in both times"]);
  });

  it("a blank cell under a required target is a problem named by its label", () => {
    expect(map(["date", "address.line"], ["2026-12-09", "  "]).problems).toEqual(["Address line: required"]);
    expect(map(["date", "address.line"], ["", "1 Main St"]).problems).toEqual(["Date: required"]);
    const strict = importTargets(form({ phone: "required" }, [own({ key: "gate", label: "Gate code", type: "text", required: true })]));
    const m = mapRow({ row: 2, cells: ["", ""] }, ["phone", "fields.gate"], strict, options);
    expect(m.problems).toEqual(["Phone: required", "Gate code: required"]);
  });

  it("a required window left blank is reported once, not once per time", () => {
    const strict = importTargets(form({ window: "required" }));
    const at = (cells: string[]) => mapRow({ row: 2, cells }, ["window.from", "window.to"], strict, options).problems;
    expect(at(["9:00", ""])).toEqual(["Time window: fill in both times"]);
    expect(at(["", ""])).toEqual(["Time window: required"]);
  });

  it("a problem never contains the cell's text", () => {
    const typed = ["Zq7-secret", "Qx9-secret", "Wv3-secret"];
    const long = "L".repeat(500) + "-secret";
    const m = map(
      ["date", "serviceMinutes", "window.from", "fields.size", "fields.fragile", "fields.floor", "phone"],
      ["Zq7-secret", "Qx9-secret", "Wv3-secret", "Mm5-secret", "Kk2-secret", "Jj8-secret", long],
    );
    expect(m.problems).toHaveLength(7);
    for (const p of m.problems) for (const t of [...typed, "Mm5-secret", "Kk2-secret", "Jj8-secret", "-secret"]) expect(p).not.toContain(t);
  });

  it("names a refusal by its label", () => {
    expect(map(["date"], ["nope"]).problems).toEqual(["Date: check this value"]);
    expect(map(["serviceMinutes"], ["2.5"]).problems).toEqual(["Minutes at the door must be a whole number"]);
    expect(map(["load"], ["heavy"]).problems).toEqual(["Load: check this value"]);
    expect(map(["window.from", "window.to"], ["9:00", "later"]).problems).toEqual(["Window ends: check this value"]);
    expect(map(["fields.size"], ["Medium"]).problems).toEqual(["Size: check this value"]);
    expect(map(["fields.fragile"], ["maybe"]).problems).toEqual(["Fragile: check this value"]);
    expect(map(["fields.floor"], ["three"]).problems).toEqual(["Floor: check this value"]);
  });

  it("too-long text is a problem named by its label", () => {
    expect(map(["phone"], ["1".repeat(41)]).problems).toEqual(["Phone is too long"]);
    expect(map(["phone"], ["1".repeat(40)]).problems).toEqual([]);
    expect(map(["fields.gate"], ["g".repeat(201)]).problems).toEqual(["Gate code is too long"]);
  });

  it("a choice matches ignoring case and is stored as the choice's spelling", () => {
    expect(map(["fields.size"], ["sMALL"]).delivery).toEqual({ fields: { size: "Small" } });
  });

  it("reads dates with the chosen order and decimals with the chosen sign", () => {
    const m = map(["date", "load"], ["03/04/2026", "2,5"], { format: "dmy", decimalComma: true });
    expect(m.delivery).toEqual({ date: "2026-04-03", load: 2.5 });
  });

  it("carries the row number", () => {
    expect(map([], []).row).toBe(2);
  });
});

describe("missingRequired and needsDateFormat", () => {
  const targets = importTargets(form({ phone: "required", window: "required" }, [own({ key: "due", label: "Due", type: "date" })]));

  it("lists the labels of required targets no column maps to", () => {
    expect(missingRequired(["date", "address.line", "phone", null], targets)).toEqual(["Window starts", "Window ends"]);
    expect(missingRequired([], targets)).toEqual(["Date", "Address line", "Phone", "Window starts", "Window ends"]);
    expect(missingRequired(["date", "address.line", "phone", "window.from", "window.to"], targets)).toEqual([]);
  });

  it("needs a date format only when a date is mapped", () => {
    expect(needsDateFormat(["name", "phone"], targets)).toBe(false);
    expect(needsDateFormat(["name", "date"], targets)).toBe(true);
    expect(needsDateFormat(["fields.due"], targets)).toBe(true);
    expect(needsDateFormat([null], targets)).toBe(false);
  });
});

describe("dedupeRows", () => {
  const row = (n: number, delivery: Record<string, unknown>): Mapped => ({ row: n, delivery, problems: [] });

  it("the last of two rows with one order number wins and the count says 1", () => {
    const a = row(2, { orderRef: "A1", name: "first" });
    const b = row(3, { name: "other" });
    const c = row(4, { orderRef: "A1", name: "last" });
    const r = dedupeRows([a, b, c]);
    expect(r.kept).toEqual([b, c]);
    expect(r).toMatchObject({ sameOrderNumber: 1, identical: 0 });
  });

  it("two identical rows without order numbers collapse and the count says 1", () => {
    const r = dedupeRows([row(2, { name: "Ada", address: { line: "1 Main", city: "X" } }), row(3, { address: { city: "X", line: "1 Main" }, name: "Ada" })]);
    expect(r.kept.map((m) => m.row)).toEqual([3]);
    expect(r).toMatchObject({ sameOrderNumber: 0, identical: 1 });
  });

  it("rows that differ only in unmapped columns are identical", () => {
    // Unmapped columns never reach `delivery`, so two such rows carry the same delivery.
    const t = importTargets(form());
    const mapping: Mapping = ["name", null];
    const m1 = mapRow({ row: 2, cells: ["Ada", "x"] }, mapping, t, options);
    const m2 = mapRow({ row: 3, cells: ["Ada", "y"] }, mapping, t, options);
    expect(dedupeRows([m1, m2])).toMatchObject({ kept: [m2], identical: 1 });
  });

  it("keeps rows that differ", () => {
    const r = dedupeRows([row(2, { name: "Ada" }), row(3, { name: "Bo" })]);
    expect(r).toMatchObject({ sameOrderNumber: 0, identical: 0 });
    expect(r.kept).toHaveLength(2);
  });

  it("a row with problems never replaces a clean row with the same order number", () => {
    const clean = row(3, { orderRef: "1" });
    const bad: Mapped = { row: 4, delivery: { orderRef: "1" }, problems: ["fill in the date"] };
    const r = dedupeRows([clean, bad]);
    expect(r.kept).toEqual([clean, bad]);
    expect(r).toMatchObject({ sameOrderNumber: 0, identical: 0 });
  });

  it("two different rows with problems are both kept even when their deliveries look alike", () => {
    const a: Mapped = { row: 2, delivery: {}, problems: ["fill in the date"] };
    const b: Mapped = { row: 3, delivery: {}, problems: ["fill in the time"] };
    const r = dedupeRows([a, b]);
    expect(r.kept).toEqual([a, b]);
    expect(r).toMatchObject({ sameOrderNumber: 0, identical: 0 });
  });
});

describe("chunk", () => {
  it("cuts a list into pieces of at most the size", () => {
    expect(chunk([1, 2, 3, 4, 5], 2)).toEqual([[1, 2], [3, 4], [5]]);
    expect(chunk([], 2)).toEqual([]);
    expect(chunk([1, 2], 5)).toEqual([[1, 2]]);
  });

  it("IMPORT_BATCH equals MAX_BATCH", () => {
    expect(IMPORT_BATCH).toBe(MAX_BATCH);
  });
});
