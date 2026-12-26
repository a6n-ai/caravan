import { AppShell } from "@foundry/ui/admin/app-shell";
import { ConsoleRouterProvider } from "@foundry/ui/admin/router";
import { UserMenu } from "@foundry/ui/admin/user-menu";
import { Outlet } from "@tanstack/react-router";
import { KeyRound, LayoutDashboard, Package, Route, Settings, Truck, Users } from "lucide-react";
import type { Shell } from "../shared/console";
import { pagesFor, type ConsolePath } from "../shared/pages";
import { THEME_KEY } from "../shared/theme";
import { signOut } from "./lib/auth-fetch";
import { ShellOrgSwitcher } from "./org-switcher";
import { tanstackConsoleRouter } from "./router-adapter";

const ICONS: Record<ConsolePath, typeof Truck> = { "/dashboard": LayoutDashboard, "/deliveries": Package, "/plan": Route, "/drivers": Truck, "/members": Users, "/api-keys": KeyRound, "/settings": Settings };

export function ConsoleLayout({ shell }: { shell: Shell }) {
  const nav = [{ items: pagesFor(shell.roles).map(({ to, label }) => ({ to, label, icon: ICONS[to] })) }];
  return (
    <ConsoleRouterProvider router={tanstackConsoleRouter}>
      <AppShell
        appName="Caravan"
        brand={<ShellOrgSwitcher shell={shell} />}
        nav={nav}
        userMenu={<UserMenu email={shell.user.email} name={shell.user.name} themeKey={THEME_KEY} onSignOut={() => void signOut()} />}
      >
        <Outlet />
      </AppShell>
    </ConsoleRouterProvider>
  );
}
