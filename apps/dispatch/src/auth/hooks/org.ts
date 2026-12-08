import { APIError } from "better-auth/api";
import { ensureDriversTeam } from "../../core/drivers-team";
import type { Env } from "../../env";
import { DRIVERS_TEAM } from "../../shared/roles";

const isDriversName = (name: unknown) => typeof name === "string" && name.trim().toLowerCase() === DRIVERS_TEAM.toLowerCase();

const refuse = () => {
  throw new APIError("FORBIDDEN", { message: `The ${DRIVERS_TEAM} team cannot be changed, and no other team can take its name` });
};

export const organizationHooks = (env: Env) => ({
  afterCreateOrganization: async ({ organization }: { organization: { id: string } }) => {
    try {
      await ensureDriversTeam(env, organization.id);
    } catch (error) {
      // Best effort: the seed calls it again.
      console.error(`drivers team failed: ${error instanceof Error ? error.message : "unknown"}`);
    }
  },
  beforeCreateTeam: async ({ team }: { team: { name: string } }) => {
    if (isDriversName(team.name)) refuse();
  },
  beforeUpdateTeam: async ({ team, updates }: { team: { name: string }; updates: { name?: string } }) => {
    if (isDriversName(team.name) || isDriversName(updates.name)) refuse();
  },
  beforeDeleteTeam: async ({ team }: { team: { name: string } }) => {
    if (isDriversName(team.name)) refuse();
  },
});
