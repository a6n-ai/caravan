import { PageHeader } from "@foundry/console/page-header";
import { createFileRoute } from "@tanstack/react-router";
import { requirePage } from "../../components/lib/require-page";

// The planning screen itself arrives with the next task; the doors behind it are in console/plan.fns.ts.
export const Route = createFileRoute("/_app/plan")({
  beforeLoad: ({ context }) => requirePage(context.shell, "/plan"),
  component: () => <PageHeader crumbs={[{ label: "Plan" }]} description="Plan a day's routes." />,
});
