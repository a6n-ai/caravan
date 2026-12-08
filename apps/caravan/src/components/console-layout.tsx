import { AppShell } from "@foundry/console/app-shell";
import { ConsoleRouterProvider } from "@foundry/console/router";
import { Button } from "@foundry/ui/button";
import { Outlet } from "@tanstack/react-router";
import { KeyRound, Truck, Users } from "lucide-react";
import type { Shell } from "../shared/console";
import { pagesFor, type ConsolePath } from "../shared/pages";
import { signOut } from "./lib/auth-fetch";
import { OrgSwitcher } from "./org-switcher";
import { tanstackConsoleRouter } from "./router-adapter";

const ICONS: Record<ConsolePath, typeof Truck> = { "/drivers": Truck, "/members": Users, "/api-keys": KeyRound };

export function ConsoleLayout({ shell }: { shell: Shell }) {
  const nav = [{ items: pagesFor(shell.roles).map(({ to, label }) => ({ to, label, icon: ICONS[to] })) }];
  return (
    <ConsoleRouterProvider router={tanstackConsoleRouter}>
      <AppShell
        appName="Caravan"
        brand={<OrgSwitcher shell={shell} />}
        nav={nav}
        user={shell.user}
        userMenu={
          <Button variant="ghost" onClick={() => void signOut()}>
            Sign out
          </Button>
        }
      >
        <Outlet />
      </AppShell>
    </ConsoleRouterProvider>
  );
}
