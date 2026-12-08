import type { OrgRole } from "../shared/roles";

/** Who is acting. The transport checks the session or key once and builds this. */
export type Principal = { organizationId: string; userId: string; roles: OrgRole[] };

// A separate type, so a key can never be handed to something that acts as a person. It holds no role.
export type KeyPrincipal = { organizationId: string; keyId: string; userId: null; roles: [] };
