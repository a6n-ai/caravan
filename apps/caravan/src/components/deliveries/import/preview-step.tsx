import { LoadFailed } from "@foundry/ui/load-failed";
import { Button } from "@foundry/ui/button";
import { useEffect, useMemo, useRef, useState } from "react";
import { checkImportFn } from "../../../console/deliveries.fns";
import { IMPORT_BATCH, chunk, type DateFormat, type Mapped, type Mapping, type Target } from "../../../shared/csv-import";
import type { Refusal } from "../../../shared/import";
import { errorText } from "../../lib/error-text";
import { RefusedList } from "./refused-list";
import { byRow, count, prepare, type Table } from "./prepare";

export type Checked = { rows: Mapped[]; refused: Refusal[]; moves: number };

function valueOf(delivery: Mapped["delivery"], key: string): string {
  let value: unknown = delivery;
  for (const part of key.split(".")) value = value && typeof value === "object" ? (value as Record<string, unknown>)[part] : undefined;
  if (typeof value === "boolean") return value ? "Yes" : "No";
  return value === undefined || value === null ? "" : String(value);
}

/** Asks the server which rows it would take, without saving anything, and shows what the import will do. */
export function PreviewStep({
  table,
  targets,
  mapping,
  format,
  decimalComma,
  onBack,
  onImport,
}: {
  table: Table;
  targets: Target[];
  mapping: Mapping;
  format: DateFormat | null;
  decimalComma: boolean;
  onBack: () => void;
  onImport: (checked: Checked) => void;
}) {
  const prepared = useMemo(() => prepare(table, mapping, targets, format, decimalComma), [table, mapping, targets, format, decimalComma]);
  const [checked, setChecked] = useState<Checked | null>(null);
  const [progress, setProgress] = useState(0);
  const [error, setError] = useState<string | null>(null);
  const started = useRef(false);

  useEffect(() => {
    if (started.current) return;
    started.current = true;
    let cancelled = false;
    (async () => {
      const refused: Refusal[] = [...prepared.local];
      let done = 0;
      let moves = 0;
      for (const batch of chunk(prepared.ready, IMPORT_BATCH)) {
        const answer = await checkImportFn({ data: { rows: batch.map(({ row, delivery }) => ({ row, delivery })) } });
        if (cancelled) return;
        refused.push(...answer.refused);
        moves += answer.moves;
        setProgress((done += batch.length));
      }
      const bad = new Set(refused.map((r) => r.row));
      setChecked({ rows: prepared.ready.filter((r) => !bad.has(r.row)), refused: refused.sort(byRow), moves });
    })().catch((err) => !cancelled && setError(errorText(err)));
    return () => {
      // Back (or a simulated unmount) ends this loop; resetting `started` lets the next mount begin its own.
      cancelled = true;
      started.current = false;
    };
  }, [prepared]);

  const keys = [...new Set(mapping.filter((k): k is string => k !== null))];
  const label = (key: string) => targets.find((t) => t.key === key)?.label ?? key;

  return (
    <div className="grid gap-3">
      {!checked && !error ? <p role="status" className="text-sm text-muted-foreground">{`Checking ${count(progress)} of ${count(prepared.ready.length)}`}</p> : null}
      {error ? <LoadFailed message={error} /> : null}
      {checked ? (
        <>
          <div className="grid gap-1 text-sm">
            <p className="font-medium">{`${count(checked.rows.length)} ${checked.rows.length === 1 ? "delivery" : "deliveries"} ready`}</p>
            <p>{`${count(checked.refused.length)} that cannot be imported`}</p>
            {prepared.sameOrderNumber > 0 ? <p>{`${count(prepared.sameOrderNumber)} rows share an order number with a later row; the last one is used`}</p> : null}
            {prepared.identical > 0 ? <p>{`${count(prepared.identical)} rows repeat an earlier row and are counted once`}</p> : null}
          </div>
          {!mapping.includes("orderRef") ? (
            <p className="text-sm text-muted-foreground">Without an order number, a row you correct in the file and import again is added as a new delivery. Match an order number to update it instead.</p>
          ) : null}
          <p className="text-sm text-muted-foreground">Rows already imported from this file are left alone. With an order number, a row the file has changed replaces what is stored, including changes made by hand.</p>
          {checked.moves > 0 ? (
            <p className="text-sm">{`${count(checked.moves)} ${checked.moves === 1 ? "row uses an order number that is" : "rows use an order number that is"} already here on another day. Importing moves ${checked.moves === 1 ? "that delivery" : "those deliveries"} to the day in the file.`}</p>
          ) : null}
          {checked.rows.length ? (
            <div className="overflow-x-auto rounded-md border">
              <table className="w-full min-w-max text-left text-sm">
                <thead className="bg-muted/50 text-xs text-muted-foreground">
                  <tr>
                    <th className="px-3 py-2 font-medium">Row</th>
                    {keys.map((k) => (
                      <th key={k} className="px-3 py-2 font-medium">{label(k)}</th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {checked.rows.slice(0, 5).map((r) => (
                    <tr key={r.row} className="border-t">
                      <td className="px-3 py-2 text-muted-foreground">{r.row}</td>
                      {keys.map((k) => (
                        <td key={k} className="max-w-56 truncate px-3 py-2">{valueOf(r.delivery, k)}</td>
                      ))}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ) : null}
          <RefusedList refused={checked.refused} />
        </>
      ) : null}
      <div className="flex justify-between">
        <Button variant="outline" onClick={onBack}>
          Back
        </Button>
        <Button disabled={!checked || checked.rows.length === 0} onClick={() => checked && onImport(checked)}>
          Import
        </Button>
      </div>
    </div>
  );
}
