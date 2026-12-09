import type { DeliveryForm } from "./console";
import { BUILT_IN, BUILT_IN_LABEL, LONG_TEXT_MAX, REASON, TEXT_LIMIT, TEXT_MAX, type BuiltIn, type OwnField } from "./delivery-fields";

export type TargetKind = "text" | "longText" | "number" | "whole" | "date" | "time" | "yesNo" | "choice";
export type Target = { key: string; label: string; required: boolean; kind: TargetKind; max?: number; choices?: string[] };
export type Mapping = (string | null)[];
export type DateFormat = "ymd" | "dmy" | "mdy";
export type Mapped = { row: number; delivery: Record<string, unknown>; problems: string[] };

export const IMPORT_BATCH = 500;

const OWN_KIND: Record<OwnField["type"], Pick<Target, "kind" | "max">> = {
  text: { kind: "text", max: TEXT_MAX },
  longText: { kind: "longText", max: LONG_TEXT_MAX },
  number: { kind: "number" },
  date: { kind: "date" },
  yesNo: { kind: "yesNo" },
  choice: { kind: "choice" },
};

function builtInTarget(key: BuiltIn, required: boolean): Target {
  const label = BUILT_IN_LABEL[key];
  if (key === "serviceMinutes") return { key, label, required, kind: "whole" };
  if (key === "load") return { key, label, required, kind: "number" };
  return { key, label, required, kind: key === "notes" ? "longText" : "text", max: TEXT_LIMIT[key] };
}

export function importTargets(form: DeliveryForm): Target[] {
  const targets: Target[] = [
    { key: "date", label: "Date", required: true, kind: "date" },
    { key: "address.line", label: "Address line", required: true, kind: "text", max: 200 },
  ];
  for (const key of BUILT_IN) {
    const presence = form.builtIn[key];
    if (presence === "off") continue;
    const required = presence === "required";
    if (key === "window") {
      targets.push({ key: "window.from", label: "Window starts", required, kind: "time" }, { key: "window.to", label: "Window ends", required, kind: "time" });
    } else targets.push(builtInTarget(key, required));
  }
  for (const f of form.own) {
    if (f.retired) continue;
    const target: Target = { key: `fields.${f.key}`, label: f.label, required: f.required, ...OWN_KIND[f.type] };
    if (f.type === "choice") target.choices = f.choices.filter((c) => !c.retired).map((c) => c.value);
    targets.push(target);
  }
  return targets;
}

const SYNONYMS: Record<string, string[]> = {
  date: ["deliverydate", "day"],
  "address.line": ["address", "address1", "street", "streetaddress"],
  "address.unit": ["apt", "apartment", "suite", "address2"],
  "address.city": ["town"],
  "address.region": ["state", "province"],
  "address.postalCode": ["postcode", "zip", "zipcode", "pincode"],
  name: ["customer", "customername", "recipient"],
  phone: ["mobile", "tel", "telephone"],
  email: ["emailaddress"],
  notes: ["instructions", "comments"],
  orderRef: ["order", "orderno", "orderid", "reference", "ref"],
  "window.from": ["windowstart", "from", "start"],
  "window.to": ["windowend", "to", "end"],
  serviceMinutes: ["minutes", "servicetime"],
  load: ["weight", "qty", "quantity"],
};

const squash = (text: string) => text.toLowerCase().replace(/[^\p{L}\p{N}]/gu, "");

export function guessMapping(headers: string[], targets: Target[]): Mapping {
  const heads = headers.map(squash);
  const mapping: Mapping = headers.map(() => null);
  const claim = (target: Target, names: string[]) => {
    const column = heads.findIndex((h, i) => h !== "" && mapping[i] === null && names.includes(h));
    if (column >= 0) mapping[column] = target.key;
    return column >= 0;
  };
  // Names first, synonyms after, so a synonym of one target never takes a column another target names outright.
  const unmatched = targets.filter((t) => !claim(t, [squash(t.label), squash(t.key.replace(/^fields\./, ""))]));
  for (const t of unmatched) claim(t, SYNONYMS[t.key] ?? []);
  return mapping;
}

function validDate(year: number, month: number, day: number): string | null {
  if (month < 1 || month > 12 || day < 1) return null;
  if (day > new Date(Date.UTC(year, month, 0)).getUTCDate()) return null;
  return `${String(year).padStart(4, "0")}-${String(month).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
}

const DATE_PATTERN: Record<DateFormat, RegExp> = {
  ymd: /^(\d{4})([-/.])(\d{1,2})\2(\d{1,2})(?:[ T]\d{1,2}:\d{2}.*)?$/,
  dmy: /^(\d{1,2})([-/.])(\d{1,2})\2(\d{4})(?:[ T]\d{1,2}:\d{2}.*)?$/,
  mdy: /^(\d{1,2})([-/.])(\d{1,2})\2(\d{4})(?:[ T]\d{1,2}:\d{2}.*)?$/,
};

export function parseDate(text: string, format: DateFormat): string | null {
  const m = DATE_PATTERN[format].exec(text.trim());
  if (!m) return null;
  const [a, b, c] = [Number(m[1]), Number(m[3]), Number(m[4])];
  const year = format === "ymd" ? a : c;
  if (year < 2000 || year > 2100) return null;
  if (format === "ymd") return validDate(a, b, c);
  return format === "dmy" ? validDate(c, b, a) : validDate(c, a, b);
}

export function parseTime(text: string): string | null {
  const m = /^(\d{1,2}):(\d{2})(?:\s*([ap])m)?$/i.exec(text.trim());
  if (!m) return null;
  let hour = Number(m[1]);
  const minute = Number(m[2]);
  const meridiem = m[3]?.toLowerCase();
  if (minute > 59) return null;
  if (meridiem) {
    if (hour < 1 || hour > 12) return null;
    hour = (hour % 12) + (meridiem === "p" ? 12 : 0);
  } else if (hour > 23) return null;
  return `${String(hour).padStart(2, "0")}:${String(minute).padStart(2, "0")}`;
}

export function parseNumber(text: string, decimalComma: boolean): number | null {
  const t = text.trim();
  // A ";" file may still write dots (2.5); a text with both separators is refused either way.
  if (!(decimalComma ? /^-?\d+([,.]\d+)?$/ : /^-?\d+(\.\d+)?$/).test(t)) return null;
  // 1,250 is a thousand two hundred fifty in most of the world; refuse it rather than guess 1.25.
  if (decimalComma && /^-?[1-9]\d{0,2}[,.]\d{3}$/.test(t)) return null;
  return Number(t.replace(",", "."));
}

export function parseYesNo(text: string): boolean | null {
  const t = text.trim().toLowerCase();
  if (["yes", "y", "true", "1"].includes(t)) return true;
  if (["no", "n", "false", "0"].includes(t)) return false;
  return null;
}

export function missingRequired(mapping: Mapping, targets: Target[]): string[] {
  return targets.filter((t) => t.required && !mapping.includes(t.key)).map((t) => t.label);
}

export function needsDateFormat(mapping: Mapping, targets: Target[]): boolean {
  return targets.some((t) => t.kind === "date" && mapping.includes(t.key));
}

type Converted = { value: string | number | boolean } | { problem: string };

function convert(text: string, target: Target, options: { format: DateFormat | null; decimalComma: boolean }): Converted {
  const bad = { problem: `${target.label}${REASON.checkValue}` };
  const ok = (value: string | number | boolean | null): Converted => (value === null ? bad : { value });
  switch (target.kind) {
    case "text":
    case "longText":
      return target.max !== undefined && text.length > target.max ? { problem: `${target.label}${REASON.tooLong}` } : { value: text };
    case "whole": {
      const n = parseNumber(text, options.decimalComma);
      return n !== null && Number.isInteger(n) ? { value: n } : { problem: `${target.label}${REASON.wholeNumber}` };
    }
    case "number":
      return ok(parseNumber(text, options.decimalComma));
    case "date":
      return ok(options.format ? parseDate(text, options.format) : null);
    case "time":
      return ok(parseTime(text));
    case "yesNo":
      return ok(parseYesNo(text));
    case "choice": {
      const wanted = text.toLowerCase();
      return ok(target.choices?.find((c) => c.trim().toLowerCase() === wanted) ?? null);
    }
  }
}

export function mapRow(
  row: { row: number; cells: string[] },
  mapping: Mapping,
  targets: Target[],
  options: { format: DateFormat | null; decimalComma: boolean },
): Mapped {
  const byKey = new Map(targets.map((t) => [t.key, t]));
  const delivery: Record<string, unknown> = {};
  const address: Record<string, unknown> = {};
  const fields: Record<string, unknown> = {};
  const times: Partial<Record<"from" | "to", string>> = {};
  const problems: string[] = [];
  const filled = (key: string) => (row.cells[mapping.indexOf(key)] ?? "").trim() !== "";
  const halfWindow = filled("window.from") !== filled("window.to");
  let windowOk = true;

  mapping.forEach((key, i) => {
    const text = (row.cells[i] ?? "").trim();
    const target = key === null ? undefined : byKey.get(key);
    if (!key || !target || text === "" || mapping.indexOf(key) !== i) return;
    const isTime = key.startsWith("window.");
    // A lone time is reported once as the pair's problem, not again for its own value.
    if (isTime && halfWindow) return;
    const result = convert(text, target, options);
    if ("problem" in result) {
      problems.push(result.problem);
      if (isTime) windowOk = false;
      return;
    }
    if (isTime) times[key === "window.from" ? "from" : "to"] = result.value as string;
    else if (key.startsWith("address.")) address[key.slice(8)] = result.value;
    else if (key.startsWith("fields.")) fields[key.slice(7)] = result.value;
    else delivery[key] = result.value;
  });

  for (const t of targets) {
    if (!t.required || !mapping.includes(t.key) || filled(t.key)) continue;
    if (!t.key.startsWith("window.")) problems.push(`${t.label}: required`);
    // The two times are one field to staff; a lone time is already reported below.
    else if (t.key === "window.from" && !halfWindow) problems.push(`${BUILT_IN_LABEL.window}: required`);
  }
  if (halfWindow) problems.push(`${BUILT_IN_LABEL.window}: fill in both times`);
  else if (windowOk && times.from && times.to) delivery.window = { from: times.from, to: times.to };
  if (Object.keys(address).length) delivery.address = address;
  if (Object.keys(fields).length) delivery.fields = fields;
  return { row: row.row, delivery, problems };
}

function stableJson(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(stableJson).join(",")}]`;
  if (value && typeof value === "object") {
    const entries = Object.entries(value).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
    return `{${entries.map(([k, v]) => `${JSON.stringify(k)}:${stableJson(v)}`).join(",")}}`;
  }
  return JSON.stringify(value);
}

// Keeps the last of each order number or identical delivery; rows with problems pass through untouched.
export function dedupeRows(rows: Mapped[]): { kept: Mapped[]; sameOrderNumber: number; identical: number } {
  const keys = rows.map((r) => (typeof r.delivery.orderRef === "string" ? `ref:${r.delivery.orderRef}` : stableJson(r.delivery)));
  const last = new Map<string, number>();
  rows.forEach((r, i) => {
    if (!r.problems.length) last.set(keys[i], i);
  });
  let sameOrderNumber = 0;
  let identical = 0;
  const kept = rows.filter((r, i) => {
    if (r.problems.length || last.get(keys[i]) === i) return true;
    if (keys[i].startsWith("ref:")) sameOrderNumber++;
    else identical++;
    return false;
  });
  return { kept, sameOrderNumber, identical };
}

export function chunk<T>(items: T[], size: number): T[][] {
  const out: T[][] = [];
  for (let i = 0; i < items.length; i += size) out.push(items.slice(i, i + size));
  return out;
}
