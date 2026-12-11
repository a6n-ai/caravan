import type { OrgRole } from "./roles";

const OA = ["owner", "admin"] as const;
const OAD = ["owner", "admin", "dispatcher"] as const;

// The one table: resource, action, roles that hold it. auth/permissions.ts builds Better Auth's roles from it.
export const ORG_PERMISSIONS = {
  organization: { update: OA, delete: ["owner"] },
  member: { create: OA, update: OA, delete: OA },
  invitation: { create: OA, cancel: OA },
  team: { create: OA, update: OA, delete: OA },
  driver: { read: OAD, write: OAD },
  apikey: { manage: OA },
  delivery: { read: OAD, write: OAD },
  route: { read: OAD, write: OAD },
  settings: { manage: OA },
} as const satisfies Record<string, Record<string, readonly OrgRole[]>>;

export type Resource = keyof typeof ORG_PERMISSIONS;

const TABLE: Record<string, Record<string, readonly OrgRole[]>> = ORG_PERMISSIONS;

export const allows = (roles: readonly OrgRole[], resource: Resource, action: string): boolean =>
  roles.some((role) => TABLE[resource][action]?.includes(role) ?? false);

// Nobody gives access wider than their own, and only someone who manages members gives any (same rule as Relay).
export const canAssign = (actor: readonly OrgRole[], target: OrgRole): boolean =>
  allows(actor, "member", "update") &&
  Object.values(TABLE).every((actions) => Object.values(actions).every((holders) => !holders.includes(target) || actor.some((r) => holders.includes(r))));
