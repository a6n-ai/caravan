import { AppShell } from "@foundry/ui/admin/app-shell";
import { ConsoleRouterProvider } from "@foundry/ui/admin/router";
import { UserMenu } from "@foundry/ui/admin/user-menu";
import { DropdownMenuItem } from "@foundry/ui/dropdown-menu";
import { Link, Outlet } from "@tanstack/react-router";
import { Building2, KeyRound, LayoutDashboard, LayoutGrid, Package, Route, Settings, ShieldCheck, Truck, Users, UsersRound } from "lucide-react";
import type { Shell } from "../shared/console";
import { CommandPalette } from "./command-palette";
import { menuFor, type ConsolePath, type MenuItem } from "../shared/pages";
import { THEME_KEY } from "../shared/theme";
import { signOut } from "./lib/auth-fetch";
import { ShellOrgSwitcher } from "./org-switcher";
import { tanstackConsoleRouter } from "./router-adapter";

const ICONS: Record<ConsolePath, typeof Truck> = { "/dashboard": LayoutDashboard, "/deliveries": Package, "/plan": Route, "/drivers": Truck, "/settings/members": Users, "/settings/teams": UsersRound, "/settings/roles": ShieldCheck, "/settings/workspace": Building2, "/api-keys": KeyRound, "/settings": Settings, "/settings/delivery": Truck };

export function ConsoleLayout({ shell }: { shell: Shell }) {
  const withIcon = (item: MenuItem) => ({ ...item, icon: item.label === "Overview" ? LayoutGrid : ICONS[item.to] });
  const nav = menuFor(shell.roles).map((items) => ({ items: items.map((item) => ({ ...withIcon(item), children: item.children?.map(withIcon) })) }));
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
        userMenu={
          <UserMenu email={shell.user.email} name={shell.user.name} themeKey={THEME_KEY} onSignOut={() => void signOut()}>
            <DropdownMenuItem render={<Link to="/account" />}>Account</DropdownMenuItem>
          </UserMenu>
        }
      >
        <Outlet />
      </AppShell>
    </ConsoleRouterProvider>
  );
}
