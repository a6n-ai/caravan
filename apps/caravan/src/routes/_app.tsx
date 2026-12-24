import { createFileRoute, redirect } from "@tanstack/react-router";
import { ConsoleLayout } from "../components/console-layout";
import { getShell } from "../console/shell.fns";
import { pagesFor } from "../shared/pages";

export const Route = createFileRoute("/_app")({
  beforeLoad: async ({ location }) => {
    const shell = await getShell();
    if (!shell) throw redirect({ to: "/sign-in", search: { redirect: location.pathname } });
    // Every member has an account, drivers included; everything else needs a page their role can open.
    const own = location.pathname === "/account" && shell.organization;
    if (!own && !pagesFor(shell.roles).length) throw redirect({ to: "/" });
    return { shell };
  },
  component: App,
});

function App() {
  const { shell } = Route.useRouteContext();
  return <ConsoleLayout shell={shell} />;
}
