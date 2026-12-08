import { securityDb } from "../db/security/client";
import { team } from "../db/security/schema";
import type { Env } from "../env";
import { sha256Hex } from "../shared/hash";
import { DRIVERS_TEAM } from "../shared/roles";

// The id comes from the organization, so calling twice, even at once, leaves one team.
export async function ensureDriversTeam(env: Env, organizationId: string): Promise<string> {
  const id = `tea_${(await sha256Hex(organizationId)).slice(0, 12)}`;
  await securityDb(env).insert(team).values({ id, name: DRIVERS_TEAM, organizationId }).onConflictDoNothing({ target: team.id });
  return id;
}
