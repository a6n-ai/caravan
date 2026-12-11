import { allows } from "./permissions";
import type { OrgRole } from "./roles";

export const CONSOLE_PAGES = [
  { to: "/dashboard", label: "Dashboard", resource: "delivery", action: "read" },
  { to: "/deliveries", label: "Deliveries", resource: "delivery", action: "read" },
  { to: "/plan", label: "Plan", resource: "route", action: "read" },
  { to: "/drivers", label: "Drivers", resource: "driver", action: "read" },
  { to: "/members", label: "Members", resource: "member", action: "update" },
  { to: "/api-keys", label: "Connected apps", resource: "apikey", action: "manage" },
  { to: "/settings", label: "Settings", resource: "settings", action: "manage" },
] as const;

export type ConsolePath = (typeof CONSOLE_PAGES)[number]["to"];

export const pagesFor = (roles: readonly OrgRole[]) => CONSOLE_PAGES.filter((page) => allows(roles, page.resource, page.action));
