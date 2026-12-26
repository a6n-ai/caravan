import { CreateDialog } from "@foundry/ui/admin/create-dialog";
import { FormError } from "@foundry/ui/admin/form-error";
import { ResourceTable } from "@foundry/ui/admin/resource-table";
import { Button } from "@foundry/ui/button";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@foundry/ui/select";
import { toast } from "@foundry/ui/toast";
import { useRouter } from "@tanstack/react-router";
import { useState } from "react";
import { saveFieldSettingsFn } from "../../console/settings.fns";
import { BUILT_IN_LABEL, settingsProblem, type BuiltIn, type FieldSettings, type OwnField, type Presence } from "../../shared/delivery-fields";
import { Field } from "../field";
import { useSubmit } from "../lib/use-submit";
import { OwnFieldForm, TYPE_LABEL } from "./own-field-form";

type Row = { key: string; label: string; note?: string; fixed?: string };

const ROWS: Row[] = [
  { key: "id", label: "Delivery id", fixed: "Always required" },
  { key: "revision", label: "Update number", fixed: "Always required" },
  { key: "date", label: "Date", fixed: "Always required" },
  { key: "line", label: "Address line", fixed: "Always required" },
  { key: "messages", label: "Messages allowed", note: "A customer who opted out is never messaged.", fixed: "Always on" },
  { key: "name", label: BUILT_IN_LABEL.name, note: "When missing, the order number is shown, then the delivery id." },
  { key: "serviceMinutes", label: BUILT_IN_LABEL.serviceMinutes, note: "When missing, the number below is used." },
  { key: "orderRef", label: BUILT_IN_LABEL.orderRef },
  { key: "phone", label: BUILT_IN_LABEL.phone },
  { key: "email", label: BUILT_IN_LABEL.email },
  { key: "address.unit", label: BUILT_IN_LABEL["address.unit"] },
  { key: "address.city", label: BUILT_IN_LABEL["address.city"] },
  { key: "address.region", label: BUILT_IN_LABEL["address.region"] },
  { key: "address.postalCode", label: BUILT_IN_LABEL["address.postalCode"] },
  { key: "address.country", label: BUILT_IN_LABEL["address.country"] },
  { key: "brand", label: BUILT_IN_LABEL.brand },
  { key: "window", label: BUILT_IN_LABEL.window },
  { key: "load", label: BUILT_IN_LABEL.load },
  { key: "notes", label: BUILT_IN_LABEL.notes },
];

const PRESENCE_LABEL: Record<Presence, string> = { required: "Required", optional: "Optional", off: "Off" };
const REQUIRED_WARNING = "Apps that do not send this will be refused from now on.";

function builtInWarning(key: string, now: Presence, was: Presence): string | null {
  if (now === was) return null;
  if (key === "email" && now === "off") return "Customers will not get delivery emails.";
  if (key === "phone" && now === "off") return "Drivers will not see a phone number.";
  return now === "required" ? REQUIRED_WARNING : null;
}

const Warning = ({ text }: { text: string | null }) => (text ? <p className="mt-1.5 text-xs whitespace-normal text-warning">{text}</p> : null);

/** The saved fields as a draft: nothing reaches the store until Save. */
export function FieldList({ saved }: { saved: FieldSettings }) {
  const router = useRouter();
  const [draft, setDraft] = useState(saved);
  const [editing, setEditing] = useState<{ index: number | null } | null>(null);
  const changed = JSON.stringify(draft) !== JSON.stringify(saved);

  const { pending, error, onSubmit } = useSubmit(async () => {
    await saveFieldSettingsFn({ data: draft });
    toast.success("Fields saved");
    await router.invalidate();
  });

  const setOwn = (own: OwnField[]) => setDraft({ ...draft, own });
  const savedOwn = (key: string) => saved.own.find((f) => f.key === key);
  const current = editing?.index == null ? null : draft.own[editing.index];

  // The minutes are checked on Save, so a half-typed number never blocks the dialog.
  const apply = (field: OwnField): string | null => {
    const own = editing?.index == null ? [...draft.own, field] : draft.own.map((f, i) => (i === editing.index ? field : f));
    const problem = settingsProblem({ ...draft, own, defaultServiceMinutes: saved.defaultServiceMinutes }, saved);
    if (!problem) setOwn(own);
    return problem;
  };

  return (
    <div className="grid gap-6">
      <ResourceTable<Row>
        label="Fields we provide"
        rows={ROWS}
        rowKey={(r) => r.key}
        empty="No fields."
        columns={[
          {
            header: "Field",
            cell: (r) => (
              <div>
                <div>{r.label}</div>
                {r.note ? <div className="text-xs whitespace-normal text-muted-foreground">{r.note}</div> : null}
              </div>
            ),
          },
          {
            header: "Setting",
            cell: (r) => {
              if (r.fixed) return <span className="text-muted-foreground">{r.fixed}</span>;
              const key = r.key as BuiltIn;
              return (
                <div>
                  <Select value={draft.builtIn[key]} onValueChange={(next) => setDraft({ ...draft, builtIn: { ...draft.builtIn, [key]: next as Presence } })}>
                    <SelectTrigger aria-label={`${r.label} setting`} className="w-32">
                      <SelectValue>{PRESENCE_LABEL[draft.builtIn[key]]}</SelectValue>
                    </SelectTrigger>
                    <SelectContent>
                      {(Object.keys(PRESENCE_LABEL) as Presence[]).map((p) => (
                        <SelectItem key={p} value={p}>
                          {PRESENCE_LABEL[p]}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                  <Warning text={builtInWarning(key, draft.builtIn[key], saved.builtIn[key])} />
                </div>
              );
            },
          },
        ]}
      />
      <div className="grid max-w-xs gap-1.5 px-4">
        <Field
          label="Default minutes at the door"
          aria-describedby="default-minutes-help"
          type="number"
          min={1}
          max={240}
          value={draft.defaultServiceMinutes}
          onChange={(e) => setDraft({ ...draft, defaultServiceMinutes: Number(e.target.value) })}
        />
        <p id="default-minutes-help" className="text-xs text-muted-foreground">Used when an app does not send it.</p>
      </div>

      <div className="grid gap-3">
        <div className="flex items-center justify-between gap-3 px-4">
          <div>
            <h3 className="font-medium">Your own fields</h3>
            <p className="text-sm text-muted-foreground">Extra details your apps send with each delivery.</p>
          </div>
          <Button variant="outline" onClick={() => setEditing({ index: null })}>
            Add field
          </Button>
        </div>
        <ResourceTable<OwnField>
          label="Your own fields"
          rows={draft.own}
          rowKey={(f) => f.key}
          rowLabel={(f) => f.label}
          empty="No fields of your own yet."
          columns={[
            { header: "Label", cell: (f) => <span className={f.retired ? "text-muted-foreground line-through" : undefined}>{f.label}</span> },
            { header: "Kind", cell: (f) => TYPE_LABEL[f.type], secondary: true },
            {
              header: "Required",
              cell: (f) => (
                <div>
                  {f.required ? "Required" : "Optional"}
                  <Warning text={f.required && !savedOwn(f.key)?.required ? REQUIRED_WARNING : null} />
                </div>
              ),
            },
            { header: "Drivers see", cell: (f) => (f.driverSees ? "Yes" : "No"), secondary: true },
            { header: "Status", cell: (f) => (f.retired ? "Retired" : savedOwn(f.key) ? "In use" : "Not saved yet"), secondary: true },
          ]}
          menu={(f) => {
            const index = draft.own.indexOf(f);
            const edit = { label: "Edit", onSelect: () => setEditing({ index }) };
            // Saved fields are retired, never deleted; a field not yet saved can simply go.
            if (!savedOwn(f.key)) return [edit, { label: "Remove", destructive: true, onSelect: () => setOwn(draft.own.filter((_, i) => i !== index)) }];
            if (f.retired) return [edit];
            return [edit, { label: "Retire", destructive: true, onSelect: () => setOwn(draft.own.map((o, i) => (i === index ? { ...o, retired: true } : o))) }];
          }}
        />
      </div>

      <form onSubmit={onSubmit} className="grid gap-3 px-4">
        <FormError error={error} />
        <div>
          <Button type="submit" disabled={pending || !changed}>
            Save fields
          </Button>
        </div>
      </form>

      <CreateDialog open={editing !== null} onOpenChange={(open) => !open && setEditing(null)} title={current ? current.label : "Add a field"}>
        {(done) =>
          editing ? (
            <OwnFieldForm key={editing.index ?? "new"} initial={current} saved={current ? savedOwn(current.key) : undefined} apply={apply} done={done} />
          ) : null
        }
      </CreateDialog>
    </div>
  );
}
