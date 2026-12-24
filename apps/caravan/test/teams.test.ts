import { env } from "cloudflare:test";
import { beforeAll, describe, expect, it } from "vitest";
import { teamsPage } from "../src/console/ops";
import { addTeamMember, createTeam, listTeams, removeTeam, removeTeamMember, renameTeam } from "../src/services/teams";
import { join, org } from "./console-helpers";
import { applyMigrations } from "./migrate";

beforeAll(applyMigrations);

describe("teams", () => {
  it("creates, fills, renames and deletes a team", async () => {
    const { organizationId, owner } = await org("teams-happy");
    const cook = await join(organizationId, "cook@teams-happy.example", "dispatcher");
    await createTeam(env, owner.p, owner.headers, "Kitchen");
    const find = async (name: string) => (await listTeams(env, owner.p)).teams.find((t) => t.name === name);
    const { id } = (await find("Kitchen"))!;
    await addTeamMember(env, owner.p, owner.headers, id, cook.p.userId);
    expect((await find("Kitchen"))!.members.map((m) => m.userId)).toEqual([cook.p.userId]);
    await removeTeamMember(env, owner.p, owner.headers, id, cook.p.userId);
    expect((await find("Kitchen"))!.members).toEqual([]);
    await renameTeam(env, owner.p, owner.headers, id, "Packing");
    expect(await find("Packing")).toBeDefined();
    await removeTeam(env, owner.p, owner.headers, id);
    expect(await find("Packing")).toBeUndefined();
  });

  it("locks Drivers against members, rename, delete and copies of its name", async () => {
    const { organizationId, owner } = await org("teams-drivers");
    const driver = await join(organizationId, "d@teams-drivers.example", "driver");
    const drivers = (await listTeams(env, owner.p)).teams.find((t) => t.name === "Drivers")!;
    expect(drivers.locked).toBe(true);
    for (const attempt of [
      addTeamMember(env, owner.p, owner.headers, drivers.id, owner.p.userId),
      removeTeamMember(env, owner.p, owner.headers, drivers.id, driver.p.userId),
      renameTeam(env, owner.p, owner.headers, drivers.id, "Vans"),
      removeTeam(env, owner.p, owner.headers, drivers.id),
      createTeam(env, owner.p, owner.headers, " drivers "),
    ])
      await expect(attempt).rejects.toMatchObject({ status: 403 });
  });

  it("hides another organization's team and refuses its people", async () => {
    const mine = await org("teams-mine");
    const theirs = await org("teams-theirs");
    await createTeam(env, mine.owner.p, mine.owner.headers, "Mine");
    const { id } = (await listTeams(env, mine.owner.p)).teams.find((t) => t.name === "Mine")!;
    await expect(renameTeam(env, theirs.owner.p, theirs.owner.headers, id, "Taken")).rejects.toMatchObject({ status: 404 });
    await expect(removeTeam(env, theirs.owner.p, theirs.owner.headers, id)).rejects.toMatchObject({ status: 404 });
    await expect(addTeamMember(env, mine.owner.p, mine.owner.headers, id, theirs.owner.p.userId)).rejects.toMatchObject({ status: 404 });
    expect((await listTeams(env, theirs.owner.p)).teams.map((t) => t.name)).toEqual(["Drivers"]);
  });

  it("gives a dispatcher nothing", async () => {
    const { organizationId } = await org("teams-dispatch");
    const d = await join(organizationId, "d@teams-dispatch.example", "dispatcher");
    await expect(teamsPage(env, d.headers)).rejects.toMatchObject({ status: 403 });
    await expect(createTeam(env, d.p, d.headers, "No")).rejects.toMatchObject({ status: 403 });
    await expect(removeTeam(env, d.p, d.headers, "tea_x")).rejects.toMatchObject({ status: 403 });
  });
});
