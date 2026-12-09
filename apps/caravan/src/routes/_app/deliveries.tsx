import { ConfirmDialog } from "@foundry/console/confirm-dialog";
import { CreateDialog } from "@foundry/console/create-dialog";
import { FilterMenu } from "@foundry/console/filter-menu";
import { FormError } from "@foundry/console/form-error";
import { PageHeader } from "@foundry/console/page-header";
import { ResourceTable } from "@foundry/console/resource-table";
import { confirmAction, runAction } from "@foundry/console/run-action";
import { Toolbar } from "@foundry/console/toolbar";
import { Button } from "@foundry/ui/button";
import { toast } from "@foundry/ui/toast";
import { createFileRoute, useRouter } from "@tanstack/react-router";
import { ChevronLeftIcon, ChevronRightIcon } from "lucide-react";
import { useEffect, useState } from "react";
import { DayPicker } from "../../components/day-picker";
import { FixAddress } from "../../components/deliveries/fix-address";
import { HandDeliveryForm } from "../../components/deliveries/hand-delivery-form";
import { ImportDeliveries } from "../../components/deliveries/import/import-dialog";
import { errorText } from "../../components/lib/error-text";
import { requirePage } from "../../components/lib/require-page";
import { fixAddressFn, getDeliveries, getEditableDeliveryFn, removeDeliveryFn } from "../../console/deliveries.fns";
import type { DeliveryRow, EditableDelivery } from "../../shared/console";
import { allows } from "../../shared/permissions";
import { isDate, shownDay } from "../../shared/shown-day";
import { shiftDate, todayIn } from "../../shared/time-zone";

const MAX_ROWS = 500;

export const Route = createFileRoute("/_app/deliveries")({
  // A missing or bad date stays out of the search: filling it in here would make the router redirect plain /deliveries.
  validateSearch: (s: { date?: string; pin?: "not_found" }): { date?: string; pin?: "not_found" } => ({
    ...(isDate(s.date) ? { date: s.date } : {}),
    ...(s.pin === "not_found" ? { pin: "not_found" as const } : {}),
  }),
  beforeLoad: ({ context }) => requirePage(context.shell, "/deliveries"),
  // Deps see only the search, so a missing date stays undefined here and the loader fills it in from the zone.
  loaderDeps: ({ search }) => ({ date: isDate(search.date) ? search.date : undefined }),
  // The loader hands back the day it loaded, so a re-render after local midnight cannot put a new date over old rows.
  loader: async ({ deps, context }) => {
    const date = deps.date ?? todayIn(context.shell.timeZone);
    return { date, rows: await getDeliveries({ data: { date } }) };
  },
  component: Deliveries,
});

const PIN_TEXT = { found: "Found", pending: "Looking up", not_found: "Not found", doubtful: "Check" } as const;
const pinText = (r: DeliveryRow) => (r.pin === "found" && r.pinSource === "staff" ? "Placed by staff" : PIN_TEXT[r.pin]);

// The sentence after a save; `ignored` holds the labels of fields the organization no longer uses.
const savedText = (done: string, ignored: string[]) => (ignored.length ? `${done}. Not kept, because your fields no longer use them: ${ignored.join(", ")}.` : done);

// Fetched on every mount and mounted only while the dialog is open, so a reopened dialog never shows old values.
function EditDelivery({ externalId, date, saved }: { externalId: string; date: string; saved: (day: string, ignored: string[]) => void }) {
  const [existing, setExisting] = useState<EditableDelivery | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  useEffect(() => {
    let current = true;
    getEditableDeliveryFn({ data: { externalId } }).then(
      (d) => current && setExisting(d),
      (err) => current && setLoadError(errorText(err)),
    );
    return () => {
      current = false;
    };
  }, [externalId]);
  if (loadError) return <FormError error={loadError} />;
  if (!existing) return <p role="status" className="text-sm text-muted-foreground">Loading the form.</p>;
  return <HandDeliveryForm date={date} saved={saved} existing={existing} />;
}

function Deliveries() {
  const { date: loadedDate, rows } = Route.useLoaderData();
  const search = Route.useSearch();
  const pin = search.pin === "not_found";
  const { shell } = Route.useRouteContext();
  const date = shownDay(search.date, loadedDate);
  const navigate = Route.useNavigate();
  const router = useRouter();
  const canWrite = allows(shell.roles, "delivery", "write");
  const [placing, setPlacing] = useState<DeliveryRow | null>(null);
  const [editing, setEditing] = useState<DeliveryRow | null>(null);
  // The row stays after the dialog closes, so its text does not go blank during the close animation.
  const [removing, setRemoving] = useState<DeliveryRow | null>(null);
  const [removeOpen, setRemoveOpen] = useState(false);
  const [importing, setImporting] = useState(false);
  // No day in the search means today, so the address stays plain.
  const goTo = (day: string | undefined) => void navigate({ search: (prev) => ({ ...prev, date: day }) });
  const matching = pin ? rows.filter((r) => r.pin === "not_found") : rows;
  return (
    <>
      <PageHeader
        crumbs={[{ label: "Deliveries" }]}
        description={`${pin ? `${matching.length} of ` : ""}${rows.length} ${rows.length === 1 ? "delivery" : "deliveries"} on ${date}${shell.timeZone === null ? " (UTC)" : ""}`}
        actions={
          canWrite ? (
            <div className="flex gap-2">
              <Button variant="outline" onClick={() => setImporting(true)}>
                Import file
              </Button>
              <CreateDialog trigger="Add delivery" title="Add delivery">
                {(done) => (
                  <HandDeliveryForm
                    date={date}
                    saved={(day, ignored) => {
                      toast.success(savedText("Delivery added", ignored));
                      // On another day the new row is not on this page: go where it is.
                      void (day === date ? router.invalidate() : navigate({ search: (prev) => ({ ...prev, date: day }) })).then(done);
                    }}
                  />
                )}
              </CreateDialog>
            </div>
          ) : null
        }
      />
      {canWrite ? (
        <ImportDeliveries
          open={importing}
          onOpenChange={setImporting}
          onDone={(days) => void (!days.length || days.includes(date) ? router.invalidate() : navigate({ search: (prev) => ({ ...prev, date: days[0] }) }))}
        />
      ) : null}
      <Toolbar
        filters={
          <>
            <div role="group" aria-label="Day" className="flex items-center gap-2">
              <Button variant="outline" size="icon" aria-label="Previous day" onClick={() => goTo(shiftDate(date, -1))}>
                <ChevronLeftIcon />
              </Button>
              <DayPicker value={date} onChange={(iso) => isDate(iso) && goTo(iso)} />
              <Button variant="outline" size="icon" aria-label="Next day" onClick={() => goTo(shiftDate(date, 1))}>
                <ChevronRightIcon />
              </Button>
              <Button
                variant="outline"
                disabled={date === todayIn(shell.timeZone)}
                // With no day in the search the address does not change, so the loader would not run again and the old day would stay: reload instead of navigating.
                onClick={() => (isDate(search.date) ? goTo(undefined) : void router.invalidate())}
              >
                Today
              </Button>
            </div>
            <FilterMenu
              facets={[{ key: "pin", label: "Pin", options: [{ value: "not_found", label: "Not found" }] }]}
              value={search}
              onChange={(next) => void navigate({ search: (prev) => ({ ...prev, pin: next.pin === "not_found" ? "not_found" : undefined }) })}
            />
          </>
        }
      >
        {matching.length > MAX_ROWS ? <p className="text-sm text-muted-foreground">Showing the first {MAX_ROWS}.</p> : null}
      </Toolbar>
      <ResourceTable<DeliveryRow>
        label="Deliveries"
        rows={matching.slice(0, MAX_ROWS)}
        rowKey={(r) => r.externalId}
        rowLabel={(r) => r.name}
        empty={rows.length ? "No addresses are marked as not found on this day." : "No deliveries on this day."}
        columns={[
          {
            header: "Name",
            cell: (r) => (
              <div className="whitespace-normal break-words">
                {r.name}
                <span className="block text-sm text-muted-foreground sm:hidden">{r.address}</span>
              </div>
            ),
          },
          { header: "Address", cell: (r) => <span className="break-words">{r.address}</span>, secondary: true },
          { header: "Pin", cell: pinText },
          { header: "From", cell: (r) => (r.from === "app" ? "An app" : r.from === "file" ? "By file" : "By hand"), secondary: true },
        ]}
        menu={(r) =>
          canWrite
            ? [
                { label: "Edit", hidden: r.from === "app", onSelect: () => setEditing(r) },
                { label: "Remove", destructive: true, hidden: r.from === "app", onSelect: () => {
                    setRemoving(r);
                    setRemoveOpen(true);
                  },
                },
                { label: "Place the pin", onSelect: () => setPlacing(r) },
                {
                  label: "Look it up again",
                  hidden: r.pin !== "not_found",
                  onSelect: () => void runAction(() => fixAddressFn({ data: { externalId: r.externalId, retry: true } }), "Looking it up again", () => router.invalidate(), errorText),
                },
              ]
            : []
        }
      />
      <CreateDialog open={editing !== null} onOpenChange={(open) => !open && setEditing(null)} title="Edit delivery">
        {(done) =>
          editing ? (
            <EditDelivery
              externalId={editing.externalId}
              date={date}
              saved={(day, ignored) => {
                toast.success(savedText("Delivery saved", ignored));
                // Moved to another day it is no longer on this page: go where it is.
                void (day === date ? router.invalidate() : navigate({ search: (prev) => ({ ...prev, date: day }) })).then(() => {
                  done();
                  setEditing(null);
                });
              }}
            />
          ) : null
        }
      </CreateDialog>
      <ConfirmDialog
        open={removeOpen}
        onOpenChange={setRemoveOpen}
        title="Remove this delivery?"
        description={removing ? removing.name || removing.address : undefined}
        confirmLabel="Remove"
        onConfirm={async () => {
          if (removing) await confirmAction(() => removeDeliveryFn({ data: { externalId: removing.externalId } }), "Delivery removed", () => router.invalidate(), errorText);
        }}
      />
      <CreateDialog open={placing !== null} onOpenChange={(open) => !open && setPlacing(null)} title="Place the pin">
        {(done) =>
          placing ? (
            <FixAddress
              row={placing}
              saved={() => {
                toast.success("Pin placed");
                void router.invalidate().then(() => {
                  done();
                  setPlacing(null);
                });
              }}
            />
          ) : null
        }
      </CreateDialog>
    </>
  );
}
