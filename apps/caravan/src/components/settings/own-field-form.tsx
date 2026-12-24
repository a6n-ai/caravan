import { FormError } from "@foundry/ui/admin/form-error";
import { Button } from "@foundry/ui/button";
import { Input } from "@foundry/ui/input";
import { Label } from "@foundry/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@foundry/ui/select";
import { Switch } from "@foundry/ui/switch";
import { useState } from "react";
import type { FieldType, OwnField } from "../../shared/delivery-fields";
import { Field } from "../field";
import { useSubmit } from "../lib/use-submit";

export const TYPE_LABEL: Record<FieldType, string> = {
  text: "Text",
  longText: "Long text",
  number: "Number",
  date: "Date",
  yesNo: "Yes or no",
  choice: "One choice",
};

const BLANK: OwnField = { key: "", label: "", type: "text", required: false, driverSees: false, retired: false, choices: [] };

// "Gate code" becomes "gateCode"; staff can still change it until the field is saved.
const keyFrom = (label: string) => {
  const words = label.toLowerCase().replace(/[^a-z0-9]+/g, " ").trim().split(" ").filter(Boolean);
  const key = words.map((w, i) => (i ? w[0].toUpperCase() + w.slice(1) : w)).join("");
  return (/^[a-z]/.test(key) ? key : key ? `f${key}` : "").slice(0, 40);
};

/** `saved` is this field as last saved, if it was: its key and type then stay, and its choices can only be retired. */
export function OwnFieldForm({ initial, saved, apply, done }: { initial: OwnField | null; saved: OwnField | undefined; apply: (field: OwnField) => string | null; done: () => void }) {
  const start = initial ?? BLANK;
  const [label, setLabel] = useState(start.label);
  const [key, setKey] = useState(start.key);
  const [keyTouched, setKeyTouched] = useState(initial !== null);
  const [type, setType] = useState<FieldType>(start.type);
  const [required, setRequired] = useState(start.required);
  const [driverSees, setDriverSees] = useState(start.driverSees);
  const [choices, setChoices] = useState(start.choices);
  const [added, setAdded] = useState("");

  const { pending, error, onSubmit } = useSubmit(async () => {
    const problem = apply({ key, label: label.trim(), type, required, driverSees, retired: start.retired, choices: type === "choice" ? choices : [] });
    if (!problem) done();
    return problem;
  });

  const addChoice = () => {
    const value = added.trim();
    if (!value) return;
    setChoices([...choices, { value, retired: false }]);
    setAdded("");
  };
  const isSaved = (value: string) => saved?.choices.some((c) => c.value === value) ?? false;

  return (
    <form method="post" onSubmit={onSubmit} className="grid gap-3">
      <Field
        label="Label"
        value={label}
        maxLength={200}
        required
        onChange={(e) => {
          setLabel(e.target.value);
          if (!keyTouched) setKey(keyFrom(e.target.value));
        }}
      />
      {saved ? (
        <p className="text-sm text-muted-foreground">
          Key <code>{saved.key}</code> and kind of field ({TYPE_LABEL[saved.type]}) cannot change after saving.
        </p>
      ) : (
        <>
          <Field
            label="Key (the name apps send it under; cannot change after saving)"
            value={key}
            maxLength={40}
            required
            onChange={(e) => {
              setKey(e.target.value);
              setKeyTouched(true);
            }}
          />
          <div className="grid gap-1.5">
            <Label>Kind of field</Label>
            <Select value={type} onValueChange={(next) => setType(next as FieldType)}>
              <SelectTrigger aria-label="Kind of field">
                <SelectValue>{TYPE_LABEL[type]}</SelectValue>
              </SelectTrigger>
              <SelectContent>
                {(Object.keys(TYPE_LABEL) as FieldType[]).map((t) => (
                  <SelectItem key={t} value={t}>
                    {TYPE_LABEL[t]}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
        </>
      )}
      {type === "choice" ? (
        <div className="grid gap-2">
          <Label>Choices</Label>
          {choices.length ? (
            <ul className="grid gap-1">
              {choices.map((c, i) => (
                <li key={c.value} className="flex items-center justify-between gap-2 text-sm">
                  <span className={c.retired ? "text-muted-foreground line-through" : undefined}>{c.value}</span>
                  {c.retired ? (
                    <span className="text-xs text-muted-foreground">Retired</span>
                  ) : (
                    <Button
                      type="button"
                      variant="ghost"
                      onClick={() => setChoices(isSaved(c.value) ? choices.map((o, j) => (j === i ? { ...o, retired: true } : o)) : choices.filter((_, j) => j !== i))}
                    >
                      {isSaved(c.value) ? "Retire" : "Remove"}
                    </Button>
                  )}
                </li>
              ))}
            </ul>
          ) : (
            <p className="text-sm text-muted-foreground">No choices yet.</p>
          )}
          <div className="flex gap-2">
            <Input
              aria-label="New choice"
              placeholder="Add a choice"
              maxLength={200}
              value={added}
              onChange={(e) => setAdded(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter") {
                  e.preventDefault();
                  addChoice();
                }
              }}
            />
            <Button type="button" variant="outline" onClick={addChoice}>
              Add
            </Button>
          </div>
        </div>
      ) : null}
      <Label className="flex items-center gap-2">
        <Switch checked={required} onCheckedChange={setRequired} />
        Required
      </Label>
      <Label className="flex items-center gap-2">
        <Switch checked={driverSees} onCheckedChange={setDriverSees} />
        Drivers see this
      </Label>
      <FormError error={error} />
      <div className="flex justify-end">
        <Button type="submit" disabled={pending}>
          {initial ? "Save field" : "Add field"}
        </Button>
      </div>
    </form>
  );
}
