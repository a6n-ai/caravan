import { ConfirmDialog } from "@foundry/ui/admin/confirm-dialog";
import { FormError } from "@foundry/ui/admin/form-error";
import { confirmAction } from "@foundry/ui/admin/run-action";
import { Button } from "@foundry/ui/button";
import { toast } from "@foundry/ui/toast";
import { useRouter } from "@tanstack/react-router";
import { useState } from "react";
import { saveStartPointFn } from "../../console/settings.fns";
import { pinAfterBoxEdit, pinToast, pointToSend, readTypedPin, startPointKey, type StartPoint, type StartPointEdit } from "../../shared/start-point";
import { Field } from "../field";
import { errorText } from "../lib/error-text";
import { useSubmit } from "../lib/use-submit";

type Boxes = { name: string } & StartPointEdit["address"];

const boxesOf = (value: StartPoint | null): Boxes => ({
  name: value?.name ?? "",
  line: value?.address.line ?? "",
  unit: value?.address.unit ?? "",
  city: value?.address.city ?? "",
  region: value?.address.region ?? "",
  postalCode: value?.address.postalCode ?? "",
  country: value?.address.country ?? "",
});

const BOXES: { key: keyof Boxes; label: string; max: number }[] = [
  { key: "name", label: "Name (required)", max: 60 },
  { key: "line", label: "Address line (required)", max: 200 },
  { key: "unit", label: "Unit", max: 40 },
  { key: "city", label: "City", max: 80 },
  { key: "region", label: "Region", max: 80 },
  { key: "postalCode", label: "Postal code", max: 20 },
  { key: "country", label: "Country code (2 or 3 letters)", max: 3 },
];

/** Rebuilt from the saved value after every save; whether the pin boxes are shown lives out here so it survives that. */
export function StartPointForm({ value }: { value: StartPoint | null }) {
  const [askPin, setAskPin] = useState(false);
  return <StartPointBoxes key={startPointKey(value)} value={value} askPin={askPin} setAskPin={setAskPin} />;
}

function StartPointBoxes({ value, askPin, setAskPin }: { value: StartPoint | null; askPin: boolean; setAskPin: (ask: boolean) => void }) {
  const router = useRouter();
  const [boxes, setBoxes] = useState(() => boxesOf(value));
  const [lat, setLat] = useState("");
  const [lng, setLng] = useState("");

  const { pending, error, onSubmit } = useSubmit(async () => {
    const { name, ...address } = boxes;
    if (!name.trim()) return "Name: required";
    if (!address.line.trim()) return "Address line: required";

    const typed = readTypedPin(lat, lng);
    if ("error" in typed) return typed.error;

    const point = pointToSend(value, { name, address, typedPoint: typed.point });
    const blank = (text: string) => text.trim() || null;
    const { pin } = await saveStartPointFn({
      data: {
        value: {
          name,
          address: { line: address.line, unit: blank(address.unit), city: blank(address.city), region: blank(address.region), postalCode: blank(address.postalCode), country: blank(address.country) },
          point,
        },
      },
    });
    setAskPin(pin === "missing");
    if (pin !== "missing") {
      setLat("");
      setLng("");
    }
    toast.success(pinToast(pin));
    await router.invalidate();
  });

  const remove = () =>
    confirmAction(
      () => saveStartPointFn({ data: { value: null } }),
      "Start point removed",
      async () => {
        setBoxes(boxesOf(null));
        setLat("");
        setLng("");
        setAskPin(false);
        await router.invalidate();
      },
      errorText,
    );

  return (
    <form onSubmit={onSubmit} className="grid max-w-xs gap-3 px-4">
      {BOXES.map(({ key, label, max }) => (
        <Field
          key={key}
          label={label}
          value={boxes[key]}
          maxLength={max}
          autoComplete="off"
          placeholder={key === "name" ? "Kitchen" : undefined}
          onChange={(e) => {
            setBoxes({ ...boxes, [key]: e.target.value });
            const typed = pinAfterBoxEdit({ lat, lng }, key);
            setLat(typed.lat);
            setLng(typed.lng);
          }}
        />
      ))}
      {askPin ? (
        <>
          <p className="text-sm text-muted-foreground">We could not find that address. Enter the pin by hand, or leave it for now.</p>
          <div className="grid grid-cols-2 gap-3">
            <Field label="Latitude" type="number" step="any" inputMode="decimal" value={lat} onChange={(e) => setLat(e.target.value)} />
            <Field label="Longitude" type="number" step="any" inputMode="decimal" value={lng} onChange={(e) => setLng(e.target.value)} />
          </div>
        </>
      ) : null}
      {value && !askPin ? (
        <p className="text-xs text-muted-foreground">{value.point ? `Pin placed at ${value.point.lat}, ${value.point.lng}.` : "No pin yet."}</p>
      ) : null}
      <FormError error={error} />
      <div className="flex gap-2">
        <Button type="submit" disabled={pending}>
          Save
        </Button>
        {value ? (
          <ConfirmDialog
            trigger="Remove start point"
            title="Remove the start point?"
            description="Routes will no longer begin here until you add one again."
            confirmLabel="Remove start point"
            onConfirm={remove}
          />
        ) : null}
      </div>
    </form>
  );
}
