import type { Refusal } from "../../../shared/import";
import { count } from "./prepare";

const SHOWN = 20;

/** The first rows that cannot be imported, by row and reason; the reasons never repeat what was in the file. */
export function RefusedList({ refused }: { refused: Refusal[] }) {
  if (!refused.length) return null;
  return (
    <ul className="grid gap-1 text-sm">
      {refused.slice(0, SHOWN).map((r) => (
        <li key={r.row}>{`Row ${r.row}: ${r.error}`}</li>
      ))}
      {refused.length > SHOWN ? <li className="text-muted-foreground">{`and ${count(refused.length - SHOWN)} more`}</li> : null}
    </ul>
  );
}
