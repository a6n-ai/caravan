import { dedupeRows, mapRow, type DateFormat, type Mapping, type Target } from "../../../shared/csv-import";
import type { tableOf } from "../../../shared/csv";
import type { Refusal } from "../../../shared/import";

export type Table = ReturnType<typeof tableOf>;

/** Maps the whole file, drops repeats, then splits what can go to the server from what is refused here. */
export function prepare(table: Table, mapping: Mapping, targets: Target[], format: DateFormat | null, decimalComma: boolean) {
  const mapped = table.data.map((r) => mapRow(r, mapping, targets, { format, decimalComma }));
  const { kept, sameOrderNumber, identical } = dedupeRows(mapped);
  const ready = kept.filter((r) => !r.problems.length);
  const local: Refusal[] = kept.filter((r) => r.problems.length).map((r) => ({ row: r.row, error: [...new Set(r.problems)].join("; ") }));
  return { ready, local, sameOrderNumber, identical };
}

export const byRow = (a: { row: number }, b: { row: number }) => a.row - b.row;
export const count = (n: number) => n.toLocaleString("en-US");
