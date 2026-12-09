import { CreateDialog } from "@foundry/console/create-dialog";
import { PageHeader } from "@foundry/console/page-header";
import { ResourceTable } from "@foundry/console/resource-table";
import { runAction } from "@foundry/console/run-action";
import { Button } from "@foundry/ui/button";
import { toast } from "@foundry/ui/toast";
import { createFileRoute, useRouter } from "@tanstack/react-router";
import { useState } from "react";
import { FixAddress } from "../../components/deliveries/fix-address";
import { HandDeliveryForm } from "../../components/deliveries/hand-delivery-form";
import { Field } from "../../components/field";
import { errorText } from "../../components/lib/error-text";
import { requirePage } from "../../components/lib/require-page";
import { fixAddressFn, getDeliveries } from "../../console/deliveries.fns";
import type { DeliveryRow } from "../../shared/console";
import { allows } from "../../shared/permissions";
import { todayIn } from "../../shared/time-zone";

const MAX_ROWS = 500;
// The router keeps a refused date in the search next to the checked one, so every reader checks it again.
const dayOf = (search: { date?: string }, zone: string | null) => (isDate(search.date) ? search.date : todayIn(zone));
const isDate = (v: unknown): v is string => typeof v === "string" && /^\d{4}-\d{2}-\d{2}$/.test(v) && !Number.isNaN(Date.parse(v)) && new Date(v).toISOString().slice(0, 10) === v;

export const Route = createFileRoute("/_app/deliveries")({
  // A missing or bad date stays out of the search: filling it in here would make the router redirect plain /deliveries.
  validateSearch: (s: { date?: string; pin?: "not_found" }): { date?: string; pin?: "not_found" } => ({
    ...(isDate(s.date) ? { date: s.date } : {}),
    ...(s.pin === "not_found" ? { pin: "not_found" as const } : {}),
  }),
  beforeLoad: ({ context }) => requirePage(context.shell, "/deliveries"),
  // Deps see only the search, so a missing date stays undefined here and the loader fills it in from the zone.
  loaderDeps: ({ search }) => ({ date: isDate(search.date) ? search.date : undefined }),
  loader: ({ deps, context }) => getDeliveries({ data: { date: deps.date ?? todayIn(context.shell.timeZone) } }),
  component: Deliveries,
});

const PIN_TEXT = { found: "Found", pending: "Looking up", not_found: "Not found", doubtful: "Check" } as const;
const pinText = (r: DeliveryRow) => (r.pin === "found" && r.pinSource === "staff" ? "Placed by staff" : PIN_TEXT[r.pin]);

function Deliveries() {
  const rows = Route.useLoaderData();
  const search = Route.useSearch();
  const pin = search.pin === "not_found";
  const { shell } = Route.useRouteContext();
  const date = dayOf(search, shell.timeZone);
  const navigate = Route.useNavigate();
  const router = useRouter();
  const canWrite = allows(shell.roles, "delivery", "write");
  const [placing, setPlacing] = useState<DeliveryRow | null>(null);
  const matching = pin ? rows.filter((r) => r.pin === "not_found") : rows;
  return (
    <>
      <PageHeader
        crumbs={[{ label: "Deliveries" }]}
        description={`${pin ? `${matching.length} of ` : ""}${rows.length} ${rows.length === 1 ? "delivery" : "deliveries"} on ${date}${shell.timeZone === null ? " (UTC)" : ""}`}
        actions={
          <div className="flex flex-wrap items-end gap-3">
            <Field
              label="Day"
              type="date"
              value={date}
              onChange={(e) => isDate(e.target.value) && void navigate({ search: (prev) => ({ ...prev, date: e.target.value }) })}
            />
            {canWrite ? (
              <CreateDialog trigger="Add delivery" title="Add delivery">
                {(done) => (
                  <HandDeliveryForm
                    date={date}
                    saved={(day) => {
                      toast.success("Delivery added");
                      // On another day the new row is not on this page: go where it is.
                      void (day === date ? router.invalidate() : navigate({ search: (prev) => ({ ...prev, date: day }) })).then(done);
                    }}
                  />
                )}
              </CreateDialog>
            ) : null}
          </div>
        }
      />
      <div className="flex flex-wrap items-center gap-3 px-4 pb-3">
        <Button
          variant={pin ? "default" : "outline"}
          size="sm"
          aria-pressed={pin}
          onClick={() => void navigate({ search: (prev) => ({ ...prev, pin: pin ? undefined : "not_found" }) })}
        >
          Not found only
        </Button>
        {matching.length > MAX_ROWS ? <p className="text-sm text-muted-foreground">Showing the first {MAX_ROWS}.</p> : null}
      </div>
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
          { header: "From", cell: (r) => (r.from === "app" ? "An app" : "By hand"), secondary: true },
        ]}
        menu={(r) =>
          canWrite
            ? [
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
