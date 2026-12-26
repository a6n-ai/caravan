import { PageLoading } from "@foundry/navigation/page-loading";
import { PageHeader } from "@foundry/ui/admin/page-header";
import { createFileRoute } from "@tanstack/react-router";
import { FieldList } from "../../components/settings/field-list";
import { RetentionForm } from "../../components/settings/retention-form";
import { StartPointForm } from "../../components/settings/start-point-form";
import { TimeZoneForm } from "../../components/settings/time-zone-form";
import { requirePage } from "../../components/lib/require-page";
import { getFieldSettings, getRetention, getStartPoint } from "../../console/settings.fns";

// Also shown while the page loads.
const Header = () => <PageHeader crumbs={[{ label: "Settings" }]} description="What a delivery holds, the time zone, the start point, and how long customer details are kept." />;

export const Route = createFileRoute("/_app/settings/delivery")({
  beforeLoad: ({ context }) => requirePage(context.shell, "/settings/delivery"),
  loader: async () => {
    const [fields, days, start] = await Promise.all([getFieldSettings(), getRetention(), getStartPoint()]);
    return { fields, days, start };
  },
  pendingComponent: () => (
    <>
      <Header />
      <PageLoading layout="form" className="px-4 pb-4" />
    </>
  ),
  component: Settings,
});

function Settings() {
  const { fields, days, start } = Route.useLoaderData();
  const { timeZone: zone } = Route.useRouteContext().shell;
  return (
    <>
      <Header />
      <section className="grid gap-3 pb-10" aria-labelledby="delivery-fields">
        <div className="px-4">
          <h2 id="delivery-fields" className="text-lg font-medium">
            Delivery fields
          </h2>
          <p className="text-sm text-muted-foreground">Choose which details a delivery needs. Apps read the current list when they send.</p>
        </div>
        <FieldList key={fields.version} saved={fields.settings} />
      </section>
      <section className="grid gap-3 border-t pt-8 pb-10" aria-labelledby="time-zone">
        <div className="px-4">
          <h2 id="time-zone" className="text-lg font-medium">
            Time zone
          </h2>
          <p className="text-sm text-muted-foreground">Sets which day counts as today, and when customer details are cleared. Times show in each reader's own zone.</p>
        </div>
        <TimeZoneForm key={zone ?? ""} zone={zone} />
      </section>
      <section className="grid gap-3 border-t pt-8 pb-10" aria-labelledby="start-point">
        <div className="px-4">
          <h2 id="start-point" className="text-lg font-medium">
            Start point
          </h2>
          <p className="text-sm text-muted-foreground">Where drivers start their day. Routes will begin here.</p>
        </div>
        <StartPointForm value={start} />
      </section>
      <section className="grid gap-3 border-t pt-8 pb-10" aria-labelledby="customer-details">
        <div className="px-4">
          <h2 id="customer-details" className="text-lg font-medium">
            Customer details
          </h2>
          <p className="text-sm text-muted-foreground">
            This many days after the delivery date, a delivery keeps only its id, update number, date and source. Deliveries still ahead are never cleared.
          </p>
        </div>
        <RetentionForm key={days} days={days} />
      </section>
    </>
  );
}
