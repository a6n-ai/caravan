import type { OrgRole } from "../shared/roles";

/** Who is acting. The transport checks the session or key once and builds this. */
export type Principal = { organizationId: string; userId: string; roles: OrgRole[]; keyId?: string };
