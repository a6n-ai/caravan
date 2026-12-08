import { Input } from "@foundry/ui/input";
import { Label } from "@foundry/ui/label";
import { useId, type ComponentProps } from "react";

export function Field({ label, ...input }: { label: string } & ComponentProps<typeof Input>) {
  const id = useId();
  return (
    <div className="grid gap-1.5">
      <Label htmlFor={id}>{label}</Label>
      <Input id={id} {...input} />
    </div>
  );
}
