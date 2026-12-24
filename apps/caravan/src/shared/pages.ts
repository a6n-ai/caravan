import { allows } from "./permissions";
import type { OrgRole } from "./roles";

export const CONSOLE_PAGES = [
  { to: "/dashboard", label: "Dashboard", resource: "delivery", action: "read" },
  { to: "/deliveries", label: "Deliveries", resource: "delivery", action: "read" },
  { to: "/plan", label: "Plan", resource: "route", action: "read" },
  { to: "/drivers", label: "Drivers", resource: "driver", action: "read" },
  { to: "/settings/members", label: "Members", resource: "member", action: "update" },
  { to: "/settings/teams", label: "Teams", resource: "team", action: "update" },
  { to: "/settings/roles", label: "Roles", resource: "organization", action: "update" },
  { to: "/settings/workspace", label: "Workspace", resource: "organization", action: "update" },
  { to: "/api-keys", label: "Connected apps", resource: "apikey", action: "manage" },
  { to: "/settings", label: "Settings", resource: "settings", action: "manage" },
  { to: "/settings/delivery", label: "Delivery settings", resource: "settings", action: "manage" },
] as const;

export type ConsolePath = (typeof CONSOLE_PAGES)[number]["to"];

export const pagesFor = (roles: readonly OrgRole[]) => CONSOLE_PAGES.filter((page) => allows(roles, page.resource, page.action));

// Pages that live inside Settings: the sidebar drills into them.
const SETTINGS_PAGES: Partial<Record<ConsolePath, string>> = { "/settings/members": "Members", "/settings/teams": "Teams", "/settings/roles": "Roles", "/settings/workspace": "Workspace", "/settings/delivery": "Delivery" };

export type MenuItem = { to: ConsolePath; label: string; exact?: boolean; children?: MenuItem[] };

/** The sidebar's groups: the daily work, then setup, with Settings as one section. */
export function menuFor(roles: readonly OrgRole[]): MenuItem[][] {
  const pages: MenuItem[] = pagesFor(roles).map(({ to, label }) => ({ to, label }));
  const sections = pages.flatMap((p) => (SETTINGS_PAGES[p.to] ? [{ to: p.to, label: SETTINGS_PAGES[p.to]!, exact: true }] : []));
  // The directory leads the section, so Settings opens on it.
  const inside: MenuItem[] = sections.length ? [{ to: "/settings", label: "Overview", exact: true }, ...sections] : [];
  const work = pages.filter((p) => !SETTINGS_PAGES[p.to] && p.to !== "/settings" && p.to !== "/api-keys");
  const setup: MenuItem[] = [...pages.filter((p) => p.to === "/api-keys"), ...(inside.length ? [{ to: "/settings" as const, label: "Settings", children: inside }] : [])];
  return [work, setup].filter((group) => group.length > 0);
}
