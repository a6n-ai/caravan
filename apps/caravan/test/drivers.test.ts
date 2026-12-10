import { env } from "cloudflare:test";
import { beforeAll, describe, expect, it } from "vitest";
import { eq } from "drizzle-orm";
import { createAuth } from "../src/auth";
import { acceptInviteFor } from "../src/console/session-ops";
import { securityDb } from "../src/db/security/client";
import { invitation } from "../src/db/security/schema";
import { addDrivers, deactivateDriver, driverRoster, linkDriver, listDrivers, saveDriver } from "../src/services/drivers";
import { cancelInvite, changeRole, inviteMember, removeMember } from "../src/services/members";
import type { Principal } from "../src/services/principal";
import { seed } from "../src/services/seed";
import type { OrgRole } from "../src/shared/roles";
import { insertUser, invitee, join as joinAs, org as headedOrg, signIn } from "./console-helpers";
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

describe("drivers waiting to join", () => {
  it("lists a driver invite until the person joins", async () => {
    const { owner } = await headedOrg("waiting");
    const { id, headers } = await invitee(owner, "new@w.example", "driver");
    const before = await driverRoster(env, owner.p);
    expect(before.invites.map((i) => i.email)).toEqual(["new@w.example"]);
    expect(before.drivers.map((d) => d.email)).not.toContain("new@w.example");

    await acceptInviteFor(env, headers, { invitationId: id });
    const after = await driverRoster(env, owner.p);
    expect(after.invites).toEqual([]);
    expect(after.drivers).toContainEqual({ userId: expect.any(String), name: expect.any(String), email: "new@w.example", profile: null, pending: false, note: null });
  });

  it("leaves out an invite for another role", async () => {
    const { owner } = await headedOrg("nw-role");
    await inviteMember(env, owner.p, owner.headers, { email: "plan@nw.example", role: "dispatcher" });
    expect((await driverRoster(env, owner.p)).invites).toEqual([]);
  });

  it("leaves out an expired invite", async () => {
    const { owner } = await headedOrg("nw-expired");
    const old = await inviteMember(env, owner.p, owner.headers, { email: "old@nw.example", role: "driver" });
    await securityDb(env).update(invitation).set({ expiresAt: new Date(Date.now() - 60_000) }).where(eq(invitation.id, old.id));
    expect((await driverRoster(env, owner.p)).invites).toEqual([]);
  });

  it("leaves out a cancelled invite", async () => {
    const { owner } = await headedOrg("nw-cancelled");
    const gone = await inviteMember(env, owner.p, owner.headers, { email: "gone@nw.example", role: "driver" });
    await cancelInvite(env, owner.p, owner.headers, gone.id);
    expect((await driverRoster(env, owner.p)).invites).toEqual([]);
  });

  it("does not show a dispatcher the pending invites", async () => {
    const { organizationId, owner } = await headedOrg("nw-dispatcher");
    const dispatcher = await joinAs(organizationId, "plan@nwd.example", "dispatcher");
    const { id } = await invitee(owner, "secret@nwd.example", "driver");
    const page = await driverRoster(env, dispatcher.p);
    expect(page.invites).toEqual([]);
    const json = JSON.stringify(page);
    expect(json).not.toContain("secret@nwd.example");
    expect(json).not.toContain(id);
    const seen = (await driverRoster(env, owner.p)).invites;
    expect(seen).toEqual([{ email: "secret@nwd.example" }]);
    expect(seen[0]).not.toHaveProperty("id");
  });
});

describe("drivers without a login", () => {
  const pending = async (p: Principal) => (await driverRoster(env, p)).drivers.filter((d) => d.pending);

  it("adds a list as an owner and as a dispatcher and shows it on the roster", async () => {
    const { organizationId, owner } = await org("add");
    const dispatcher = await join(organizationId, "plan@add.example", "dispatcher");
    expect(await addDrivers(env, owner.p, "Ada Lovelace, A1, van 2\nBo Peep")).toEqual({ added: 2 });
    expect(await addDrivers(env, dispatcher.p, "Cy Young, C3")).toEqual({ added: 1 });
    const rows = await pending(owner.p);
    expect(rows.map((r) => r.name)).toEqual(["Ada Lovelace", "Bo Peep", "Cy Young"]);
    expect(rows[0]).toMatchObject({ email: "", pending: true, note: "van 2", profile: { code: "A1", shiftStart: "09:00", shiftEnd: "17:00", maxStops: 60, active: true } });
    expect(rows[0].userId).toMatch(/^pen_/);
    expect(rows[1]).toMatchObject({ note: null, profile: { code: null } });
  });

  it("is for staff, not drivers", async () => {
    const { owner, driver } = await org("add-who");
    await expect(addDrivers(env, driver.p, "Ada")).rejects.toMatchObject({ status: 403 });
    await addDrivers(env, owner.p, "Ada");
    const [row] = await pending(owner.p);
    await expect(linkDriver(env, driver.p, row.userId, driver.userId)).rejects.toMatchObject({ status: 403 });
  });

  it("refuses a list with a problem as one error naming the line, and saves nothing", async () => {
    const { owner } = await org("add-bad");
    const error = await addDrivers(env, owner.p, "Ada, A1\n, B2\nBo, TOOLONGCODE1").catch((e) => e);
    expect(error).toMatchObject({ status: 400 });
    expect(error.message).toContain("Line 2");
    expect(error.message).toContain("Line 3");
    await expect(addDrivers(env, owner.p, "  \n")).rejects.toMatchObject({ status: 400 });
    expect(await pending(owner.p)).toEqual([]);
  });

  it("refuses a code an active driver already has, naming the line, and saves nothing", async () => {
    const { owner } = await org("add-clash");
    await addDrivers(env, owner.p, "Ada, A1");
    const error = await addDrivers(env, owner.p, "New One\nBo, a1").catch((e) => e);
    expect(error).toMatchObject({ status: 400 });
    expect(error.message).toContain("Line 2");
    expect(await pending(owner.p)).toHaveLength(1);
  });

  it("changes the shift of a driver without a login", async () => {
    const { owner } = await org("pen-save");
    await addDrivers(env, owner.p, "Ada, A1, van 2");
    const [row] = await pending(owner.p);
    await saveDriver(env, owner.p, row.userId, { ...shift, shiftStart: "06:00" });
    expect(await pending(owner.p)).toEqual([expect.objectContaining({ name: "Ada", note: "van 2", profile: { ...shift, shiftStart: "06:00" } })]);
  });

  it("answers 400 for a made-up id or another organization's, and creates nothing", async () => {
    const a = await org("pen-a");
    const b = await org("pen-b");
    await addDrivers(env, b.owner.p, "Ada");
    const [theirs] = await pending(b.owner.p);
    await expect(saveDriver(env, a.owner.p, "pen_madeup", shift)).rejects.toMatchObject({ status: 400 });
    await expect(saveDriver(env, a.owner.p, theirs.userId, shift)).rejects.toMatchObject({ status: 400 });
    expect(await pending(a.owner.p)).toEqual([]);
    expect(await pending(b.owner.p)).toEqual([expect.objectContaining({ profile: expect.objectContaining({ code: null }) })]);
  });

  it("links a driver to a person, who then has the profile, and the pending row goes", async () => {
    const { owner, driver } = await org("link");
    await addDrivers(env, owner.p, "Ada, A1, van 2");
    const [row] = await pending(owner.p);
    await saveDriver(env, owner.p, row.userId, { ...shift, code: "A1", shiftStart: "07:00" });
    await linkDriver(env, owner.p, row.userId, driver.userId);
    const page = await driverRoster(env, owner.p);
    expect(page.drivers.filter((d) => d.pending)).toEqual([]);
    expect(page.drivers.find((d) => d.userId === driver.userId)).toMatchObject({ name: driver.email, pending: false, note: "van 2", profile: { code: "A1", shiftStart: "07:00" } });
    expect((await listDrivers(env, owner.p))[0]).toMatchObject({ userId: driver.userId, name: driver.email, active: true });
  });

  it("refuses to link a person who has a profile, is no driver, is elsewhere, or an id that is not waiting", async () => {
    const a = await org("link-no");
    const b = await org("link-no-b");
    const planner = await join(a.organizationId, "plan@link-no.example", "dispatcher");
    await addDrivers(env, a.owner.p, "Ada\nBo");
    const [ada, bo] = await pending(a.owner.p);
    await saveDriver(env, a.owner.p, a.driver.userId, shift);
    await expect(linkDriver(env, a.owner.p, ada.userId, a.driver.userId)).rejects.toMatchObject({ status: 400, message: "That person is already set up as a driver" });
    await expect(linkDriver(env, a.owner.p, ada.userId, planner.userId)).rejects.toMatchObject({ status: 400 });
    await expect(linkDriver(env, a.owner.p, ada.userId, b.driver.userId)).rejects.toMatchObject({ status: 400 });
    await expect(linkDriver(env, a.owner.p, "pen_madeup", a.driver.userId)).rejects.toMatchObject({ status: 400 });
    expect((await pending(a.owner.p)).map((r) => r.name)).toEqual(["Ada", "Bo"]);
    const second = await join(a.organizationId, "second@link-no.example", "driver");
    await linkDriver(env, a.owner.p, bo.userId, second.userId);
    await expect(linkDriver(env, a.owner.p, bo.userId, second.userId)).rejects.toMatchObject({ status: 400, message: "That driver is not waiting for a person" });
  });

  it("lists a driver without a login by its stored name, on and off shift, without a note key", async () => {
    const { owner } = await org("pen-list");
    const dispatcher = await join(owner.p.organizationId, "plan@pen-list.example", "dispatcher");
    await addDrivers(env, owner.p, "Ada, A1, van 2\nBo");
    const [, bo] = await pending(owner.p);
    await saveDriver(env, owner.p, bo.userId, { ...shift, code: null, active: false });
    const listed = await listDrivers(env, dispatcher.p);
    expect(listed.map((d) => [d.name, d.active])).toEqual([["Ada", true], ["Bo", false]]);
    expect(listed[0]).not.toHaveProperty("note");
  });

  it("puts signed-in drivers first, then drivers without a login, then invites", async () => {
    const { organizationId, owner } = await headedOrg("pen-order");
    await joinAs(organizationId, "rider@pen-order.example", "driver");
    await invitee(owner, "wait@pen-order.example", "driver");
    await addDrivers(env, owner.p, "Zed");
    const page = await driverRoster(env, owner.p);
    expect(page.drivers.map((d) => [d.pending, d.name === "Zed"])).toEqual([[false, false], [true, true]]);
    expect(page.invites).toEqual([{ email: "wait@pen-order.example" }]);
  });
});
