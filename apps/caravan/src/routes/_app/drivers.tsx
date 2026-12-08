import { CreateDialog } from "@foundry/console/create-dialog";
import { FormError } from "@foundry/console/form-error";
import { PageHeader } from "@foundry/console/page-header";
import { ResourceTable } from "@foundry/console/resource-table";
import { Button } from "@foundry/ui/button";
import { Label } from "@foundry/ui/label";
import { Switch } from "@foundry/ui/switch";
import { toast } from "@foundry/ui/toast";
import { createFileRoute, useRouter } from "@tanstack/react-router";
import { useState } from "react";
import { Field } from "../../components/field";
import { requirePage } from "../../components/lib/require-page";
import { useSubmit } from "../../components/lib/use-submit";
import { getDrivers, saveDriverFn } from "../../console/drivers.fns";
import type { RosterRow } from "../../shared/console";
import { driverInput } from "../../shared/driver";

export const Route = createFileRoute("/_app/drivers")({
  beforeLoad: ({ context }) => requirePage(context.shell, "/drivers"),
  loader: () => getDrivers(),
  component: Drivers,
});

const status = (r: RosterRow) => (!r.profile ? "Not set up" : r.profile.active ? "Active" : "Paused");

function Drivers() {
  const drivers = Route.useLoaderData();
  const router = useRouter();
  const [editing, setEditing] = useState<RosterRow | null>(null);
  return (
    <>
      <PageHeader crumbs={[{ label: "Drivers" }]} description="Shifts and limits used when routes are planned." />
      <ResourceTable<RosterRow>
        label="Drivers"
        rows={drivers}
        rowKey={(r) => r.userId}
        rowLabel={(r) => r.email}
        empty="No drivers yet. Invite someone with the Driver role."
        columns={[
          { header: "Name", cell: (r) => r.name },
          { header: "Code", cell: (r) => r.profile?.code ?? "", secondary: true },
          { header: "Shift", cell: (r) => (r.profile ? `${r.profile.shiftStart} to ${r.profile.shiftEnd}` : ""), secondary: true },
          { header: "Most stops", cell: (r) => r.profile?.maxStops ?? "", numeric: true, secondary: true },
          { header: "Status", cell: status },
        ]}
        menu={(r) => [{ label: r.profile ? "Edit" : "Set up", onSelect: () => setEditing(r) }]}
      />
      <CreateDialog open={editing !== null} onOpenChange={(open) => !open && setEditing(null)} title={editing?.name ?? "Driver"}>
        {(done) =>
          editing ? (
            <DriverForm
              driver={editing}
              saved={() => {
                toast.success("Driver saved");
                void router.invalidate().then(() => {
                  done();
                  setEditing(null);
                });
              }}
            />
          ) : null
        }
      </CreateDialog>
    </>
  );
}

function DriverForm({ driver, saved }: { driver: RosterRow; saved: () => void }) {
  const now = driver.profile ?? { code: null, shiftStart: "09:00", shiftEnd: "17:00", maxStops: 40, active: true };
  const [active, setActive] = useState(now.active);
  const { pending, error, onSubmit } = useSubmit(async (form) => {
    const parsed = driverInput.safeParse({
      code: String(form.get("code")).trim() || null,
      shiftStart: form.get("shiftStart"),
      shiftEnd: form.get("shiftEnd"),
      maxStops: Number(form.get("maxStops")),
      active,
    });
    if (!parsed.success) return parsed.error.issues[0].message;
    await saveDriverFn({ data: { userId: driver.userId, profile: parsed.data } });
    saved();
  });
  return (
    <form method="post" onSubmit={onSubmit} className="grid gap-3">
      <Field label="Short code (optional)" name="code" maxLength={8} defaultValue={now.code ?? ""} />
      <div className="grid grid-cols-2 gap-3">
        <Field label="Shift starts" name="shiftStart" type="time" defaultValue={now.shiftStart} required />
        <Field label="Shift ends" name="shiftEnd" type="time" defaultValue={now.shiftEnd} required />
      </div>
      <Field label="Most stops in a shift" name="maxStops" type="number" min={1} max={300} defaultValue={now.maxStops} required />
      <Label className="flex items-center gap-2">
        <Switch checked={active} onCheckedChange={setActive} />
        Include in route planning
      </Label>
      <FormError error={error} />
      <Button type="submit" disabled={pending}>
        Save driver
      </Button>
    </form>
  );
}
