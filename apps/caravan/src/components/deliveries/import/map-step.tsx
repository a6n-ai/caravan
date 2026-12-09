import { Button } from "@foundry/ui/button";
import { Label } from "@foundry/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@foundry/ui/select";
import { useMemo } from "react";
import { missingRequired, needsDateFormat, type DateFormat, type Mapping, type Target } from "../../../shared/csv-import";
import type { Table } from "./prepare";

const SKIP = "__skip__";
const FORMATS: { value: DateFormat; label: string }[] = [
  { value: "ymd", label: "Year-month-day (2026-12-31)" },
  { value: "dmy", label: "Day-month-year (31-12-2026)" },
  { value: "mdy", label: "Month-day-year (12-31-2026)" },
];

const firstValue = (table: Table, column: number) => table.data.map((r) => (r.cells[column] ?? "").trim()).find((c) => c !== "") ?? "";

/** Lets staff match each column of the file to a field; a field can go to one column only. */
export function MapStep({
  table,
  targets,
  mapping,
  format,
  onMapping,
  onFormat,
  onBack,
  onContinue,
}: {
  table: Table;
  targets: Target[];
  mapping: Mapping;
  format: DateFormat | null;
  onMapping: (m: Mapping) => void;
  onFormat: (f: DateFormat) => void;
  onBack: () => void;
  onContinue: () => void;
}) {
  const firsts = useMemo(() => table.headers.map((_, i) => firstValue(table, i)), [table]);
  const missing = missingRequired(mapping, targets);
  const dated = needsDateFormat(mapping, targets);
  const dateColumn = mapping.findIndex((k) => targets.some((t) => t.kind === "date" && t.key === k));
  const choose = (column: number, value: string) => onMapping(mapping.map((k, i) => (i === column ? (value === SKIP ? null : value) : k === value ? null : k)));
  const ready = missing.length === 0 && (!dated || format !== null);

  return (
    <div className="grid gap-3">
      <p className="rounded-md bg-muted px-3 py-2 text-sm text-muted-foreground">
        If your file has an order number, match it. Importing the file again then updates those deliveries instead of adding them twice.
      </p>
      <div className="overflow-x-auto rounded-md border">
        <table className="w-full min-w-[34rem] text-left text-sm">
          <thead className="bg-muted/50 text-xs text-muted-foreground">
            <tr>
              <th className="px-3 py-2 font-medium">Column in the file</th>
              <th className="px-3 py-2 font-medium">First value</th>
              <th className="px-3 py-2 font-medium">Goes to</th>
            </tr>
          </thead>
          <tbody>
            {table.headers.map((header, i) => (
              <tr key={i} className="border-t">
                <td className="max-w-48 break-words px-3 py-2">{header}</td>
                <td className="max-w-48 break-words px-3 py-2 text-muted-foreground">{firsts[i]}</td>
                <td className="px-3 py-2">
                  <Select value={mapping[i] ?? SKIP} onValueChange={(v) => choose(i, v)}>
                    <SelectTrigger aria-label={`Where "${header}" goes`} className="w-52">
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value={SKIP}>Skip</SelectItem>
                      {targets.map((t) => (
                        <SelectItem key={t.key} value={t.key}>
                          {t.required ? `${t.label} (required)` : t.label}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <p className="text-xs text-muted-foreground">Each field goes to one column. Choosing it again moves it.</p>
      {missing.length ? <p className="text-sm">{`Still to match: ${missing.join(", ")}`}</p> : null}
      {dated ? (
        <div className="grid gap-1.5 sm:max-w-sm">
          <Label htmlFor="import-date-format">Dates in this file are written</Label>
          <Select value={format ?? ""} onValueChange={(v) => onFormat(v as DateFormat)}>
            <SelectTrigger id="import-date-format" className="w-full">
              <SelectValue placeholder="Choose one" />
            </SelectTrigger>
            <SelectContent>
              {FORMATS.map((f) => (
                <SelectItem key={f.value} value={f.value}>
                  {f.label}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
          {dateColumn >= 0 ? <p className="text-xs text-muted-foreground">{`For example, the file has ${firsts[dateColumn]}`}</p> : null}
        </div>
      ) : null}
      <div className="flex justify-between">
        <Button variant="outline" onClick={onBack}>
          Back
        </Button>
        <Button disabled={!ready} onClick={onContinue}>
          Continue
        </Button>
      </div>
    </div>
  );
}
