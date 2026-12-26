import { CreateDialog } from "@foundry/ui/admin/create-dialog";
import { EmptyState } from "@foundry/ui/admin/empty-state";
import { FilterMenu } from "@foundry/ui/admin/filter-menu";
import { FormError } from "@foundry/ui/admin/form-error";
import { PageLoading } from "@foundry/navigation/page-loading";
import { PageHeader } from "@foundry/ui/admin/page-header";
import { ResourceTable } from "@foundry/ui/admin/resource-table";
import { SearchInput, Toolbar } from "@foundry/ui/admin/toolbar";
import { Button } from "@foundry/ui/button";
import { Label } from "@foundry/ui/label";
import { Switch } from "@foundry/ui/switch";
import { toast } from "@foundry/ui/toast";
import { createFileRoute, useRouter } from "@tanstack/react-router";
import { Truck } from "lucide-react";
import { useState } from "react";
import { Field } from "../../components/field";
import { AddDriversForm } from "../../components/drivers/add-drivers-form";
import { LinkDriverForm } from "../../components/drivers/link-driver-form";
import { InviteForm } from "../../components/invite-form";
import { requirePage } from "../../components/lib/require-page";
import { useSubmit } from "../../components/lib/use-submit";
import { getDrivers, saveDriverFn } from "../../console/drivers.fns";
import type { RosterRow } from "../../shared/console";
import { driverInput } from "../../shared/driver";
import { driverStatus } from "../../shared/driver-rows";
import { allows } from "../../shared/permissions";

export const Route = createFileRoute("/_app/drivers")({
  beforeLoad: ({ context }) => requirePage(context.shell, "/drivers"),
  loader: () => getDrivers(),
  pendingComponent: () => (
    <>
      <PageHeader crumbs={[{ label: "Drivers" }]} />
      <PageLoading layout="list" className="px-4 pb-4" />
    </>
  ),
  component: Drivers,
});

type Row = { key: string; email: string; name: string; driver: RosterRow | null };

function Drivers() {
  const { drivers, invites } = Route.useLoaderData();
  const { shell } = Route.useRouteContext();
  const router = useRouter();
  const [editing, setEditing] = useState<RosterRow | null>(null);
  const [linking, setLinking] = useState<RosterRow | null>(null);
  const canAdd = allows(shell.roles, "invitation", "create");
  const canWrite = allows(shell.roles, "driver", "write");
  const [query, setQuery] = useState("");
  const [filter, setFilter] = useState<{ status?: string }>({});
  const all: Row[] = [
    ...drivers.map((d): Row => ({ key: d.userId, email: d.email, name: d.name, driver: d })),
    ...invites.map((i): Row => ({ key: `invite:${i.email}`, email: i.email, name: i.email, driver: null })),
  ];
  // The choices are the statuses on screen, so none is ever empty.
  const statuses = [...new Set(all.map((r) => driverStatus(r.driver)))];
  const needle = query.trim().toLowerCase();
  const rows = all.filter(
    (r) => (!needle || `${r.name} ${r.email} ${r.driver?.profile?.code ?? ""}`.toLowerCase().includes(needle)) && (!filter.status || driverStatus(r.driver) === filter.status),
  );
  return (
    <>
      <PageHeader
        crumbs={[{ label: "Drivers" }]}
        description="Shifts and limits used when routes are planned."
      />
      <Toolbar
        search={<SearchInput value={query} onChange={setQuery} placeholder="Search name, email or code" />}
        filters={<FilterMenu facets={[{ key: "status", label: "Status", options: statuses.map((s) => ({ value: s, label: s })) }]} value={filter} onChange={(next) => setFilter({ status: next.status as string | undefined })} />}
      >
        {canAdd ? (
          <CreateDialog trigger="Add driver" title="Add driver">
            {(done) => <InviteForm roles={["driver"]} done={() => void router.invalidate().then(done)} />}
          </CreateDialog>
        ) : null}
        {canWrite ? (
          <AddWithoutLogin />
        ) : null}
      </Toolbar>
      <ResourceTable<Row>
        label="Drivers"
        rows={rows}
        rowKey={(r) => r.key}
        rowLabel={(r) => (r.driver?.pending ? r.name : r.email)}
        empty={<EmptyState icon={Truck} title={all.length ? "No drivers match" : "No drivers yet"} description={all.length ? "Try a different search or filter." : canAdd ? "Add one with Add driver." : "Nobody has added a driver."} />}
        columns={[
          {
            header: "Name",
            cell: (r) => (
              <div className="whitespace-normal wrap-anywhere">
                {r.name}
                {r.driver?.note ? <span className="block text-xs text-muted-foreground">{r.driver.note}</span> : null}
              </div>
            ),
          },
          { header: "Code", cell: (r) => r.driver?.profile?.code ?? "", secondary: true },
          { header: "Shift", cell: (r) => (r.driver?.profile ? `${r.driver.profile.shiftStart} to ${r.driver.profile.shiftEnd}` : ""), secondary: true },
          { header: "Most stops", cell: (r) => r.driver?.profile?.maxStops ?? "", numeric: true, secondary: true },
          { header: "Status", cell: (r) => driverStatus(r.driver) },
        ]}
        menu={(r) => {
          const d = r.driver;
          if (!d) return [];
          return [
            { label: d.profile ? "Edit" : "Set up", onSelect: () => setEditing(d) },
            { label: "Link to a person", hidden: !(d.pending && canWrite), onSelect: () => setLinking(d) },
          ];
        }}
      />
      <CreateDialog open={linking !== null} onOpenChange={(open) => !open && setLinking(null)} title={linking ? `Link ${linking.name}` : "Link to a person"}>
        {(done) =>
          linking ? (
            <LinkDriverForm
              driver={linking}
              drivers={drivers}
              done={() =>
                void router.invalidate().then(() => {
                  done();
                  setLinking(null);
                })
              }
            />
          ) : null
        }
      </CreateDialog>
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

// CreateDialog's own trigger has no variant, and the page keeps one primary button.
function AddWithoutLogin() {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  return (
    <>
      <Button variant="outline" onClick={() => setOpen(true)}>
        Add drivers without a login
      </Button>
      <CreateDialog open={open} onOpenChange={setOpen} title="Add drivers without a login">
        {(done) => <AddDriversForm done={() => void router.invalidate().then(done)} />}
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
      <div className="flex justify-end">
        <Button type="submit" disabled={pending}>
          Save driver
        </Button>
      </div>
    </form>
  );
}
