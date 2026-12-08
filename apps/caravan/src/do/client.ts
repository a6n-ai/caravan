import type { Env } from "../env";

// The hint counts only on a store's very first lookup, which is the seed's.
export const orgFor = (env: Env, organizationId: string, locationHint?: DurableObjectLocationHint) =>
  env.ORG.get(env.ORG.idFromName(organizationId), locationHint && { locationHint });
