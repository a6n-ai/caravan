import { FormError } from "@foundry/ui/admin/form-error";
import { Button } from "@foundry/ui/button";
import { Input } from "@foundry/ui/input";
import { Label } from "@foundry/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@foundry/ui/select";
import { Textarea } from "@foundry/ui/textarea";
import { useEffect, useId, useState, type ComponentProps } from "react";
import { addDeliveryFn, editDeliveryFn, getDeliveryForm } from "../../console/deliveries.fns";
import type { DeliveryForm, EditableDelivery } from "../../shared/console";
import { BUILT_IN_LABEL, BY_HAND, TEXT_LIMIT, ownFieldValues, plainError, windowValue, type BuiltIn, type OwnField } from "../../shared/delivery-fields";
import { Field } from "../field";
import { errorText } from "../lib/error-text";
import { useSubmit } from "../lib/use-submit";

const TEXT_INPUT: Partial<Record<BuiltIn, { type?: string; inputMode?: "tel" | "email" }>> = {
  phone: { type: "tel", inputMode: "tel" },
  email: { type: "email", inputMode: "email" },
};
const NONE = "__none__";
const YES = "yes";
const NO = "no";
const mark = (label: string, required: boolean) => (required ? `${label} (required)` : label);

/** What a built-in field already holds, as the text its input starts with. */
function held(existing: EditableDelivery | undefined, key: BuiltIn): string | undefined {
  if (!existing) return undefined;
  const value = key.startsWith("address.") ? existing.address[key.slice(8) as "unit"] : existing[key as "name"];
  return value === null || value === undefined || typeof value === "object" ? undefined : String(value);
}

type Saved = (date: string, ignored: string[]) => void;

/** Asks for what the organization's fields keep, then adds the delivery, or with `existing` changes it; `saved` gets the day it is on and the fields left out. */
export function HandDeliveryForm({ date, saved, existing }: { date: string; saved: Saved; existing?: EditableDelivery }) {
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
  return <Entries key={existing?.externalId ?? "new"} form={form} date={date} saved={saved} existing={existing} />;
}

function Entries({ form, date, saved, existing }: { form: DeliveryForm; date: string; saved: Saved; existing?: EditableDelivery }) {
  const [choices, setChoices] = useState<Record<string, string>>(() =>
    Object.fromEntries(form.own.flatMap((f) => (f.type === "choice" && typeof existing?.fields[f.key] === "string" ? [[f.key, existing.fields[f.key] as string]] : []))),
  );
  // An entry only once answered: an unanswered yes or no is not a no.
  const [flags, setFlags] = useState<Record<string, boolean>>(() =>
    Object.fromEntries(form.own.flatMap((f) => (f.type === "yesNo" && typeof existing?.fields[f.key] === "boolean" ? [[f.key, existing.fields[f.key] as boolean]] : []))),
  );
  const shown = BY_HAND.filter((k) => form.builtIn[k] !== "off");

  const { pending, error, onSubmit } = useSubmit(async (data) => {
    const text = (name: string) => String(data.get(name) ?? "").trim();
    const day = text("date");
    if (!day) return "Date: required";
    if (!text("address.line")) return "Address line: required";

    const address: Record<string, string> = { line: text("address.line") };
    const body: Record<string, unknown> = { date: day, address };
    for (const key of shown) {
      if (key === "window") continue;
      const value = text(key);
      if (!value) continue;
      if (key.startsWith("address.")) address[key.slice(8)] = value;
      else body[key] = key === "serviceMinutes" || key === "load" ? Number(value) : value;
    }
    if (shown.includes("window")) {
      const window = windowValue(text("window.from"), text("window.to"));
      if (window === "half") return `${BUILT_IN_LABEL.window}: enter both times, or neither.`;
      if (window) body.window = window;
    }
    body.fields = ownFieldValues(form.own, text, flags, choices);

    let ignored: string[];
    try {
      ({ ignored } = await (existing ? editDeliveryFn({ data: { ...body, externalId: existing.externalId } }) : addDeliveryFn({ data: body })));
    } catch (err) {
      return plainError(errorText(err), form);
    }
    saved(day, ignored);
  });

  return (
    <form method="post" noValidate onSubmit={onSubmit} className="grid gap-3">
      <div className="grid max-h-[calc(100dvh-14rem)] gap-3 overflow-y-auto px-0.5 py-0.5">
        <Field label={mark("Date", true)} name="date" type="date" defaultValue={existing?.date ?? date} required />
        <Field label={mark("Address line", true)} name="address.line" maxLength={200} autoComplete="off" defaultValue={existing?.address.line} required />
        {shown.map((key) => <BuiltInInput key={key} name={key} required={form.builtIn[key] === "required"} existing={existing} />)}
        {form.own.map((f) => (
          <OwnInput
            key={f.key}
            field={f}
            choice={choices[f.key] ?? ""}
            flag={flags[f.key]}
            initial={existing?.fields[f.key] == null ? undefined : String(existing.fields[f.key])}
            onChoice={(v) => setChoices({ ...choices, [f.key]: v })}
            onFlag={(v) => setFlags(v === undefined ? Object.fromEntries(Object.entries(flags).filter(([k]) => k !== f.key)) : { ...flags, [f.key]: v })}
          />
        ))}
      </div>
      <FormError error={error} />
      <div className="flex justify-end">
        <Button type="submit" disabled={pending}>
          {existing ? "Save changes" : "Add delivery"}
        </Button>
      </div>
    </form>
  );
}

function BuiltInInput({ name, required, existing }: { name: BuiltIn; required: boolean; existing?: EditableDelivery }) {
  const label = mark(name === "address.country" ? "Country code (2 or 3 letters)" : BUILT_IN_LABEL[name], required);
  const defaultValue = held(existing, name);
  if (name === "notes") return <TextBlock label={label} name={name} required={required} maxLength={2000} defaultValue={defaultValue} />;
  if (name === "serviceMinutes") return <Field label={label} name={name} type="number" inputMode="numeric" min={1} max={240} step={1} defaultValue={defaultValue} required={required} />;
  if (name === "load") return <Field label={label} name={name} type="number" inputMode="decimal" min={0} step="any" defaultValue={defaultValue} required={required} />;
  if (name === "window") return <WindowInput required={required} from={existing?.window?.from} to={existing?.window?.to} />;
  return <Field label={label} name={name} maxLength={TEXT_LIMIT[name]} {...TEXT_INPUT[name]} defaultValue={defaultValue} required={required} />;
}

// The required mark is on the group and in the note, once; the two fields are named for what they take.
function WindowInput({ required, from, to }: { required: boolean; from?: string; to?: string }) {
  const id = useId();
  const label = BUILT_IN_LABEL.window;
  return (
    <fieldset className="grid gap-1.5">
      <legend className="sr-only">{mark(label, required)}</legend>
      <div className="grid grid-cols-2 gap-3">
        <div className="grid gap-1.5">
          <Label htmlFor={`${id}-from`}>{`${label}, from`}</Label>
          <Input id={`${id}-from`} name="window.from" type="time" defaultValue={from} required={required} />
        </div>
        <div className="grid gap-1.5">
          <Label htmlFor={`${id}-to`}>{`${label}, to`}</Label>
          <Input id={`${id}-to`} name="window.to" type="time" defaultValue={to} required={required} />
        </div>
      </div>
      <p className="text-xs text-muted-foreground">{required ? "Required. " : ""}Times on the delivery&apos;s day, local time.</p>
    </fieldset>
  );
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

function OwnInput({ field, choice, flag, initial, onChoice, onFlag }: { field: OwnField; choice: string; flag: boolean | undefined; initial?: string; onChoice: (v: string) => void; onFlag: (v: boolean | undefined) => void }) {
  const label = mark(field.label, field.required);
  const name = `fields.${field.key}`;
  switch (field.type) {
    case "longText":
      return <TextBlock label={label} name={name} required={field.required} maxLength={2000} defaultValue={initial} />;
    case "number":
      return <Field label={label} name={name} type="number" inputMode="decimal" step="any" defaultValue={initial} required={field.required} />;
    case "date":
      return <Field label={label} name={name} type="date" defaultValue={initial} required={field.required} />;
    case "yesNo":
      return (
        <div className="grid gap-1.5">
          <Label>{label}</Label>
          <Select value={flag === undefined ? "" : flag ? YES : NO} onValueChange={(v) => onFlag(v === NONE ? undefined : v === YES)}>
            <SelectTrigger aria-label={label} className="w-full">
              <SelectValue placeholder="Choose one" />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value={YES}>Yes</SelectItem>
              <SelectItem value={NO}>No</SelectItem>
              {!field.required && <SelectItem value={NONE}>No answer</SelectItem>}
            </SelectContent>
          </Select>
        </div>
      );
    case "choice":
      return (
        <div className="grid gap-1.5">
          <Label>{label}</Label>
          <Select value={choice} onValueChange={(v) => onChoice(v === NONE ? "" : v)}>
            <SelectTrigger aria-label={label} className="w-full">
              <SelectValue placeholder="Choose one" />
            </SelectTrigger>
            <SelectContent>
              {!field.required && <SelectItem value={NONE}>None</SelectItem>}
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
      return <Field label={label} name={name} maxLength={200} defaultValue={initial} required={field.required} />;
  }
}
