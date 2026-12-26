import { FormError } from "@foundry/ui/admin/form-error";
import { Button } from "@foundry/ui/button";
import { fixAddressFn } from "../../console/deliveries.fns";
import type { DeliveryRow } from "../../shared/console";
import { Field } from "../field";
import { useSubmit } from "../lib/use-submit";

export function FixAddress({ row, saved }: { row: DeliveryRow; saved: () => void }) {
  const { pending, error, onSubmit } = useSubmit(async (form) => {
    const lat = Number(form.get("lat"));
    const lng = Number(form.get("lng"));
    if (!Number.isFinite(lat) || !Number.isFinite(lng)) return "Enter the latitude and the longitude as numbers.";
    await fixAddressFn({ data: { externalId: row.externalId, lat, lng } });
    saved();
  });
  return (
    <form method="post" onSubmit={onSubmit} className="grid gap-3">
      <p className="text-sm break-words">{row.address}</p>
      <div className="grid grid-cols-2 gap-3">
        <Field label="Latitude" name="lat" type="number" step="any" inputMode="decimal" required />
        <Field label="Longitude" name="lng" type="number" step="any" inputMode="decimal" required />
      </div>
      <p className="text-sm text-muted-foreground">This fixes every delivery to this address.</p>
      <FormError error={error} />
      <div className="flex justify-end">
        <Button type="submit" disabled={pending}>
          Place the pin
        </Button>
      </div>
    </form>
  );
}
