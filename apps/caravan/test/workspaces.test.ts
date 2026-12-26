import { deliverySchema } from "@caravan/sdk";
import { env, runInDurableObject } from "cloudflare:test";
import { beforeAll, describe, expect, it } from "vitest";
import { createAuth } from "../src/auth";
import { securityDb } from "../src/db/security/client";
import { member, organization, team } from "../src/db/security/schema";
import { orgFor } from "../src/do/client";
import { dropWorkspace } from "../src/console/ops";
import { createApiKey, resolveApiKey } from "../src/services/api-keys";
import { createWorkspace } from "../src/services/workspaces";
import { eq } from "drizzle-orm";
import { join, org, post } from "./console-helpers";
import { applyMigrations } from "./migrate";

beforeAll(applyMigrations);

const input = (slug: string) => ({ name: `Shop ${slug}`, slug, region: "enam" as const });
const active = async (headers: Headers) => (await createAuth(env).api.getSession({ headers, query: { disableCookieCache: true } }))?.session.activeOrganizationId;
const exists = async (id: string) => (await securityDb(env).select().from(organization).where(eq(organization.id, id))).length === 1;
const DELIVERY = { externalId: "d1", date: "2026-12-24", revision: 1, name: "A", address: { line: "1 Main St" }, serviceMinutes: 3 };

describe("creating a workspace", () => {
  it("gives an owner a second one, with its Drivers team, and opens it", async () => {
    const { owner } = await org("ws-make");
    const { id } = await createWorkspace(env, owner.headers, input("ws-make-two"));
    const members = await securityDb(env).select().from(member).where(eq(member.organizationId, id));
    expect(members.map((m) => [m.userId, m.role])).toEqual([[owner.p.userId, "owner"]]);
    expect((await securityDb(env).select().from(team).where(eq(team.organizationId, id))).map((t) => t.name)).toEqual(["Drivers"]);
    expect(await active(owner.headers)).toBe(id);
  });

  it("is refused to anyone who owns none, and from another site", async () => {
    const { organizationId, owner } = await org("ws-deny");
    for (const role of ["admin", "dispatcher", "driver"] as const) {
      const person = await join(organizationId, `${role}@ws-deny.example`, role);
      await expect(createWorkspace(env, person.headers, input(`ws-deny-${role}`))).rejects.toMatchObject({ status: 403 });
    }
    const foreign = new Headers(owner.headers);
    foreign.set("origin", "https://evil.example");
    await expect(createWorkspace(env, foreign, input("ws-deny-x"))).rejects.toMatchObject({ status: 403 });
  });

  it("stops at five owned, and refuses a short name already taken", async () => {
    const { owner } = await org("ws-cap");
    await expect(createWorkspace(env, owner.headers, input("ws-cap"))).rejects.toMatchObject({ status: 409 });
    for (let i = 2; i <= 5; i++) await createWorkspace(env, owner.headers, input(`ws-cap-${i}`));
    await expect(createWorkspace(env, owner.headers, input("ws-cap-6"))).rejects.toMatchObject({ status: 409 });
  });

  it("stays closed on the public auth routes", async () => {
    const { owner, organizationId } = await org("ws-http");
    const cookie = owner.headers.get("cookie")!;
    for (const [path, body] of [["/organization/create", input("ws-http-two")], ["/organization/delete", { organizationId }]] as const) {
      expect((await post(path, body, { cookie })).status, path).toBeGreaterThanOrEqual(400);
    }
    expect(await exists(organizationId)).toBe(true);
  });
});

describe("deleting a workspace", () => {
  async function two(slug: string) {
    const first = await org(slug);
    const { id } = await createWorkspace(env, first.owner.headers, input(`${slug}-two`));
    return { ...first, second: id };
  }

  it("removes an empty one, ends its keys, and opens the other", async () => {
    const { owner, organizationId, second } = await two("ws-del");
    const p = { organizationId: second, userId: owner.p.userId, roles: ["owner" as const] };
    const { secret } = await createApiKey(env, p, { name: "till" });
    expect(await resolveApiKey(env, secret)).not.toBeNull();
    await dropWorkspace(env, owner.headers, { slug: "ws-del-two" });
    expect(await exists(second)).toBe(false);
    expect(await resolveApiKey(env, secret)).toBeNull();
    expect(await active(owner.headers)).toBe(organizationId);
  });

  it("is refused to an admin, and with the wrong short name", async () => {
    const { owner, second } = await two("ws-who");
    await expect(dropWorkspace(env, owner.headers, { slug: "ws-who" })).rejects.toMatchObject({ status: 400 });
    const admin = await join(second, "admin@ws-who.example", "admin");
    await expect(dropWorkspace(env, admin.headers, { slug: "ws-who-two" })).rejects.toMatchObject({ status: 403 });
    expect(await exists(second)).toBe(true);
  });

  it("is refused while it holds deliveries or drivers, keeping its keys", async () => {
    const { owner, second } = await two("ws-full");
    const { secret } = await createApiKey(env, { organizationId: second, userId: owner.p.userId, roles: ["owner"] }, { name: "till" });
    await orgFor(env, second).putDeliveries(second, [deliverySchema.parse(DELIVERY)], { kind: "key", id: "k" }, "api");
    await expect(dropWorkspace(env, owner.headers, { slug: "ws-full-two" })).rejects.toMatchObject({ status: 409 });
    // A refused delete must leave the connected app working.
    expect(await resolveApiKey(env, secret)).not.toBeNull();

    const other = await two("ws-crew");
    await orgFor(env, other.second).addPendingDrivers(other.second, [{ name: "Sam", code: null, note: null }], { kind: "person", id: "x" });
    await expect(dropWorkspace(env, other.owner.headers, { slug: "ws-crew-two" })).rejects.toMatchObject({ status: 409 });
    expect(await exists(other.second)).toBe(true);
  });

  it("is refused while someone is a driver, even one never set up", async () => {
    const { owner, second } = await two("ws-driver");
    await join(second, "d@ws-driver.example", "driver");
    await expect(dropWorkspace(env, owner.headers, { slug: "ws-driver-two" })).rejects.toMatchObject({ status: 409 });
    expect(await exists(second)).toBe(true);
  });

  it("lets nothing into a wiped store, and can reopen it or wipe it again", async () => {
    const { second } = await two("ws-half");
    const store = orgFor(env, second);
    expect(await store.wipeIfEmpty(second)).toBe(true);
    await expect(async () => await store.putDeliveries(second, [deliverySchema.parse(DELIVERY)], { kind: "key", id: "k" }, "api")).rejects.toThrow("being deleted");
    expect(await store.wipeIfEmpty(second)).toBe(true);
    await store.reopen(second);
    expect(await store.listDrivers(second)).toEqual([]);
  });

  it("refuses a delivery that was already on its way when the store was wiped", async () => {
    const { second } = await two("ws-race");
    await runInDurableObject(orgFor(env, second), async (store) => {
      // The send passes the first check, waits while it hashes, and the wipe runs in that gap.
      const sending = store.putDeliveries(second, [deliverySchema.parse(DELIVERY)], { kind: "key", id: "k" }, "api");
      expect(await store.wipeIfEmpty(second)).toBe(true);
      await expect(sending).rejects.toThrow("being deleted");
    });
  });

  it("is refused for the only workspace a person owns", async () => {
    const { owner } = await org("ws-only");
    await expect(dropWorkspace(env, owner.headers, { slug: "ws-only" })).rejects.toMatchObject({ status: 409 });
  });
});
