export const ORG_ROLES = ["owner", "admin", "dispatcher", "driver"] as const;
export type OrgRole = (typeof ORG_ROLES)[number];

export const DRIVERS_TEAM = "Drivers";

/** member.role is a comma-separated list; a name we do not know grants nothing. */
export const parseRoles = (raw: string | null | undefined): OrgRole[] =>
  (raw ?? "")
    .split(",")
    .map((r) => r.trim())
    .filter((r): r is OrgRole => (ORG_ROLES as readonly string[]).includes(r));
