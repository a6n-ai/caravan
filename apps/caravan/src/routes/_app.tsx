import { createFileRoute, redirect, useLocation, useRouter } from "@tanstack/react-router";
import { useEffect } from "react";
import { ConsoleLayout } from "../components/console-layout";
import { onShellChange, shellCache } from "../components/lib/shell-cache";
import { pagesFor } from "../shared/pages";

export const Route = createFileRoute("/_app")({
  beforeLoad: async ({ location, preload }) => {
    const shell = await shellCache.get(location.href, { preload });
    if (!shell) throw redirect({ to: "/sign-in", search: { redirect: location.pathname } });
    // Every member has an account, drivers included; everything else needs a page their role can open.
    const own = location.pathname === "/account" && shell.organization;
    const adding = location.pathname === "/workspaces/new" && shell.canCreateWorkspace;
    if (!own && !adding && !pagesFor(shell.roles).length) throw redirect({ to: "/" });
    return { shell };
  },
  component: App,
});

function App() {
  const { shell } = Route.useRouteContext();
  const href = useLocation({ select: (l) => l.href });
  const router = useRouter();
  useEffect(() => {
    onShellChange(() => void router.invalidate());
    shellCache.seed(href, shell);
  }, []); // only the first load seeds; later loads fill the cache themselves
  return <ConsoleLayout shell={shell} />;
}
