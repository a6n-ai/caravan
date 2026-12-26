import { FormError } from "@foundry/ui/admin/form-error";
import { Button } from "@foundry/ui/button";
import { useEffect, useRef, useState } from "react";
import { importDeliveriesFn } from "../../../console/deliveries.fns";
import { IMPORT_BATCH, chunk } from "../../../shared/csv-import";
import type { Refusal } from "../../../shared/import";
import { errorText } from "../../lib/error-text";
import type { Checked } from "./preview-step";
import { byRow, count } from "./prepare";
import { RefusedList } from "./refused-list";

type Totals = { saved: number; unchanged: number; refused: Refusal[]; ignored: string[]; days: string[] };

/** Saves the checked rows in batches, then tells what happened; `lock` keeps the dialog open while rows are in flight. */
export function ResultStep({ checked, lock, report, onClose }: { checked: Checked; lock: (locked: boolean) => void; report: (days: string[]) => void; onClose: () => void }) {
  const [sent, setSent] = useState(0);
  const [done, setDone] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [totals, setTotals] = useState<Totals>({ saved: 0, unchanged: 0, refused: checked.refused, ignored: [], days: [] });
  const started = useRef(false);

  useEffect(() => {
    if (started.current) return;
    started.current = true;
    lock(true);
    (async () => {
      const t: Totals = { saved: 0, unchanged: 0, refused: [...checked.refused], ignored: [], days: [] };
      const days = new Set<string>();
      const finish = () => {
        t.days = [...days].sort();
        t.refused.sort(byRow);
        setTotals({ ...t });
        report(t.days);
      };
      try {
        let sentSoFar = 0;
        for (const batch of chunk(checked.rows, IMPORT_BATCH)) {
          const answer = await importDeliveriesFn({ data: { rows: batch.map(({ row, delivery }) => ({ row, delivery })) } });
          t.saved += answer.saved;
          t.unchanged += answer.unchanged;
          t.refused.push(...answer.refused);
          for (const label of answer.ignored) if (!t.ignored.includes(label)) t.ignored.push(label);
          const bad = new Set(answer.refused.map((r) => r.row));
          for (const r of batch) if (!bad.has(r.row) && typeof r.delivery.date === "string") days.add(r.delivery.date);
          setSent((sentSoFar += batch.length));
        }
      } catch (err) {
        setError(errorText(err));
      }
      finish();
      setDone(true);
    })().finally(() => lock(false));
  }, [checked, lock, report]);

  const { days } = totals;
  return (
    <div className="grid gap-3">
      {!done ? <p role="status" className="text-sm text-muted-foreground">{`Importing ${count(sent)} of ${count(checked.rows.length)}`}</p> : null}
      {error ? (
        <>
          <FormError error={error} />
          <p className="text-sm">Some rows may already be saved. Import the file again: rows already saved are not added twice.</p>
        </>
      ) : null}
      {done ? (
        <>
          <div role="status">
            <dl className="grid grid-cols-3 gap-3 text-sm">
              {([["Saved", totals.saved], ["Unchanged", totals.unchanged], ["Refused", totals.refused.length]] as const).map(([name, n]) => (
                <div key={name} className="rounded-md border px-3 py-2">
                  <dt className="text-xs text-muted-foreground">{name}</dt>
                  <dd className="text-lg font-medium">{count(n)}</dd>
                </div>
              ))}
            </dl>
          </div>
          {days.length ? <p className="text-sm">{`Dates in the file: ${days.length === 1 ? days[0] : `${days[0]} to ${days[days.length - 1]}`}`}</p> : null}
          {totals.ignored.length ? <p className="text-sm text-muted-foreground">{`Not kept, because your fields no longer use them: ${totals.ignored.join(", ")}.`}</p> : null}
          <RefusedList refused={totals.refused} />
          <div className="flex justify-end">
            <Button onClick={onClose}>Done</Button>
          </div>
        </>
      ) : null}
    </div>
  );
}
