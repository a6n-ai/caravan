import { ConfirmDialog } from "@foundry/console/confirm-dialog";
import { FormError } from "@foundry/console/form-error";
import { confirmAction } from "@foundry/console/run-action";
import { Button } from "@foundry/ui/button";
import { toast } from "@foundry/ui/toast";
import { useRouter } from "@tanstack/react-router";
import { useState } from "react";
import { saveStartPointFn } from "../../console/settings.fns";
import { pointToSend, type StartPoint, type StartPointEdit } from "../../shared/start-point";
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

export function StartPointForm({ value }: { value: StartPoint | null }) {
  const router = useRouter();
  const [boxes, setBoxes] = useState(() => boxesOf(value));
  const [lat, setLat] = useState("");
  const [lng, setLng] = useState("");
  const [askPin, setAskPin] = useState(false);

  const { pending, error, onSubmit } = useSubmit(async () => {
    const { name, ...address } = boxes;
    if (!name.trim()) return "Name: required";
    if (!address.line.trim()) return "Address line: required";

    let typedPoint: StartPointEdit["typedPoint"] = null;
    if (lat.trim() || lng.trim()) {
      const point = { lat: lat.trim() === "" ? NaN : Number(lat), lng: lng.trim() === "" ? NaN : Number(lng) };
      if (!Number.isFinite(point.lat) || !Number.isFinite(point.lng)) return "Enter the latitude and the longitude as numbers.";
      typedPoint = point;
    }

    const point = pointToSend(value, { name, address, typedPoint });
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
    if (pin === "missing") {
      setAskPin(true);
      toast.success("Start point saved");
    } else {
      setAskPin(false);
      setLat("");
      setLng("");
      toast.success(pin === "doubtful" ? "Start point saved. Check the pin: the match was not exact." : "Start point saved");
    }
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
          onChange={(e) => setBoxes({ ...boxes, [key]: e.target.value })}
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
