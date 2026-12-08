export const ORG_ROLES = ["owner", "admin", "dispatcher", "driver"] as const;
export type OrgRole = (typeof ORG_ROLES)[number];

export const DRIVERS_TEAM = "Drivers";
