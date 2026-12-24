import { ForbiddenError, NotFoundError } from "@foundry/commons/errors";
import { and, eq } from "drizzle-orm";
import { createAuth } from "../auth";
import { securityDb } from "../db/security/client";
import { member, team, teamMember, user } from "../db/security/schema";
import type { Env } from "../env";
import type { TeamsPage } from "../shared/console";
import { allows } from "../shared/permissions";
import { DRIVERS_TEAM, parseRoles } from "../shared/roles";
import { authCall } from "./members";
import type { Principal } from "./principal";

function assertTeam(p: Principal, action: "create" | "update" | "delete"): void {
  if (!allows(p.roles, "team", action)) throw new ForbiddenError();
}

// Another organization's team is a 404. Drivers follows the driver role, so nobody edits it by hand.
async function editableTeam(env: Env, p: Principal, teamId: string): Promise<void> {
  const [row] = await securityDb(env)
    .select({ name: team.name })
    .from(team)
    .where(and(eq(team.id, teamId), eq(team.organizationId, p.organizationId)));
  if (!row) throw new NotFoundError();
  if (row.name === DRIVERS_TEAM) throw new ForbiddenError();
}

async function ownPerson(env: Env, p: Principal, userId: string): Promise<void> {
  const [row] = await securityDb(env)
    .select({ id: member.id })
    .from(member)
    .where(and(eq(member.userId, userId), eq(member.organizationId, p.organizationId)));
  if (!row) throw new NotFoundError();
}

export async function listTeams(env: Env, p: Principal): Promise<TeamsPage> {
  assertTeam(p, "update");
  const db = securityDb(env);
  const teams = await db.select({ id: team.id, name: team.name }).from(team).where(eq(team.organizationId, p.organizationId)).orderBy(team.name);
  const people = await db
    .select({ id: user.id, name: user.name, email: user.email, role: member.role })
    .from(member)
    .innerJoin(user, eq(user.id, member.userId))
    .where(eq(member.organizationId, p.organizationId))
    .orderBy(user.name);
  const rows = await db
    .select({ teamId: teamMember.teamId, userId: user.id, name: user.name })
    .from(teamMember)
    .innerJoin(team, eq(team.id, teamMember.teamId))
    .innerJoin(user, eq(user.id, teamMember.userId))
    .where(eq(team.organizationId, p.organizationId))
    .orderBy(user.name);
  return {
    people: people.map((person) => ({ ...person, role: parseRoles(person.role)[0] ?? null })),
    teams: teams.map((t) => ({
      ...t,
      locked: t.name === DRIVERS_TEAM,
      members: rows.filter((r) => r.teamId === t.id).map(({ userId, name }) => ({ userId, name })),
    })),
  };
}

export async function createTeam(env: Env, p: Principal, headers: Headers, name: string): Promise<void> {
  assertTeam(p, "create");
  await authCall(() => createAuth(env).api.createTeam({ headers, body: { name: name.trim(), organizationId: p.organizationId } }));
}

export async function renameTeam(env: Env, p: Principal, headers: Headers, teamId: string, name: string): Promise<void> {
  assertTeam(p, "update");
  await editableTeam(env, p, teamId);
  await authCall(() => createAuth(env).api.updateTeam({ headers, body: { teamId, data: { name: name.trim(), organizationId: p.organizationId } } }));
}

export async function removeTeam(env: Env, p: Principal, headers: Headers, teamId: string): Promise<void> {
  assertTeam(p, "delete");
  await editableTeam(env, p, teamId);
  await authCall(() => createAuth(env).api.removeTeam({ headers, body: { teamId, organizationId: p.organizationId } }));
}

export async function addTeamMember(env: Env, p: Principal, headers: Headers, teamId: string, userId: string): Promise<void> {
  assertTeam(p, "update");
  await editableTeam(env, p, teamId);
  await ownPerson(env, p, userId);
  await authCall(() => createAuth(env).api.addTeamMember({ headers, body: { teamId, userId } }));
}

export async function removeTeamMember(env: Env, p: Principal, headers: Headers, teamId: string, userId: string): Promise<void> {
  assertTeam(p, "update");
  await editableTeam(env, p, teamId);
  await authCall(() => createAuth(env).api.removeTeamMember({ headers, body: { teamId, userId } }));
}
