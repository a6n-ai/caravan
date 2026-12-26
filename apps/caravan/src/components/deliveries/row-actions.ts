import type { RowAction } from "@foundry/ui/admin/row-menu";
import type { DeliveryRow } from "../../shared/console";

export type RowHandlers = {
  edit: (r: DeliveryRow) => void;
  remove: (r: DeliveryRow) => void;
  place: (r: DeliveryRow) => void;
  lookAgain: (r: DeliveryRow) => void;
};

// The one list of what staff can do to a delivery: the table's row menu and the map's pin card both read it, so no action lives in only one view.
export const rowActions = (r: DeliveryRow, canWrite: boolean, h: RowHandlers): RowAction[] =>
  canWrite
    ? [
        { label: "Edit", hidden: r.from === "app", onSelect: () => h.edit(r) },
        { label: "Remove", destructive: true, hidden: r.from === "app", onSelect: () => h.remove(r) },
        { label: "Place the pin", onSelect: () => h.place(r) },
        { label: "Look it up again", hidden: r.pin !== "not_found", onSelect: () => h.lookAgain(r) },
      ]
    : [];
