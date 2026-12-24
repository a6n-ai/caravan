import { FormError } from "@foundry/ui/admin/form-error";
import { Button } from "@foundry/ui/button";
import { Label } from "@foundry/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@foundry/ui/select";
import { toast } from "@foundry/ui/toast";
import { useId, useState } from "react";
import { linkDriverFn } from "../../console/drivers.fns";
import type { RosterRow } from "../../shared/console";
import { linkChoices } from "../../shared/driver-rows";
import { useSubmit } from "../lib/use-submit";

/** Links a driver added by name to a signed-in driver who is not set up yet; the two become one row. */
export function LinkDriverForm({ driver, drivers, done }: { driver: RosterRow; drivers: RosterRow[]; done: () => void }) {
  const id = useId();
  const choices = linkChoices(drivers);
  const [userId, setUserId] = useState("");
  const { pending, error, onSubmit } = useSubmit(async () => {
    if (!userId) return "Choose a person";
    await linkDriverFn({ data: { pendingId: driver.userId, userId } });
    toast.success("Driver linked");
    done();
  });
  if (choices.length === 0) return <p className="text-sm text-muted-foreground">Add the person with Add driver first, then link them here.</p>;
  return (
    <form method="post" onSubmit={onSubmit} className="grid gap-3">
      <div className="grid gap-1.5">
        <Label htmlFor={id}>Person</Label>
        <Select value={userId} onValueChange={setUserId}>
          <SelectTrigger id={id} className="w-full">
            <SelectValue placeholder="Choose a person">{choices.find((c) => c.userId === userId)?.label}</SelectValue>
          </SelectTrigger>
          <SelectContent>
            {choices.map((c) => (
              <SelectItem key={c.userId} value={c.userId}>
                {c.label}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </div>
      <FormError error={error} />
      <div className="flex justify-end">
        <Button type="submit" disabled={pending}>
          Save
        </Button>
      </div>
    </form>
  );
}
