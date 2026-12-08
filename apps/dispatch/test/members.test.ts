import { env, SELF } from "cloudflare:test";
import { and, eq } from "drizzle-orm";
import { beforeAll, describe, expect, it } from "vitest";
import { createAuth } from "../src/auth";
import { memoryMail } from "../src/auth/mailers";
import { requireActor } from "../src/console/actor";
import { securityDb } from "../src/db/security/client";
import { member, team, teamMember } from "../src/db/security/schema";
import { acceptInvite, cancelInvite, changeRole, inviteMember, removeMember } from "../src/services/members";
import type { Principal } from "../src/services/principal";
import { seed } from "../src/services/seed";
import type { OrgRole } from "../src/shared/roles";
import { BASE, insertUser, ORIGIN, post, signIn } from "./console-helpers";
import { applyMigrations } from "./migrate";

beforeAll(applyMigrations);

const db = () => securityDb(env);
const PASSWORD = ["correct", "horse", "battery", "1"].join("-");
const mails = (to: string, kind: "invite" | "reset") => memoryMail.filter((m) => m.to === to && m.kind === kind);

type Person = { p: Principal; headers: Headers; memberId: string; email: string };

async function cookies(email: string): Promise<Headers> {
  const headers = await signIn(email, PASSWORD);
  headers.set("origin", ORIGIN);
  return headers;
}

async function join(organizationId: string, email: string, role: OrgRole): Promise<Person> {
  const userId = await insertUser(email, PASSWORD);
  const added = await createAuth(env).api.addMember({ body: { userId, organizationId, role } });
  return { p: { organizationId, userId, roles: [role] }, headers: await cookies(email), memberId: added!.id, email };
}

// An organization with its seeded owner replaced by one who has a password.
async function org(slug: string) {
  const { organizationId } = await seed(env, { orgName: `Org ${slug}`, slug, ownerEmail: `first@${slug}.example`, ownerName: "First" });
  const owner = await join(organizationId, `owner@${slug}.example`, "owner");
  return { organizationId, owner };
}

const roleOf = async (organizationId: string, userId: string) =>
  (await db().select().from(member).where(and(eq(member.organizationId, organizationId), eq(member.userId, userId))))[0]?.role;

const inDriversTeam = async (organizationId: string, userId: string) =>
  (
    await db()
      .select({ id: teamMember.id })
      .from(teamMember)
      .innerJoin(team, eq(team.id, teamMember.teamId))
      .where(and(eq(team.organizationId, organizationId), eq(team.name, "Drivers"), eq(teamMember.userId, userId)))
  ).length === 1;

// A new person: gets the invite mail, sets a password from a second mail, signs in.
async function invitee(by: Person, email: string, role: OrgRole) {
  const { id } = await inviteMember(env, by.p, by.headers, { email, role });
  await expect.poll(() => mails(email, "invite")).toHaveLength(1);
  expect(mails(email, "invite")[0].url).toBe(`http://localhost/invite/${id}`);
  await post("/request-password-reset", { email });
  await expect.poll(() => mails(email, "reset")).toHaveLength(1);
  const token = new URL(mails(email, "reset")[0].url).pathname.split("/").pop()!;
  expect((await post("/reset-password", { token, newPassword: PASSWORD })).status).toBe(200);
  return { id, headers: await cookies(email) };
}

const userIdOf = async (headers: Headers) => (await createAuth(env).api.getSession({ headers }))!.user.id;

describe("joining by invite", () => {
  it("takes a new person from the mail to a driver in the Drivers team", async () => {
    const { organizationId, owner } = await org("join");
    const { id, headers } = await invitee(owner, "rider@join.example", "driver");
    await acceptInvite(env, headers, id);
    const userId = await userIdOf(headers);
    expect(await roleOf(organizationId, userId)).toBe("driver");
    expect(await inDriversTeam(organizationId, userId)).toBe(true);
  });

  it("refuses an invite meant for another address", async () => {
    const { organizationId, owner } = await org("other");
    const { id } = await inviteMember(env, owner.p, owner.headers, { email: "meant@other.example", role: "admin" });
    await insertUser("thief@other.example", PASSWORD);
    const thief = await cookies("thief@other.example");
    await expect(acceptInvite(env, thief, id)).rejects.toMatchObject({ status: 403 });
    expect(await roleOf(organizationId, await userIdOf(thief))).toBeUndefined();
  });

  it("refuses a cancelled invite", async () => {
    const { organizationId, owner } = await org("cancel");
    const { id, headers } = await invitee(owner, "late@cancel.example", "dispatcher");
    await cancelInvite(env, owner.p, owner.headers, id);
    await expect(acceptInvite(env, headers, id)).rejects.toMatchObject({ status: 400 });
    expect(await roleOf(organizationId, await userIdOf(headers))).toBeUndefined();
  });
});

describe("changing people", () => {
  it("keeps the Drivers team matching the role", async () => {
    const { organizationId, owner } = await org("sync");
    const rider = await join(organizationId, "rider@sync.example", "dispatcher");
    await changeRole(env, owner.p, owner.headers, rider.memberId, "driver");
    expect(await inDriversTeam(organizationId, rider.p.userId)).toBe(true);
    await changeRole(env, owner.p, owner.headers, rider.memberId, "dispatcher");
    expect(await inDriversTeam(organizationId, rider.p.userId)).toBe(false);
    await changeRole(env, owner.p, owner.headers, rider.memberId, "driver");
    await removeMember(env, owner.p, owner.headers, rider.memberId);
    expect(await roleOf(organizationId, rider.p.userId)).toBeUndefined();
    expect(await inDriversTeam(organizationId, rider.p.userId)).toBe(false);
  });

  it("lets an admin make admins but never touch or make an owner", async () => {
    const { organizationId, owner } = await org("adm");
    const boss = await join(organizationId, "boss@adm.example", "admin");
    const rider = await join(organizationId, "rider@adm.example", "driver");
    await inviteMember(env, boss.p, boss.headers, { email: "peer@adm.example", role: "admin" });
    await changeRole(env, boss.p, boss.headers, rider.memberId, "admin");
    const refused = { status: 403 };
    await expect(inviteMember(env, boss.p, boss.headers, { email: "king@adm.example", role: "owner" })).rejects.toMatchObject(refused);
    await expect(changeRole(env, boss.p, boss.headers, boss.memberId, "owner")).rejects.toMatchObject(refused);
    await expect(changeRole(env, boss.p, boss.headers, owner.memberId, "driver")).rejects.toMatchObject(refused);
    await expect(removeMember(env, boss.p, boss.headers, owner.memberId)).rejects.toMatchObject(refused);
    const { id } = await inviteMember(env, owner.p, owner.headers, { email: "second@adm.example", role: "owner" });
    await expect(cancelInvite(env, boss.p, boss.headers, id)).rejects.toMatchObject(refused);
  });

  it.each(["dispatcher", "driver"] as const)("gives a %s no say over people", async (role) => {
    const { organizationId, owner } = await org(`no-${role}`);
    const me = await join(organizationId, `me@no-${role}.example`, role);
    const rider = await join(organizationId, `rider@no-${role}.example`, "driver");
    const { id } = await inviteMember(env, owner.p, owner.headers, { email: `new@no-${role}.example`, role: "driver" });
    const refused = { status: 403 };
    await expect(inviteMember(env, me.p, me.headers, { email: `x@no-${role}.example`, role: "driver" })).rejects.toMatchObject(refused);
    await expect(cancelInvite(env, me.p, me.headers, id)).rejects.toMatchObject(refused);
    await expect(changeRole(env, me.p, me.headers, rider.memberId, "dispatcher")).rejects.toMatchObject(refused);
    await expect(removeMember(env, me.p, me.headers, rider.memberId)).rejects.toMatchObject(refused);
  });

  it("does not reach into another organization", async () => {
    const a = await org("tenant-a");
    const b = await org("tenant-b");
    const rider = await join(b.organizationId, "rider@tenant-b.example", "driver");
    const { id } = await inviteMember(env, b.owner.p, b.owner.headers, { email: "new@tenant-b.example", role: "driver" });
    const missing = { status: 404 };
    await expect(changeRole(env, a.owner.p, a.owner.headers, rider.memberId, "admin")).rejects.toMatchObject(missing);
    await expect(removeMember(env, a.owner.p, a.owner.headers, rider.memberId)).rejects.toMatchObject(missing);
    await expect(cancelInvite(env, a.owner.p, a.owner.headers, id)).rejects.toMatchObject(missing);
    expect(await roleOf(b.organizationId, rider.p.userId)).toBe("driver");
  });

  it("never leaves an organization without an owner", async () => {
    const { organizationId, owner } = await org("last");
    const [seeded] = (await db().select().from(member).where(eq(member.organizationId, organizationId))).filter((m) => m.id !== owner.memberId);
    await removeMember(env, owner.p, owner.headers, seeded.id);
    await expect(removeMember(env, owner.p, owner.headers, owner.memberId)).rejects.toMatchObject({ status: 400 });
    await expect(changeRole(env, owner.p, owner.headers, owner.memberId, "admin")).rejects.toMatchObject({ status: 400 });
    expect(await roleOf(organizationId, owner.p.userId)).toBe("owner");
  });
});

describe("the web has no way around these rules", () => {
  it("closes every organization and admin route, even to an owner", async () => {
    const { organizationId, owner } = await org("web");
    const rider = await join(organizationId, "rider@web.example", "driver");
    const cookie = owner.headers.get("cookie")!;
    const writes: [string, object][] = [
      ["/organization/invite-member", { email: "x@web.example", role: "owner", organizationId }],
      ["/organization/accept-invitation", { invitationId: "inv_none" }],
      ["/organization/update-member-role", { memberId: rider.memberId, role: "owner", organizationId }],
      ["/organization/remove-member", { memberIdOrEmail: rider.memberId, organizationId }],
      ["/organization/leave", { organizationId }],
      ["/organization/create", { name: "Mine", slug: "mine-web" }],
    ];
    for (const [path, body] of writes) expect((await post(path, body, { cookie })).status, path).toBe(404);
    // A driver could otherwise read every coworker's address.
    for (const path of ["/organization/list-members", "/organization/get-full-organization", "/organization/list-invitations", "/admin/list-users"]) {
      const res = await SELF.fetch(`${BASE}${path}`, { headers: { cookie: rider.headers.get("cookie")!, "cf-connecting-ip": "198.51.100.9" } });
      expect(res.status, path).toBe(404);
    }
    expect(await roleOf(organizationId, rider.p.userId)).toBe("driver");
  });
});

describe("requireActor", () => {
  const manage = { resource: "member", action: "update", write: true } as const;

  it("knows the organization straight after sign-in", async () => {
    const { organizationId, owner } = await org("actor");
    expect(await requireActor(env, owner.headers, manage)).toEqual({ organizationId, userId: owner.p.userId, roles: ["owner"] });
  });

  it("refuses a missing permission, a foreign origin, and a removed member with a live session", async () => {
    const { organizationId, owner } = await org("actor2");
    const rider = await join(organizationId, "rider@actor2.example", "driver");
    const refused = { status: 403 };
    await expect(requireActor(env, rider.headers, manage)).rejects.toMatchObject(refused);

    const foreign = new Headers(owner.headers);
    foreign.set("origin", "https://evil.example");
    await expect(requireActor(env, foreign, manage)).rejects.toMatchObject(refused);

    const boss = await join(organizationId, "boss@actor2.example", "admin");
    await removeMember(env, owner.p, owner.headers, boss.memberId);
    await expect(requireActor(env, boss.headers, manage)).rejects.toMatchObject(refused);
  });
});
