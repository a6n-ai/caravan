import { env } from "cloudflare:test";
import { and, eq } from "drizzle-orm";
import { beforeAll, describe, expect, it } from "vitest";
import { createAuth } from "../src/auth";
import { opsParamsSchema } from "../src/core/ops-params";
import { securityDb } from "../src/db/security/client";
import { account, member, organization, team, user } from "../src/db/security/schema";
import { seed } from "../src/services/seed";
import { insertUser, post, signIn } from "./console-helpers";
import { applyMigrations } from "./migrate";

beforeAll(applyMigrations);

const db = () => securityDb(env);
const input = (slug: string) => ({ orgName: `Org ${slug}`, slug, ownerEmail: `Owner@${slug}.example`, ownerName: "Olive Owner", region: "enam" as const });
const teamsOf = (organizationId: string) => db().select().from(team).where(eq(team.organizationId, organizationId));
const membersOf = (organizationId: string) => db().select().from(member).where(eq(member.organizationId, organizationId));
const PASSWORD = ["correct", "horse", "battery", "1"].join("-");

describe("first-owner setup", () => {
  it("creates one owner, one organization and one Drivers team, however often it runs", async () => {
    const first = await seed(env, input("twice"));
    const second = await seed(env, input("twice"));
    expect(second).toEqual(first);
    expect(await db().select().from(organization).where(eq(organization.slug, "twice"))).toHaveLength(1);
    const people = await db().select().from(user).where(eq(user.email, "owner@twice.example"));
    expect(people).toHaveLength(1);
    // A client's owner never gets platform-wide power.
    expect(people[0].role).toBe("user");
    expect((await membersOf(first.organizationId)).map((m) => m.role)).toEqual(["owner"]);
    expect((await teamsOf(first.organizationId)).map((t) => t.name)).toEqual(["Drivers"]);
  });

  it("creates the organization's store in the region asked for", async () => {
    const hints: unknown[] = [];
    const ORG = {
      idFromName: (name: string) => env.ORG.idFromName(name),
      get: (id: DurableObjectId, options?: DurableObjectNamespaceGetDurableObjectOptions) => {
        hints.push(options?.locationHint);
        return env.ORG.get(id, options);
      },
    } as unknown as typeof env.ORG;
    await seed({ ...env, ORG }, { ...input("placed"), region: "apac" });
    // Only the first lookup of a store decides where it lives.
    expect(hints[0]).toBe("apac");
  });

  it("finishes a run that stopped half way", async () => {
    const done = await seed(env, input("half"));
    await db().delete(member).where(eq(member.organizationId, done.organizationId));
    await db().delete(team).where(eq(team.organizationId, done.organizationId));
    await seed(env, input("half"));
    expect((await membersOf(done.organizationId)).map((m) => m.role)).toEqual(["owner"]);
    expect(await teamsOf(done.organizationId)).toHaveLength(1);
  });

  it("refuses to add a second owner to an organization that already has one", async () => {
    const done = await seed(env, input("taken"));
    await expect(seed(env, { ...input("taken"), ownerEmail: "someone@else.example" })).rejects.toThrow("already has");
    expect(await membersOf(done.organizationId)).toHaveLength(1);
    expect(await db().select().from(user).where(eq(user.email, "someone@else.example"))).toHaveLength(0);
  });

  it("gives a new organization its Drivers team without the seed's help", async () => {
    const userId = await insertUser("direct@example.com");
    const created = await createAuth(env).api.createOrganization({ body: { name: "Direct", slug: "direct", userId } });
    expect((await teamsOf(created!.id)).map((t) => t.name)).toEqual(["Drivers"]);
  });

  it("lets nobody create an organization over the web", async () => {
    await insertUser("wants@example.com", PASSWORD);
    const cookie = (await signIn("wants@example.com", PASSWORD)).get("cookie")!;
    const res = await post("/organization/create", { name: "Mine", slug: "mine" }, { cookie });
    expect(res.status).toBe(404);
    const asThem = createAuth(env).api.createOrganization({ headers: new Headers({ cookie }), body: { name: "Mine", slug: "mine" } });
    await expect(asThem).rejects.toMatchObject({ statusCode: 403 });
    expect(await db().select().from(organization).where(eq(organization.slug, "mine"))).toHaveLength(0);
  });
});

describe("the Drivers team stays", () => {
  async function ownerOf(slug: string) {
    const done = await seed(env, input(slug));
    const email = `owner@${slug}.example`;
    const hash = await (await createAuth(env).$context).password.hash(PASSWORD);
    await db().insert(account).values({ userId: done.userId, accountId: done.userId, providerId: "credential", password: hash });
    const cookie = (await signIn(email, PASSWORD)).get("cookie")!;
    const [drivers] = await db()
      .select()
      .from(team)
      .where(and(eq(team.organizationId, done.organizationId), eq(team.name, "Drivers")));
    return { ...done, cookie, driversId: drivers.id };
  }

  it("cannot be renamed, removed or doubled, and no other team can take its name", async () => {
    const { organizationId, cookie, driversId } = await ownerOf("guard");
    const api = createAuth(env).api;
    const headers = new Headers({ cookie });
    // A second team first: Better Auth refuses removing the only team by itself, which would prove nothing.
    const { id } = await api.createTeam({ headers, body: { name: "Kitchen", organizationId } });
    const refused = { statusCode: 403 };
    await expect(api.updateTeam({ headers, body: { teamId: driversId, data: { name: "Riders", organizationId } } })).rejects.toMatchObject(refused);
    await expect(api.removeTeam({ headers, body: { teamId: driversId, organizationId } })).rejects.toMatchObject(refused);
    await expect(api.createTeam({ headers, body: { name: " drivers ", organizationId } })).rejects.toMatchObject(refused);
    await expect(api.updateTeam({ headers, body: { teamId: id, data: { name: "DRIVERS", organizationId } } })).rejects.toMatchObject(refused);
    expect((await teamsOf(organizationId)).map((t) => t.name).sort()).toEqual(["Drivers", "Kitchen"]);
  });
});

describe("Better Auth itself holds the roles", () => {
  async function person(organizationId: string, email: string, role: "admin" | "dispatcher" | "driver") {
    const userId = await insertUser(email, PASSWORD);
    const added = await createAuth(env).api.addMember({ body: { userId, organizationId, role } });
    return { memberId: added!.id, headers: await signIn(email, PASSWORD) };
  }

  it("lets an admin give every role but owner, and never touch an owner", async () => {
    const { organizationId, userId } = await seed(env, input("web"));
    const [ownerRow] = await db().select().from(member).where(eq(member.userId, userId));
    const boss = await person(organizationId, "admin@web.example", "admin");
    const rider = await person(organizationId, "rider@web.example", "driver");
    const api = createAuth(env).api;
    const { headers } = boss;

    await api.updateMemberRole({ headers, body: { organizationId, memberId: rider.memberId, role: "dispatcher" } });
    await expect(api.updateMemberRole({ headers, body: { organizationId, memberId: rider.memberId, role: "owner" } })).rejects.toThrow();
    await expect(api.updateMemberRole({ headers, body: { organizationId, memberId: ownerRow.id, role: "driver" } })).rejects.toThrow();
    await expect(api.removeMember({ headers, body: { organizationId, memberIdOrEmail: ownerRow.id } })).rejects.toThrow();
    expect((await membersOf(organizationId)).map((m) => m.role).sort()).toEqual(["admin", "dispatcher", "owner"]);
  });

  it("gives a dispatcher no say over people or teams", async () => {
    const { organizationId } = await seed(env, input("quiet"));
    const planner = await person(organizationId, "planner@quiet.example", "dispatcher");
    const rider = await person(organizationId, "rider@quiet.example", "driver");
    const api = createAuth(env).api;
    const { headers } = planner;

    await expect(api.updateMemberRole({ headers, body: { organizationId, memberId: rider.memberId, role: "admin" } })).rejects.toThrow();
    await expect(api.createTeam({ headers, body: { organizationId, name: "Mine" } })).rejects.toThrow();
    await expect(api.removeMember({ headers, body: { organizationId, memberIdOrEmail: rider.memberId } })).rejects.toThrow();
    expect(await membersOf(organizationId)).toHaveLength(3);
  });
});

describe("setup job input", () => {
  it("accepts a complete request and refuses a bad one", () => {
    expect(opsParamsSchema.safeParse({ op: "seed", input: input("ok") }).success).toBe(true);
    expect(opsParamsSchema.safeParse({ op: "seed", input: { ...input("ok"), ownerEmail: "nope" } }).success).toBe(false);
    expect(opsParamsSchema.safeParse({ op: "seed", input: { ...input("ok"), slug: "Has Space" } }).success).toBe(false);
    expect(opsParamsSchema.safeParse({ op: "drop-everything" }).success).toBe(false);
    // No default: a store cannot be moved, so the operator always chooses.
    expect(opsParamsSchema.safeParse({ op: "seed", input: { ...input("ok"), region: undefined } }).success).toBe(false);
    expect(opsParamsSchema.safeParse({ op: "seed", input: { ...input("ok"), region: "mars" } }).success).toBe(false);
  });
});
