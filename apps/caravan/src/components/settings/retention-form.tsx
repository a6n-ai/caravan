import { ConfirmDialog } from "@foundry/ui/admin/confirm-dialog";
import { FormError } from "@foundry/ui/admin/form-error";
import { confirmAction } from "@foundry/ui/admin/run-action";
import { Button } from "@foundry/ui/button";
import { toast } from "@foundry/ui/toast";
import { useRouter } from "@tanstack/react-router";
import { useEffect, useState } from "react";
import { countExpiredFn, saveRetentionFn } from "../../console/settings.fns";
import { MAX_RETENTION_DAYS, MIN_RETENTION_DAYS } from "../../shared/delivery-fields";
import { Field } from "../field";
import { errorText } from "../lib/error-text";
import { useSubmit } from "../lib/use-submit";

const losing = (n: number) =>
  n === 1
    ? "1 past delivery will lose its customer details. This cannot be undone."
    : `${n} past deliveries will lose their customer details. This cannot be undone.`;

export function RetentionForm({ days }: { days: number }) {
  const router = useRouter();
  const [value, setValue] = useState(String(days));
  const [losingCount, setLosingCount] = useState<number | null>(null);
  const [confirming, setConfirming] = useState<{ days: number; count: number } | null>(null);
  const next = Number(value);
  const valid = Number.isInteger(next) && next >= MIN_RETENTION_DAYS && next <= MAX_RETENTION_DAYS;
  const shorter = valid && next < days;

  useEffect(() => {
    setLosingCount(null);
    if (!shorter) return;
    let live = true;
    countExpiredFn({ data: { days: next } }).then((n) => live && setLosingCount(n), () => {});
    return () => {
      live = false;
    };
  }, [shorter, next]);

  const reload = () => router.invalidate();
  const { pending, error, onSubmit } = useSubmit(async () => {
    if (!valid) return `Choose a whole number of days from ${MIN_RETENTION_DAYS} to ${MAX_RETENTION_DAYS}.`;
    if (shorter) {
      const count = await countExpiredFn({ data: { days: next } });
      if (count > 0) {
        setConfirming({ days: next, count });
        return;
      }
    }
    await saveRetentionFn({ data: { days: next } });
    toast.success("Customer details saved");
    await reload();
  });

  return (
    <form onSubmit={onSubmit} className="grid max-w-xs gap-3 px-4">
      <Field
        label="Days to keep customer details after the delivery date"
        type="number"
        min={MIN_RETENTION_DAYS}
        max={MAX_RETENTION_DAYS}
        value={value}
        onChange={(e) => setValue(e.target.value)}
      />
      {shorter && losingCount ? <p className="text-xs text-warning">{losing(losingCount)}</p> : null}
      <FormError error={error} />
      <div>
        <Button type="submit" disabled={pending || next === days}>
          Save
        </Button>
      </div>
      <ConfirmDialog
        open={confirming !== null}
        onOpenChange={(open) => !open && setConfirming(null)}
        title={`Keep details for ${confirming?.days ?? next} days?`}
        description={confirming ? losing(confirming.count) : undefined}
        confirmLabel="Delete older details"
        onConfirm={async () => {
          if (confirming) await confirmAction(() => saveRetentionFn({ data: { days: confirming.days } }), "Customer details saved", reload, errorText);
        }}
      />
    </form>
  );
}
