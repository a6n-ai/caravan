import { Button } from "@foundry/ui/button";
import { Label } from "@foundry/ui/label";
import { Textarea } from "@foundry/ui/textarea";
import { showError, toast } from "@foundry/ui/toast";
import { useId, useState } from "react";
import { addDriversFn } from "../../console/drivers.fns";
import { MAX_DRIVER_TEXT, parseDriverLines } from "../../shared/driver";
import { useSubmit } from "../lib/use-submit";

/** Adds drivers who have no login, one per line; a mistake in the list is shown line by line before anything is sent. */
export function AddDriversForm({ done }: { done: () => void }) {
  const id = useId();
  const [problems, setProblems] = useState<string[]>([]);
  const { pending, onSubmit } = useSubmit(async (form) => {
    const text = String(form.get("drivers"));
    const parsed = parseDriverLines(text);
    setProblems(parsed.ok ? [] : parsed.problems);
    // The lines to fix stay listed under the field once the toast is gone.
    if (!parsed.ok) return showError(parsed.problems[0]);
    const { added } = await addDriversFn({ data: { text } });
    toast.success(`Added ${added} ${added === 1 ? "driver" : "drivers"}`);
    done();
  });
  return (
    <form method="post" onSubmit={onSubmit} className="grid gap-3">
      <div className="grid gap-1.5">
        <Label htmlFor={id}>One driver per line</Label>
        <Textarea id={id} name="drivers" className="min-h-44" maxLength={MAX_DRIVER_TEXT} aria-invalid={problems.length > 0} aria-describedby={problems.length ? `${id}-problems ${id}-help` : `${id}-help`} />
        <p id={`${id}-help`} className="text-xs text-muted-foreground">
          Write a name, then if you like a short code and a note, separated by commas. For example: Ada Stone, AS, Van 2. Names cannot hold a comma.
        </p>
      </div>
      {problems.length ? (
        <ul id={`${id}-problems`} className="grid gap-1 text-sm text-destructive">
          {problems.map((problem) => (
            <li key={problem}>{problem}</li>
          ))}
        </ul>
      ) : null}
      <div className="flex justify-end">
        <Button type="submit" disabled={pending}>
          Save
        </Button>
      </div>
    </form>
  );
}
