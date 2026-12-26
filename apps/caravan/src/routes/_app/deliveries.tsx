import { ConfirmDialog } from "@foundry/ui/admin/confirm-dialog";
import { CreateDialog } from "@foundry/ui/admin/create-dialog";
import { EmptyState } from "@foundry/ui/admin/empty-state";
import { FilterMenu } from "@foundry/ui/admin/filter-menu";
import { FormError } from "@foundry/ui/admin/form-error";
import { PageLoading } from "@foundry/navigation/page-loading";
import { PageHeader } from "@foundry/ui/admin/page-header";
import { ResourceTable } from "@foundry/ui/admin/resource-table";
import { confirmAction, runAction } from "@foundry/ui/admin/run-action";
import { SearchInput, Toolbar } from "@foundry/ui/admin/toolbar";
import { Button } from "@foundry/ui/button";
import { toast } from "@foundry/ui/toast";
import { ToggleGroup, ToggleGroupItem } from "@foundry/ui/toggle-group";
import { createFileRoute, Link, useRouter } from "@tanstack/react-router";
import { MapPin, Package } from "lucide-react";
import { useEffect, useState } from "react";
import { DayNav } from "../../components/day-picker";
import { FixAddress } from "../../components/deliveries/fix-address";
import { PinCard } from "../../components/deliveries/pin-card";
import { rowActions } from "../../components/deliveries/row-actions";
import { HandDeliveryForm } from "../../components/deliveries/hand-delivery-form";
import { ImportDeliveries } from "../../components/deliveries/import/import-dialog";
import { errorText } from "../../components/lib/error-text";
import { requirePage } from "../../components/lib/require-page";
import { DeliveryMapLazy } from "../../components/map/delivery-map-lazy";
import { fixAddressFn, getDeliveries, getEditableDeliveryFn, removeDeliveryFn } from "../../console/deliveries.fns";
import type { DeliveryRow, EditableDelivery } from "../../shared/console";
import { loaderDepsOf, mapLine, parseSearch, pinFilterOf, pinFilterOptions, pinText, type DeliveriesSearch } from "../../shared/delivery-view";
import { allows } from "../../shared/permissions";
import { pinsOf } from "../../shared/pins";
import { isDate, shownDay } from "../../shared/shown-day";
import { formatDay, todayIn } from "../../shared/time-zone";

const MAX_ROWS = 500;

export const Route = createFileRoute("/_app/deliveries")({
  validateSearch: (s: DeliveriesSearch): DeliveriesSearch => parseSearch(s),
  beforeLoad: ({ context }) => requirePage(context.shell, "/deliveries"),
  // Deps see only the day, so a missing date stays undefined here (the loader fills it in from the zone) and the view switch never reloads.
  loaderDeps: ({ search }) => loaderDepsOf(search),
  // The loader hands back the day it loaded, so a re-render after local midnight cannot put a new date over old rows.
  loader: async ({ deps, context }) => {
    const date = deps.date ?? todayIn(context.shell.timeZone);
    return { date, rows: await getDeliveries({ data: { date } }) };
  },
  pendingComponent: () => (
    <>
      <PageHeader crumbs={[{ label: "Deliveries" }]} />
      <PageLoading layout="list" className="px-4 pb-4" />
    </>
  ),
  component: Deliveries,
});

const link = "rounded-sm underline underline-offset-4 hover:decoration-2 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring";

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
  const map = search.view === "map";
  // The pin filter belongs to the list: the map always shows the whole day.
  const pin = map ? undefined : search.pin;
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
  const [selected, setSelected] = useState<string | null>(null);
  // Another day or the list view: no pin stays chosen.
  useEffect(() => setSelected(null), [loadedDate, map]);
  // No day in the search means today, so the address stays plain.
  const goTo = (day: string | undefined) => void navigate({ search: (prev) => ({ ...prev, date: day }) });
  const [query, setQuery] = useState("");
  // Like the pin filter, the search belongs to the list: the map always shows the whole day.
  const needle = map ? "" : query.trim().toLowerCase();
  const matching = rows.filter((r) => (!pin || r.pin === pin) && (!needle || `${r.name} ${r.address}`.toLowerCase().includes(needle)));
  const actionsOf = (r: DeliveryRow) =>
    rowActions(r, canWrite, {
      edit: setEditing,
      remove: (row) => {
        setRemoving(row);
        setRemoveOpen(true);
      },
      place: setPlacing,
      lookAgain: (row) => void runAction(() => fixAddressFn({ data: { externalId: row.externalId, retry: true } }), "Looking it up again", () => router.invalidate(), errorText),
    });
  const { pins, withoutPin } = pinsOf(rows);
  const selectedRow = selected ? rows.find((r) => r.externalId === selected && r.point) : undefined;
  const notFound = rows.filter((r) => r.pin === "not_found").length;
  const line = mapLine(withoutPin, notFound);
  return (
    <>
      <PageHeader
        crumbs={[{ label: "Deliveries" }]}
        description={`${pin || needle ? `${matching.length} of ` : ""}${rows.length} ${rows.length === 1 ? "delivery" : "deliveries"} on ${formatDay(date)}${shell.timeZone === null ? " (UTC)" : ""}`}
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
        search={map ? undefined : <SearchInput value={query} onChange={setQuery} placeholder="Search name or address" />}
        view={
          <ToggleGroup
            type="single"
            variant="outline"
            aria-label="View"
            value={map ? "map" : "list"}
            // Pressing the active one reads as empty: the view stays.
            onValueChange={(v) => v && void navigate({ search: (prev) => ({ ...prev, view: v === "map" ? ("map" as const) : undefined }) })}
          >
            <ToggleGroupItem value="list">List</ToggleGroupItem>
            <ToggleGroupItem value="map">Map</ToggleGroupItem>
          </ToggleGroup>
        }
        filters={
          <>
            <DayNav
              date={date}
              isToday={date === todayIn(shell.timeZone)}
              onChange={goTo}
              // With no day in the search the address does not change, so the loader would not run again and the old day would stay: reload instead of navigating.
              onToday={() => (isDate(search.date) ? goTo(undefined) : void router.invalidate())}
            />
            {map ? null : (
              <FilterMenu
                facets={[{ key: "pin", label: "Pin", options: pinFilterOptions }]}
                value={search}
                onChange={(next) => void navigate({ search: (prev) => ({ ...prev, pin: pinFilterOf(next.pin) }) })}
              />
            )}
          </>
        }
      >
        {!map && matching.length > MAX_ROWS ? <p className="text-sm text-muted-foreground">Showing the first {MAX_ROWS}.</p> : null}
      </Toolbar>
      {map ? (
        <div className="grid gap-3 px-4 pb-4">
          {pins.length ? (
            <DeliveryMapLazy pins={pins} selected={selectedRow?.externalId ?? null} onSelect={setSelected} />
          ) : (
            <div className="rounded-lg border">
              {rows.length ? (
                <EmptyState icon={MapPin} title="No pins yet" description="No delivery on this day has a pin." />
              ) : (
                <NoDeliveries />
              )}
            </div>
          )}
          {line ? (
            <p className="text-sm">
              <Link to="/deliveries" search={(prev) => ({ ...prev, view: undefined, pin: notFound ? ("not_found" as const) : undefined })} className={link}>
                {line}
              </Link>
            </p>
          ) : null}
          {selectedRow ? <PinCard row={selectedRow} actions={actionsOf(selectedRow)} /> : null}
        </div>
      ) : (
        <ResourceTable<DeliveryRow>
          label="Deliveries"
          rows={matching.slice(0, MAX_ROWS)}
          rowKey={(r) => r.externalId}
          rowLabel={(r) => r.name}
          empty={<EmptyState icon={Package} title={rows.length ? "No deliveries match" : "No deliveries on this day"} description={rows.length ? "Try a different search or filter." : "Add one, import a file, or connect an app."} />}
          columns={[
            {
              header: "Name",
              cell: (r) => (
                <div className="whitespace-normal wrap-anywhere">
                  {r.name}
                  <span className="block text-sm text-muted-foreground sm:hidden">{r.address}</span>
                  {r.driver ? <span className="block text-sm text-muted-foreground sm:hidden">Driver: {r.driver}</span> : null}
                </div>
              ),
            },
            { header: "Address", cell: (r) => <span className="break-words">{r.address}</span>, secondary: true },
            { header: "Pin", cell: pinText },
            ...(rows.some((r) => r.driver) ? [{ header: "Driver", cell: (r: DeliveryRow) => r.driver ?? "", secondary: true }] : []),
            { header: "From", cell: (r) => (r.from === "app" ? "An app" : r.from === "file" ? "By file" : "By hand"), secondary: true },
          ]}
          menu={actionsOf}
        />
      )}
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

function NoDeliveries() {
  return <EmptyState icon={Package} title="No deliveries on this day" description="Add one, import a file, or pick another day." />;
}
