import type { RowAction } from "@foundry/ui/admin/row-menu";
import { Button } from "@foundry/ui/button";
import type { DeliveryRow } from "../../shared/console";
import { pinText } from "../../shared/delivery-view";

export function PinCard({ row, actions }: { row: DeliveryRow; actions: RowAction[] }) {
  // Same order as the row menu: the destructive action comes last.
  const shown = actions.filter((a) => !a.hidden).sort((a, b) => Number(!!a.destructive) - Number(!!b.destructive));
  return (
    <section aria-label="Selected delivery" className="grid gap-2 rounded-lg border p-4">
      <div className="min-w-0">
        <p className="font-medium break-words">{row.name}</p>
        <p className="text-sm break-words text-muted-foreground">{row.address}</p>
        <p className="text-sm text-muted-foreground">Pin: {pinText(row)}</p>
        {row.driver ? <p className="text-sm text-muted-foreground">Driver: {row.driver}</p> : null}
      </div>
      {shown.length ? (
        <div className="flex flex-wrap gap-2">
          {shown.map((a) => (
            <Button key={a.label} variant={a.destructive ? "destructive" : "outline"} size="sm" onClick={a.onSelect}>
              {a.label}
            </Button>
          ))}
        </div>
      ) : null}
    </section>
  );
}
