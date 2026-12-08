import type { Env } from "../env";

export const orgFor = (env: Env, organizationId: string) => env.ORG.get(env.ORG.idFromName(organizationId));
