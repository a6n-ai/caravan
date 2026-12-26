import { PageLoading } from "@foundry/navigation/page-loading";
import { LocalTime } from "@foundry/ui/admin/local-time";
import { PageHeader } from "@foundry/ui/admin/page-header";
import { Card, CardContent, CardHeader, CardTitle } from "@foundry/ui/card";
import { createFileRoute, Link } from "@tanstack/react-router";
import { Check, Circle } from "lucide-react";
import type { ReactNode } from "react";
import { requirePage } from "../../components/lib/require-page";
import { getDashboard } from "../../console/dashboard.fns";
import { activityText } from "../../shared/activity";
import type { DashboardPage } from "../../shared/console";
import { formatDay } from "../../shared/time-zone";

// Also shown while the page loads.
const Header = () => <PageHeader crumbs={[{ label: "Dashboard" }]} description="How things stand today." />;

export const Route = createFileRoute("/_app/dashboard")({
  beforeLoad: ({ context }) => requirePage(context.shell, "/dashboard"),
  loader: () => getDashboard(),
  pendingComponent: () => (
    <>
      <Header />
      <PageLoading layout="cards" stats={4} rows={3} className="px-4 pb-4" />
    </>
  ),
  component: Dashboard,
});

const link = "rounded-sm underline underline-offset-4 hover:decoration-2 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring";

const STEPS = [
  { key: "fields", label: "Choose your delivery fields", to: "/settings/delivery" },
  { key: "driver", label: "Add a driver", to: "/drivers" },
  { key: "app", label: "Connect an app", to: "/api-keys" },
] as const;

function Panel({ id, title, children, className }: { id: string; title: string; children: ReactNode; className?: string }) {
  return (
    <Card role="region" aria-labelledby={id} className={className}>
      <CardHeader>
        <CardTitle>
          <h2 id={id}>{title}</h2>
        </CardTitle>
      </CardHeader>
      <CardContent>{children}</CardContent>
    </Card>
  );
}

const Muted = ({ children }: { children: ReactNode }) => <p className="text-sm text-muted-foreground">{children}</p>;

function Dashboard() {
  const { today, apps, gettingStarted, activity } = Route.useLoaderData();
  const { shell } = Route.useRouteContext();
  const numbers = [
    ["Deliveries today", today.deliveries, "/deliveries", undefined],
    ["Drivers on shift", today.driversOnShift, "/drivers", undefined],
    ["Addresses being looked up", today.lookingUp, "/deliveries", { pin: "pending" }],
  ] as const;
  return (
    <>
      <Header />
      <div className="grid gap-4 p-4 pb-10 md:grid-cols-2">
        <Panel id="dash-today" title="Today" className="md:col-span-2">
          <p className="mb-3 text-sm text-muted-foreground">{formatDay(today.date)}{shell.timeZone === null ? " (UTC)" : ""}</p>
          <dl className="grid gap-4 sm:grid-cols-3">
            {numbers.map(([label, n, to, search]) => (
              <div key={label}>
                <dt className="text-sm text-muted-foreground">
                  <Link to={to} search={search} className={link}>
                    {label}
                  </Link>
                </dt>
                <dd className="text-2xl font-semibold tabular-nums">{n}</dd>
              </div>
            ))}
          </dl>
        </Panel>
        {today.notFound > 0 ? (
          <Panel id="dash-attention" title="Needs attention">
            <p>
              <Link to="/deliveries" search={{ pin: "not_found" }} className={link}>
                {today.notFound} {today.notFound === 1 ? "address" : "addresses"} could not be found
              </Link>
            </p>
          </Panel>
        ) : null}
        {apps ? <Apps apps={apps} zone={shell.timeZone} /> : null}
        {gettingStarted ? <Steps done={gettingStarted} /> : null}
        {activity ? (
          <Panel id="dash-activity" title="Recent activity" className="md:col-span-2">
            {activity.length ? (
              <ul className="grid gap-2">
                {activity.map((line, i) => (
                  <li key={i} className="flex flex-col gap-0.5 sm:flex-row sm:justify-between sm:gap-4">
                    <span className="min-w-0 break-words">{activityText(line)}</span>
                    <span className="shrink-0 text-sm text-muted-foreground">
                      <LocalTime at={new Date(line.at).getTime()} time />
                    </span>
                  </li>
                ))}
              </ul>
            ) : (
              <Muted>Nothing has happened yet.</Muted>
            )}
          </Panel>
        ) : null}
      </div>
    </>
  );
}

function Apps({ apps, zone }: { apps: NonNullable<DashboardPage["apps"]>; zone: string | null }) {
  return (
    <Panel id="dash-apps" title="Connected apps">
      {apps.length ? (
        <ul className="grid gap-3">
          {apps.map((app) => (
            <li key={app.id} className="min-w-0">
              <p className="break-words font-medium">{app.name}</p>
              <p className="text-sm text-muted-foreground">Last delivery received: {app.lastAt ? <LocalTime at={new Date(app.lastAt).getTime()} time /> : "Nothing yet"}</p>
            </li>
          ))}
        </ul>
      ) : (
        <Muted>No apps connected yet.</Muted>
      )}
      <p className="mt-3 text-sm">
        <Link to="/api-keys" className={link}>
          All apps
        </Link>
      </p>
    </Panel>
  );
}

function Steps({ done }: { done: NonNullable<DashboardPage["gettingStarted"]> }) {
  return (
    <Panel id="dash-start" title="Getting started">
      <ul className="grid gap-2">
        {STEPS.filter((s) => done[s.key] !== null).map((s) => (
          <li key={s.key} className="flex items-center gap-2">
            {done[s.key] ? <Check aria-hidden className="size-4 shrink-0" /> : <Circle aria-hidden className="size-4 shrink-0 text-muted-foreground" />}
            <Link to={s.to} className={link}>
              {s.label}
            </Link>
            <span className="text-sm text-muted-foreground">{done[s.key] ? "Done" : "To do"}</span>
          </li>
        ))}
      </ul>
    </Panel>
  );
}
