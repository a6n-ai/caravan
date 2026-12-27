import { Button } from "@foundry/ui/button";
import { Field } from "./field";
import { useSubmit } from "./lib/use-submit";

export function TeamNameForm({ initial, label, save }: { initial?: string; label: string; save: (name: string) => Promise<void> }) {
  const { pending, onSubmit } = useSubmit((form) => save(String(form.get("name")).trim()));
  return (
    <form method="post" onSubmit={onSubmit} className="grid gap-3">
      <Field label="Team name" name="name" required maxLength={64} defaultValue={initial} />
      <div className="flex justify-end">
        <Button type="submit" disabled={pending}>
          {label}
        </Button>
      </div>
    </form>
  );
}
