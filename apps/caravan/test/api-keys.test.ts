import { env, SELF } from "cloudflare:test";
import { beforeAll, describe, expect, it } from "vitest";
import { withKey } from "../src/api/route";
import { createAuth } from "../src/auth";
import { createApiKey, listApps, resolveApiKey, revokeApiKey } from "../src/services/api-keys";
import { putDeliveries } from "../src/services/deliveries";
import type { Principal } from "../src/services/principal";
import { seed } from "../src/services/seed";
import type { OrgRole } from "../src/shared/roles";
import { insertUser, ORIGIN, post, signIn } from "./console-helpers";
import { applyMigrations } from "./migrate";

beforeAll(applyMigrations);

const PASSWORD = ["correct", "horse", "battery", "1"].join("-");
const sent = (externalId: string) => ({ externalId, date: "2026-12-09", revision: 1, name: "A", address: { line: "1 Main St" }, serviceMinutes: 3 });
const me = (secret?: string) => SELF.fetch(`${ORIGIN}/api/v1/me`, secret ? { headers: { authorization: `Bearer ${secret}` } } : {});

async function org(slug: string) {
  const { organizationId, userId } = await seed(env, { orgName: `Org ${slug}`, slug, ownerEmail: `owner@${slug}.example`, ownerName: "Owner", region: "enam" });
  const owner: Principal = { organizationId, userId, roles: ["owner"] };
  return { organizationId, owner };
}

async function join(organizationId: string, email: string, role: OrgRole): Promise<Principal> {
  const userId = await insertUser(email, PASSWORD);
  await createAuth(env).api.addMember({ body: { userId, organizationId, role } });
  return { organizationId, userId, roles: [role] };
}

describe("organization API keys", () => {
  it("answers for the key's own organization, and the database never holds the key", async () => {
    const { organizationId, owner } = await org("keys");
    const { id, secret } = await createApiKey(env, owner, { name: "TiffinGrab" });
    expect(secret.startsWith("ck_")).toBe(true);
    const rows = await env.SECURITY_DB.prepare("SELECT * FROM apikey WHERE id = ?").bind(id).all();
    expect(rows.results).toHaveLength(1);
    expect(JSON.stringify(rows.results)).not.toContain(secret);

    const res = await me(secret);
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ organizationId, name: "Org keys" });
    expect(await resolveApiKey(env, secret)).toEqual({ organizationId, keyId: id, userId: null, roles: [] });
  });

  it("shows when each app last sent and how many deliveries", async () => {
    const { organizationId, owner } = await org("apps");
    const shop = await createApiKey(env, owner, { name: "Shop" });
    const spare = await createApiKey(env, owner, { name: "Spare" });
    await putDeliveries(env, { organizationId, keyId: shop.id, userId: null, roles: [] }, [sent("a1"), sent("a2")]);
    const apps = await listApps(env, owner);
    expect(apps.map((a) => a.name)).toEqual(["Shop", "Spare"]);
    expect(apps[0]).toMatchObject({ id: shop.id, kind: "key", deliveries: 2 });
    expect(new Date(apps[0].lastAt!).toISOString()).toBe(apps[0].lastAt);
    expect(apps[1]).toMatchObject({ id: spare.id, deliveries: 0, lastAt: null });
  });

  it("leaves out a revoked app and another organization's activity", async () => {
    const a = await org("apps-a");
    const b = await org("apps-b");
    const mine = await createApiKey(env, a.owner, { name: "Mine" });
    const gone = await createApiKey(env, a.owner, { name: "Gone" });
    const theirs = await createApiKey(env, b.owner, { name: "Theirs" });
    await putDeliveries(env, { organizationId: a.organizationId, keyId: gone.id, userId: null, roles: [] }, [sent("g1")]);
    await putDeliveries(env, { organizationId: b.organizationId, keyId: theirs.id, userId: null, roles: [] }, [sent("t1"), sent("t2"), sent("t3")]);
    await revokeApiKey(env, a.owner, gone.id);
    const apps = await listApps(env, a.owner);
    expect(apps).toHaveLength(1);
    expect(apps[0]).toMatchObject({ id: mine.id, deliveries: 0, lastAt: null });
    await expect(listApps(env, await join(a.organizationId, "d@apps-a.example", "driver"))).rejects.toMatchObject({ status: 403 });
  });

  it("refuses no key, a made-up key and a revoked key", async () => {
    const { owner } = await org("revoke");
    const { id, secret } = await createApiKey(env, owner, { name: "Old" });
    expect((await me()).status).toBe(401);
    expect((await me(["ck", "nope"].join("_"))).status).toBe(401);
    await revokeApiKey(env, owner, id);
    expect((await me(secret)).status).toBe(401);
  });

  it("lets an admin manage keys, and not a dispatcher or a driver", async () => {
    const { organizationId, owner } = await org("who-keys");
    const admin = await join(organizationId, "admin@who-keys.example", "admin");
    const { id } = await createApiKey(env, admin, { name: "By admin" });
    for (const role of ["dispatcher", "driver"] as const) {
      const person = await join(organizationId, `${role}@who-keys.example`, role);
      await expect(createApiKey(env, person, { name: "No" })).rejects.toMatchObject({ status: 403 });
      await expect(revokeApiKey(env, person, id)).rejects.toMatchObject({ status: 403 });
    }
    await revokeApiKey(env, owner, id);
  });

  it("keeps one organization's keys away from another", async () => {
    const a = await org("iso-a");
    const b = await org("iso-b");
    const theirs = await createApiKey(env, b.owner, { name: "Theirs" });
    await expect(revokeApiKey(env, a.owner, theirs.id)).rejects.toMatchObject({ status: 404 });
    expect(await (await me(theirs.secret)).json()).toMatchObject({ organizationId: b.organizationId });
  });

  it("refuses a key with no name or a very long one", async () => {
    const { owner } = await org("names");
    await expect(createApiKey(env, owner, { name: "  " })).rejects.toMatchObject({ status: 400 });
    await expect(createApiKey(env, owner, { name: "x".repeat(33) })).rejects.toMatchObject({ status: 400 });
  });

  it("slows a key that calls too often", async () => {
    const { owner } = await org("busy");
    const { secret } = await createApiKey(env, owner, { name: "Busy" });
    const full = { ...env, API_LIMIT: { limit: async () => ({ success: false }) } };
    const request = new Request(`${ORIGIN}/api/v1/me`, { headers: { authorization: `Bearer ${secret}` } });
    expect((await withKey(full, request, async () => new Response("ok"))).status).toBe(429);
  });

  it("closes the key plugin's own web routes", async () => {
    const { organizationId } = await org("closed");
    await join(organizationId, "boss@closed.example", "owner");
    const cookie = (await signIn("boss@closed.example", PASSWORD)).get("cookie")!;
    expect((await post("/api-key/create", { name: "Mine", organizationId }, { cookie })).status).toBe(404);
    const list = await SELF.fetch(`${ORIGIN}/api/auth/api-key/list?organizationId=${organizationId}`, { headers: { cookie, "cf-connecting-ip": "198.51.100.20" } });
    expect(list.status).toBe(404);
  });
});
