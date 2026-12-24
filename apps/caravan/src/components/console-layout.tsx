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

// Set apart from the daily work, under a divider.
const ADMIN: ReadonlySet<ConsolePath> = new Set(["/members", "/api-keys", "/settings"]);

export function ConsoleLayout({ shell }: { shell: Shell }) {
  const items = pagesFor(shell.roles).map(({ to, label }) => ({ to, label, icon: ICONS[to] }));
  const nav = [{ items: items.filter((i) => !ADMIN.has(i.to)) }, { items: items.filter((i) => ADMIN.has(i.to)) }].filter((group) => group.items.length > 0);
  return (
    <ConsoleRouterProvider router={tanstackConsoleRouter}>
      <AppShell
        appName="Caravan"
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
