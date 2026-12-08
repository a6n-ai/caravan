import { createAccessControl } from "better-auth/plugins/access";
import { ORG_PERMISSIONS } from "../shared/permissions";
import { ORG_ROLES, type OrgRole } from "../shared/roles";

const entries = Object.entries(ORG_PERMISSIONS) as [string, Record<string, readonly OrgRole[]>][];

export const orgAc = createAccessControl(Object.fromEntries(entries.map(([resource, actions]) => [resource, Object.keys(actions)])));

const statementsOf = (role: OrgRole) =>
  Object.fromEntries(
    entries
      .map(([resource, actions]) => [resource, Object.keys(actions).filter((a) => actions[a].includes(role))] as const)
      .filter(([, granted]) => granted.length > 0),
  );

export const orgRoles = Object.fromEntries(ORG_ROLES.map((r) => [r, orgAc.newRole(statementsOf(r))])) as Record<OrgRole, ReturnType<typeof orgAc.newRole>>;
