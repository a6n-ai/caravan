import { AppShell } from "@foundry/ui/admin/app-shell";
import { ConsoleRouterProvider } from "@foundry/ui/admin/router";
import { UserMenu } from "@foundry/ui/admin/user-menu";
import { Outlet } from "@tanstack/react-router";
import { KeyRound, LayoutDashboard, Package, Route, Settings, Truck, Users } from "lucide-react";
import type { Shell } from "../shared/console";
import { CommandPalette } from "./command-palette";
import { pagesFor, type ConsolePath } from "../shared/pages";
import { THEME_KEY } from "../shared/theme";
import { signOut } from "./lib/auth-fetch";
import { ShellOrgSwitcher } from "./org-switcher";
import { tanstackConsoleRouter } from "./router-adapter";

const ICONS: Record<ConsolePath, typeof Truck> = { "/dashboard": LayoutDashboard, "/deliveries": Package, "/plan": Route, "/drivers": Truck, "/members": Users, "/api-keys": KeyRound, "/settings": Settings };

// Pages that live inside Settings: the sidebar drills into them, as Relay's does.
const SECTION: ReadonlyMap<ConsolePath, string> = new Map([["/settings", "Delivery"], ["/members", "Members"]]);

export function ConsoleLayout({ shell }: { shell: Shell }) {
  const pages = pagesFor(shell.roles).map(({ to, label }) => ({ to, label, icon: ICONS[to] }));
  const work = pages.filter((p) => p.to !== "/api-keys" && !SECTION.has(p.to));
  const settings = pages.filter((p) => SECTION.has(p.to)).map((p) => ({ ...p, label: SECTION.get(p.to)!, exact: true }));
  const setup = [
    ...pages.filter((p) => p.to === "/api-keys"),
    ...(settings.length > 0 ? [{ to: "/settings", label: "Settings", icon: Settings, children: settings }] : []),
  ];
  const nav = [{ items: work }, { items: setup }].filter((group) => group.items.length > 0);
  return (
    <ConsoleRouterProvider router={tanstackConsoleRouter}>
      <AppShell
        appName="Caravan"
        variant="inset"
        scope={shell.organization?.name}
        brand={
          <>
            <ShellOrgSwitcher shell={shell} />
            <CommandPalette shell={shell} />
          </>
        }
        nav={nav}
        userMenu={<UserMenu email={shell.user.email} name={shell.user.name} themeKey={THEME_KEY} onSignOut={() => void signOut()} />}
      >
        <Outlet />
      </AppShell>
    </ConsoleRouterProvider>
  );
}
