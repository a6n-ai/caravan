import { ValidationError } from "@foundry/commons/errors";
import { EmptyState } from "@foundry/ui/admin/empty-state";
import { PageLoading } from "@foundry/navigation/page-loading";
import { PageHeader } from "@foundry/ui/admin/page-header";
import { Package, Route as RouteIcon } from "lucide-react";
import { CreateDialog } from "@foundry/ui/admin/create-dialog";
import { FormError } from "@foundry/ui/admin/form-error";
import { toast } from "@foundry/ui/toast";
import { createFileRoute, useRouter } from "@tanstack/react-router";
import { useEffect, useState } from "react";
import { DriverChoiceForm } from "../../components/plan/driver-choice-form";
import { PlanHeader } from "../../components/plan/plan-header";
import { NeedsPinCard, NotOnRouteCard, UnassignedCard } from "../../components/plan/plan-lists";
import { RouteCard } from "../../components/plan/route-card";
import { errorText } from "../../components/lib/error-text";
import { requirePage } from "../../components/lib/require-page";
import { DeliveryMapLazy } from "../../components/map/delivery-map-lazy";
import { getPlan, moveStopFn, placeFn, planFn, publishFn } from "../../console/plan.fns";
import type { PlanPage, PlanRouteRow, PlanStopRow } from "../../shared/console";
import { loaderDepsOf } from "../../shared/delivery-view";
import { allows } from "../../shared/permissions";
import { parsePlanSearch, routePins, totalsLine, type PlanSearch } from "../../shared/plan-view";
import { isDate, shownDay } from "../../shared/shown-day";
import { todayIn } from "../../shared/time-zone";

export const Route = createFileRoute("/_app/plan")({
  validateSearch: (s: PlanSearch): PlanSearch => parsePlanSearch(s),
  beforeLoad: ({ context }) => requirePage(context.shell, "/plan"),
  // Deps see only the day, so a missing date stays undefined here and the loader fills it in from the zone.
  loaderDeps: ({ search }) => loaderDepsOf(search),
  loader: ({ deps, context }) => getPlan({ data: { date: deps.date ?? todayIn(context.shell.timeZone) } }),
  pendingComponent: () => (
    <>
      <PageHeader crumbs={[{ label: "Plan" }]} />
      <PageLoading layout="list" className="px-4 pb-4" />
    </>
  ),
  component: Plan,
});

type Named = PlanPage["needsPin"][number];

function Plan() {
  const page = Route.useLoaderData();
  const search = Route.useSearch();
  const { shell } = Route.useRouteContext();
  const navigate = Route.useNavigate();
  const router = useRouter();
  const canWrite = allows(shell.roles, "route", "write");
  const date = shownDay(search.date, page.date);
  const [selected, setSelected] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [moving, setMoving] = useState<{ stop: PlanStopRow; from: PlanRouteRow } | null>(null);
  const [placing, setPlacing] = useState<Named | null>(null);
  useEffect(() => {
    setSelected(null);
    setError(null);
  }, [page.date]);
  const goTo = (day: string | undefined) => void navigate({ search: { date: day } });

  // The page is reloaded after every write, failed or not: a refusal such as "the plan changed" means the screen is out of date.
  async function write(action: () => Promise<unknown>, done?: string) {
    setBusy(true);
    setError(null);
    try {
      await action();
      if (done) toast.success(done);
    } catch (e) {
      // Shown on the page as well as in any dialog that asked, so it stays after the dialog closes.
      const text = errorText(e);
      setError(text);
      throw Object.assign(new ValidationError(text), { cause: e });
    } finally {
      await router.invalidate().catch(() => undefined);
      setBusy(false);
    }
  }
  const direct = (action: () => Promise<unknown>) => write(action).catch(() => undefined);

  const plan = page.plan;
  const pins = routePins(page);
  const routes = plan?.routes ?? [];
  const drivers = page.drivers;
  const moveWithin = (stop: PlanStopRow, from: PlanRouteRow, position: number) =>
    direct(() => moveStopFn({ data: { date: page.date, externalId: stop.externalId, toDriverId: from.driver.driverId, position } }));

  return (
    <>
      <PlanHeader
        page={page}
        isToday={date === todayIn(shell.timeZone)}
        canWrite={canWrite}
        busy={busy}
        onDay={goTo}
        // With no day in the search the address does not change, so the loader would not run again: reload instead.
        onToday={() => (isDate(search.date) ? goTo(undefined) : void router.invalidate())}
        plan={(driverIds, even) =>
          write(async () => {
            const made = await planFn({ data: { date: page.date, driverIds, even } });
            toast.success(`${made.stops} ${made.stops === 1 ? "stop" : "stops"} planned on ${made.routes} ${made.routes === 1 ? "route" : "routes"}${made.unassigned ? `, ${made.unassigned} could not be placed` : ""}`);
          })
        }
        publish={(anyway) => write(() => publishFn({ data: { date: page.date, anyway } }), "Routes published")}
      />
      <div className="grid gap-4 px-4 pb-6">
        <FormError error={error} />
        {page.deliveries === 0 ? <div className="rounded-lg border">
            <EmptyState icon={Package} title="No deliveries on this day" description="Add deliveries first, then plan the routes." />
          </div> : null}
        {plan ? (
          <>
            <p className="text-sm text-muted-foreground">{totalsLine(page)}</p>
            {pins.length ? (
              <DeliveryMapLazy pins={pins} selected={selected} onSelect={setSelected} />
            ) : (
              <p className="rounded-lg border py-6 text-center text-sm text-muted-foreground">No stops with a pin to show on the map.</p>
            )}
            {routes.length === 0 ? <p className="rounded-lg border py-6 text-center text-sm text-muted-foreground">No routes in this plan.</p> : null}
            <div className="grid gap-4 lg:grid-cols-2">
              {routes.map((r, i) => (
                <RouteCard
                  key={r.driver.driverId}
                  route={r}
                  index={i}
                  page={page}
                  selected={selected}
                  canWrite={canWrite}
                  busy={busy}
                  handlers={{ moveTo: (stop, from) => setMoving({ stop, from }), within: moveWithin }}
                />
              ))}
            </div>
            <UnassignedCard rows={plan.unassigned} canPlace={canWrite && drivers.length > 0} busy={busy} place={setPlacing} />
            <NotOnRouteCard rows={plan.notOnRoute} canPlace={canWrite && drivers.length > 0} busy={busy} place={setPlacing} />
          </>
        ) : page.deliveries > 0 ? (
          <div className="rounded-lg border">
            <EmptyState icon={RouteIcon} title="Nothing is planned for this day yet" description="A plan puts each delivery on a driver's route." />
          </div>
        ) : null}
        {page.deliveries > 0 || plan ? <NeedsPinCard date={page.date} rows={page.needsPin} /> : null}
      </div>
      <CreateDialog open={moving !== null} onOpenChange={(open) => !open && setMoving(null)} title="Move to another driver">
        {(done) =>
          moving ? (
            <DriverChoiceForm
              drivers={drivers.filter((d) => d.driverId !== moving.from.driver.driverId)}
              routes={routes}
              submitLabel="Move"
              save={(toDriverId, position) => write(() => moveStopFn({ data: { date: page.date, externalId: moving.stop.externalId, toDriverId, position } }), "Stop moved")}
              done={done}
            />
          ) : null
        }
      </CreateDialog>
      <CreateDialog open={placing !== null} onOpenChange={(open) => !open && setPlacing(null)} title="Place on a route">
        {(done) =>
          placing ? (
            <DriverChoiceForm
              drivers={drivers}
              submitLabel="Place"
              save={(toDriverId) => write(() => placeFn({ data: { date: page.date, externalId: placing.externalId, toDriverId } }), "Delivery placed at the end of the route")}
              done={done}
            />
          ) : null
        }
      </CreateDialog>
    </>
  );
}
