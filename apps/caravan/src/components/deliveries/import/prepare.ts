import { dedupeRows, mapRow, type DateFormat, type Mapped, type Mapping, type Target } from "../../../shared/csv-import";
import type { tableOf } from "../../../shared/csv";
import type { Refusal } from "../../../shared/import";

export type Table = ReturnType<typeof tableOf>;

/** Maps the whole file, drops repeats, then splits what can go to the server from what is refused here. */
export function prepare(table: Table, mapping: Mapping, targets: Target[], format: DateFormat | null, decimalComma: boolean) {
  // A required field mapped to a column that is blank on this row would reach the server as a missing key; say it here in the form's own words.
  const required = targets.filter((t) => t.required && mapping.includes(t.key));
  const mapped = table.data.map((r) => {
    const m = mapRow(r, mapping, targets, { format, decimalComma });
    for (const t of required) if (valueOf(m.delivery, t.key) === "" && !m.problems.some((p) => p.startsWith(`${t.label}:`) || p.startsWith(`${t.label} `))) m.problems.push(`${t.label}: required`);
    return m;
  });
  const { kept, sameOrderNumber, identical } = dedupeRows(mapped);
  const ready = kept.filter((r) => !r.problems.length);
  const local: Refusal[] = kept.filter((r) => r.problems.length).map((r) => ({ row: r.row, error: [...new Set(r.problems)].join("; ") }));
  return { ready, local, sameOrderNumber, identical };
}

export const byRow = (a: { row: number }, b: { row: number }) => a.row - b.row;
export const count = (n: number) => n.toLocaleString("en-US");

export function valueOf(delivery: Mapped["delivery"], key: string): string {
  const path = key.split(".");
  let value: unknown = delivery;
  for (const part of path) value = value && typeof value === "object" ? (value as Record<string, unknown>)[part] : undefined;
  if (typeof value === "boolean") return value ? "Yes" : "No";
  return value === undefined || value === null ? "" : String(value);
}
