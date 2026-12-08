import { env } from "cloudflare:test";
import { beforeAll, describe, expect, it } from "vitest";
import { createAuth } from "../src/auth";
import { deactivateDriver, listDrivers, saveDriver } from "../src/services/drivers";
import { changeRole, removeMember } from "../src/services/members";
import type { Principal } from "../src/services/principal";
import { seed } from "../src/services/seed";
import type { OrgRole } from "../src/shared/roles";
import { insertUser, signIn } from "./console-helpers";
import { applyMigrations } from "./migrate";

beforeAll(applyMigrations);

const PASSWORD = ["correct", "horse", "battery", "1"].join("-");
const shift = { code: "A1", shiftStart: "09:00", shiftEnd: "17:00", maxStops: 40, active: true };

async function join(organizationId: string, email: string, role: OrgRole) {
  const userId = await insertUser(email, PASSWORD);
  const added = await createAuth(env).api.addMember({ body: { userId, organizationId, role } });
  const p: Principal = { organizationId, userId, roles: [role] };
  return { p, userId, memberId: added!.id, email };
}

async function org(slug: string) {
  const { organizationId } = await seed(env, { orgName: `Org ${slug}`, slug, ownerEmail: `first@${slug}.example`, ownerName: "First", region: "enam" });
  const owner = await join(organizationId, `owner@${slug}.example`, "owner");
  const driver = await join(organizationId, `driver@${slug}.example`, "driver");
  return { organizationId, owner, driver };
}

describe("driver profiles", () => {
  it("saves a driver and lists them with their name", async () => {
    const { owner, driver } = await org("save");
    await saveDriver(env, owner.p, driver.userId, shift);
    expect(await listDrivers(env, owner.p)).toEqual([{ ...shift, userId: driver.userId, name: driver.email }]);
  });

  it("saves only for someone who is a driver in this organization", async () => {
    const a = await org("only-a");
    const b = await org("only-b");
    const planner = await join(a.organizationId, "planner@only-a.example", "dispatcher");
    await expect(saveDriver(env, a.owner.p, planner.userId, shift)).rejects.toMatchObject({ status: 400 });
    await expect(saveDriver(env, a.owner.p, b.driver.userId, shift)).rejects.toMatchObject({ status: 400 });
    expect(await listDrivers(env, a.owner.p)).toEqual([]);
  });

  it("never shows one organization's drivers to another", async () => {
    const a = await org("see-a");
    const b = await org("see-b");
    await saveDriver(env, b.owner.p, b.driver.userId, shift);
    expect(await listDrivers(env, a.owner.p)).toEqual([]);
  });

  it("keeps a code to one active driver, whatever the capitals", async () => {
    const { organizationId, owner, driver } = await org("code");
    const second = await join(organizationId, "second@code.example", "driver");
    await saveDriver(env, owner.p, driver.userId, shift);
    await expect(saveDriver(env, owner.p, second.userId, { ...shift, code: "a1" })).rejects.toMatchObject({ status: 409 });
    // A driver who is off no longer holds the code.
    await saveDriver(env, owner.p, driver.userId, { ...shift, active: false });
    await saveDriver(env, owner.p, second.userId, shift);
    await expect(saveDriver(env, owner.p, driver.userId, shift)).rejects.toMatchObject({ status: 409 });
    // No code is not a shared code.
    await saveDriver(env, owner.p, driver.userId, { ...shift, code: null });
    await saveDriver(env, owner.p, second.userId, { ...shift, code: null });
  });

  it.each([
    ["shift that ends before it starts", { shiftStart: "17:00", shiftEnd: "09:00" }],
    ["shift with no length", { shiftStart: "09:00", shiftEnd: "09:00" }],
    ["time that is not a time", { shiftStart: "9am" }],
    ["code longer than eight characters", { code: "ABCDEFGHI" }],
    ["no stops", { maxStops: 0 }],
    ["more than three hundred stops", { maxStops: 301 }],
  ])("refuses a %s", async (name, change) => {
    const { owner, driver } = await org(`bad-${name.replace(/\W+/g, "-")}`);
    await expect(saveDriver(env, owner.p, driver.userId, { ...shift, ...change })).rejects.toMatchObject({ status: 400 });
  });

  it("is for owners, admins and dispatchers, not drivers", async () => {
    const { organizationId, driver } = await org("who");
    const planner = await join(organizationId, "planner@who.example", "dispatcher");
    await saveDriver(env, planner.p, driver.userId, shift);
    expect(await listDrivers(env, planner.p)).toHaveLength(1);
    await expect(listDrivers(env, driver.p)).rejects.toMatchObject({ status: 403 });
    await expect(saveDriver(env, driver.p, driver.userId, shift)).rejects.toMatchObject({ status: 403 });
  });
});

describe("a driver who stops being one is switched off", () => {
  async function saved(slug: string) {
    const world = await org(slug);
    await saveDriver(env, world.owner.p, world.driver.userId, shift);
    const headers = await signIn(world.owner.email, PASSWORD);
    return { ...world, headers };
  }
  const only = async (p: Principal) => (await listDrivers(env, p))[0];

  it("on a change of role, and stays off if made a driver again", async () => {
    const { owner, driver, headers } = await saved("rerole");
    await changeRole(env, owner.p, headers, driver.memberId, "dispatcher");
    expect((await only(owner.p)).active).toBe(false);
    await changeRole(env, owner.p, headers, driver.memberId, "driver");
    expect((await only(owner.p)).active).toBe(false);
  });

  it("on removal", async () => {
    const { owner, driver, headers } = await saved("gone");
    await removeMember(env, owner.p, headers, driver.memberId);
    expect((await only(owner.p)).active).toBe(false);
  });

  it("is shown off even if the store was never told", async () => {
    const { owner, driver, headers } = await saved("untold");
    await createAuth(env).api.removeMember({ headers, body: { memberIdOrEmail: driver.memberId, organizationId: owner.p.organizationId } });
    expect((await only(owner.p)).active).toBe(false);
  });

  it("does nothing for someone with no profile", async () => {
    const { organizationId, owner } = await org("none");
    await deactivateDriver(env, organizationId, "usr_nobody");
    expect(await listDrivers(env, owner.p)).toEqual([]);
  });
});
