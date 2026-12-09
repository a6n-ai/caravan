import { FormError } from "@foundry/console/form-error";
import { Button } from "@foundry/ui/button";
import { Label } from "@foundry/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@foundry/ui/select";
import { Switch } from "@foundry/ui/switch";
import { Textarea } from "@foundry/ui/textarea";
import { useEffect, useState, type ComponentProps } from "react";
import { addDeliveryFn, getDeliveryForm } from "../../console/deliveries.fns";
import type { DeliveryForm } from "../../shared/console";
import { BUILT_IN_LABEL, BY_HAND, plainError, type BuiltIn, type OwnField } from "../../shared/delivery-fields";
import { Field } from "../field";
import { errorText } from "../lib/error-text";
import { useSubmit } from "../lib/use-submit";

const NEEDS_A_STRUCTURE: readonly BuiltIn[] = ["brand", "window", "load"];
const TEXT_INPUT: Partial<Record<BuiltIn, { type?: string; inputMode?: "tel" | "email" }>> = {
  phone: { type: "tel", inputMode: "tel" },
  email: { type: "email", inputMode: "email" },
};
const mark = (label: string, required: boolean) => (required ? `${label} (required)` : label);

/** Asks for what the organization's fields keep, then adds the delivery; `saved` gets the day it was added on. */
export function HandDeliveryForm({ date, saved }: { date: string; saved: (date: string) => void }) {
  const [form, setForm] = useState<DeliveryForm | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  useEffect(() => {
    let current = true;
    getDeliveryForm().then(
      (f) => current && setForm(f),
      (err) => current && setLoadError(errorText(err)),
    );
    return () => {
      current = false;
    };
  }, []);

  if (loadError) return <FormError error={loadError} />;
  if (!form) return <p role="status" className="text-sm text-muted-foreground">Loading the form.</p>;
  const blocking = NEEDS_A_STRUCTURE.filter((k) => form.builtIn[k] === "required");
  if (blocking.length) {
    return <p className="text-sm">Adding by hand is not possible while {blocking.map((k) => BUILT_IN_LABEL[k]).join(" and ")} is required.</p>;
  }
  return <Entries form={form} date={date} saved={saved} />;
}

function Entries({ form, date, saved }: { form: DeliveryForm; date: string; saved: (date: string) => void }) {
  const [choices, setChoices] = useState<Record<string, string>>({});
  const [flags, setFlags] = useState<Record<string, boolean>>({});
  const shown = BY_HAND.filter((k) => form.builtIn[k] !== "off");

  const { pending, error, onSubmit } = useSubmit(async (data) => {
    const text = (name: string) => String(data.get(name) ?? "").trim();
    const day = text("date");
    if (!day) return "Date: required";
    if (!text("address.line")) return "Address line: required";

    const address: Record<string, string> = { line: text("address.line") };
    const body: Record<string, unknown> = { date: day, address };
    for (const key of shown) {
      const value = text(key);
      if (!value) continue;
      if (key.startsWith("address.")) address[key.slice(8)] = value;
      else body[key] = key === "serviceMinutes" ? Number(value) : value;
    }
    const fields: Record<string, string | number | boolean> = {};
    for (const f of form.own) {
      const name = `fields.${f.key}`;
      if (f.type === "yesNo") {
        if (flags[f.key] || f.required) fields[f.key] = flags[f.key] ?? false;
      } else if (f.type === "choice") {
        if (choices[f.key]) fields[f.key] = choices[f.key];
      } else if (text(name)) {
        fields[f.key] = f.type === "number" ? Number(text(name)) : text(name);
      }
    }
    body.fields = fields;

    try {
      await addDeliveryFn({ data: body });
    } catch (err) {
      return plainError(errorText(err), form);
    }
    saved(day);
  });

  return (
    <form method="post" noValidate onSubmit={onSubmit} className="grid gap-3">
      <div className="grid max-h-[calc(100dvh-14rem)] gap-3 overflow-y-auto px-0.5 py-0.5">
        <Field label={mark("Date", true)} name="date" type="date" defaultValue={date} required />
        <Field label={mark("Address line", true)} name="address.line" maxLength={200} autoComplete="off" required />
        {shown.map((key) => <BuiltInInput key={key} name={key} required={form.builtIn[key] === "required"} />)}
        {form.own.map((f) => (
          <OwnInput
            key={f.key}
            field={f}
            choice={choices[f.key] ?? ""}
            flag={flags[f.key] ?? false}
            onChoice={(v) => setChoices({ ...choices, [f.key]: v })}
            onFlag={(v) => setFlags({ ...flags, [f.key]: v })}
          />
        ))}
      </div>
      <FormError error={error} />
      <Button type="submit" disabled={pending}>
        Add delivery
      </Button>
    </form>
  );
}

function BuiltInInput({ name, required }: { name: BuiltIn; required: boolean }) {
  const label = mark(BUILT_IN_LABEL[name], required);
  if (name === "notes") return <TextBlock label={label} name={name} required={required} maxLength={2000} />;
  if (name === "serviceMinutes") return <Field label={label} name={name} type="number" inputMode="numeric" min={1} max={240} step={1} required={required} />;
  return <Field label={label} name={name} maxLength={200} {...TEXT_INPUT[name]} required={required} />;
}

function TextBlock({ label, ...area }: { label: string } & ComponentProps<typeof Textarea>) {
  const id = `area-${area.name}`;
  return (
    <div className="grid gap-1.5">
      <Label htmlFor={id}>{label}</Label>
      <Textarea id={id} {...area} />
    </div>
  );
}

function OwnInput({ field, choice, flag, onChoice, onFlag }: { field: OwnField; choice: string; flag: boolean; onChoice: (v: string) => void; onFlag: (v: boolean) => void }) {
  const label = mark(field.label, field.required);
  const name = `fields.${field.key}`;
  switch (field.type) {
    case "longText":
      return <TextBlock label={label} name={name} required={field.required} maxLength={2000} />;
    case "number":
      return <Field label={label} name={name} type="number" inputMode="decimal" step="any" required={field.required} />;
    case "date":
      return <Field label={label} name={name} type="date" required={field.required} />;
    case "yesNo":
      return (
        <Label className="flex items-center gap-2">
          <Switch checked={flag} onCheckedChange={onFlag} />
          {label}
        </Label>
      );
    case "choice":
      return (
        <div className="grid gap-1.5">
          <Label>{label}</Label>
          <Select value={choice} onValueChange={onChoice}>
            <SelectTrigger aria-label={label} className="w-full">
              <SelectValue placeholder="Choose one" />
            </SelectTrigger>
            <SelectContent>
              {field.choices.map((c) => (
                <SelectItem key={c.value} value={c.value}>
                  {c.value}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
      );
    default:
      return <Field label={label} name={name} maxLength={200} required={field.required} />;
  }
}
