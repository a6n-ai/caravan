import { FormError } from "@foundry/ui/admin/form-error";
import { Input } from "@foundry/ui/input";
import { Label } from "@foundry/ui/label";
import { useState, type ChangeEvent } from "react";
import { MAX_FILE_BYTES, decodeCsvBytes, fileProblem, parseCsv, tableOf, type Separator } from "../../../shared/csv";
import { errorText } from "../../lib/error-text";
import type { Table } from "./prepare";

/** Reads the chosen file in the browser; a file with a problem is explained here and nothing moves on. */
export function ChooseStep({ chosen, onLoaded }: { chosen: string | null; onLoaded: (table: Table, separator: Separator, name: string) => void }) {
  const [error, setError] = useState<string | null>(null);

  async function choose(e: ChangeEvent<HTMLInputElement>) {
    const input = e.currentTarget;
    const file = input.files?.[0];
    if (!file) return;
    setError(null);
    try {
      // Size first, so a huge file is never read.
      if (file.size > MAX_FILE_BYTES) return fail(input, fileProblem(file.size, { headers: [], data: [] }));
      const parsed = parseCsv(decodeCsvBytes(await file.arrayBuffer()));
      if (!parsed.ok) return fail(input, parsed.error);
      const table = tableOf(parsed.rows);
      const problem = fileProblem(file.size, table);
      if (problem) return fail(input, problem);
      onLoaded(table, parsed.separator, file.name);
    } catch (err) {
      fail(input, errorText(err));
    }
  }

  function fail(input: HTMLInputElement, message: string | null) {
    setError(message);
    input.value = "";
  }

  return (
    <div className="grid gap-3">
      <div className="grid gap-1.5">
        <Label htmlFor="import-file">File</Label>
        <Input id="import-file" type="file" accept=".csv,.txt" onChange={choose} />
        {chosen ? <p className="text-sm">{`Chosen: ${chosen}. Choose a file again to replace it.`}</p> : null}
        <p className="text-xs text-muted-foreground">A file up to 1 MB and 2,000 rows. Its first row names the columns.</p>
      </div>
      <FormError error={error} />
    </div>
  );
}
