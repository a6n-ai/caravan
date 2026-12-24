import { FormError } from "@foundry/ui/admin/form-error";
import { Button } from "@foundry/ui/button";
import { Label } from "@foundry/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@foundry/ui/select";
import { useId, useState } from "react";
import type { PlanDriver, PlanRouteRow } from "../../shared/console";
import { useSubmit } from "../lib/use-submit";

/** Picks the driver, and for a move the place on that driver's route. Without `routes` there is no place to pick: the stop goes to the end. */
export function DriverChoiceForm({
  drivers,
  routes,
  submitLabel,
  save,
  done,
}: {
  drivers: PlanDriver[];
  routes?: PlanRouteRow[];
  submitLabel: string;
  save: (driverId: string, position: number) => Promise<void>;
  done: () => void;
}) {
  const driverId = useId();
  const placeId = useId();
  const [driver, setDriver] = useState("");
  // null means the end of the route, whatever its length is by the time it is saved.
  const [place, setPlace] = useState<number | null>(null);
  const length = routes?.find((r) => r.driver.driverId === driver)?.stops.length ?? 0;
  const { pending, error, onSubmit } = useSubmit(async () => {
    if (!driver) return "Choose a driver";
    await save(driver, place === null || place > length ? length : place);
    done();
  });
  if (drivers.length === 0) return <p className="text-sm text-muted-foreground">There is no other active driver to choose.</p>;
  const placeText = (i: number) => (i === 0 ? "At the start" : i === length ? `At the end, after stop ${i}` : `After stop ${i}`);
  const shown = place === null || place > length ? length : place;
  return (
    <form method="post" onSubmit={onSubmit} className="grid gap-3">
      <div className="grid gap-1.5">
        <Label htmlFor={driverId}>Driver</Label>
        <Select
          value={driver}
          onValueChange={(next) => {
            setDriver(next);
            setPlace(null);
          }}
        >
          <SelectTrigger id={driverId} className="w-full">
            <SelectValue placeholder="Choose a driver">{drivers.find((d) => d.driverId === driver)?.label}</SelectValue>
          </SelectTrigger>
          <SelectContent>
            {drivers.map((d) => (
              <SelectItem key={d.driverId} value={d.driverId}>
                {d.label}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </div>
      {routes && driver ? (
        <div className="grid gap-1.5">
          <Label htmlFor={placeId}>Place on the route</Label>
          <Select value={String(shown)} onValueChange={(next) => setPlace(Number(next))}>
            <SelectTrigger id={placeId} className="w-full">
              <SelectValue>{placeText(shown)}</SelectValue>
            </SelectTrigger>
            <SelectContent>
              {Array.from({ length: length + 1 }, (_, i) => (
                <SelectItem key={i} value={String(i)}>
                  {placeText(i)}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
      ) : null}
      <FormError error={error} />
      <div className="flex justify-end">
        <Button type="submit" disabled={pending}>
          {pending ? `${submitLabel}…` : submitLabel}
        </Button>
      </div>
    </form>
  );
}
