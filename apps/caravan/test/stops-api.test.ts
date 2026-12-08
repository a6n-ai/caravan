import type { StopResult, StopView } from "@caravan/sdk";
import { createExecutionContext, env, SELF } from "cloudflare:test";
import { beforeAll, describe, expect, it } from "vitest";
import { CaravanRpc } from "../src/rpc/caravan-rpc";
import { createApiKey } from "../src/services/api-keys";
import type { Principal } from "../src/services/principal";
import { seed } from "../src/services/seed";
import { ORIGIN } from "./console-helpers";
import { applyMigrations } from "./migrate";

const DATE = "2026-12-09";
const good = (externalId: string) => ({ externalId, date: DATE, revision: 1, name: "A", address: { line: "1 Main St" }, serviceMinutes: 3 });

async function keyFor(slug: string) {
  const { organizationId, userId } = await seed(env, { orgName: slug, slug, ownerEmail: `owner@${slug}.example`, ownerName: "Owner", region: "enam" });
  const owner: Principal = { organizationId, userId, roles: ["owner"] };
  return (await createApiKey(env, owner, { name: "app" })).secret;
}

let keyA = "";
let keyB = "";
beforeAll(async () => {
  await applyMigrations();
  keyA = await keyFor("stops-a");
  keyB = await keyFor("stops-b");
});

async function call<T>(key: string | undefined, method: string, path: string, body?: string) {
  const res = await SELF.fetch(`${ORIGIN}/api/v1/${path}`, {
    method,
    headers: { "content-type": "application/json", ...(key ? { authorization: `Bearer ${key}` } : {}) },
    body,
  });
  return { status: res.status, ...((await res.json()) as T) };
}

const put = (key: string | undefined, stops: unknown) => call<{ results: StopResult[] }>(key, "PUT", "stops", JSON.stringify({ stops }));
const remove = (key: string, stops: unknown) => call<{ results: StopResult[] }>(key, "POST", "stops/remove", JSON.stringify({ stops }));
const list = (key: string, date = DATE) => call<{ stops: StopView[] }>(key, "GET", `stops?date=${date}`);

describe("stops API", () => {
  it("saves the good stops of a batch and names the bad one", async () => {
    const res = await put(keyA, [good("g1"), { externalId: "bad", revision: 1 }, good("g2")]);
    expect(res.status).toBe(200);
    expect(res.results.map((r) => r.result)).toEqual(["saved", "invalid", "saved"]);
    expect(res.results[1]).toMatchObject({ externalId: "bad", error: expect.stringContaining("date") });
    expect((await list(keyA)).stops.map((s) => s.externalId)).toEqual(["g1", "g2"]);
  });

  it("keeps one organization away from another's stops", async () => {
    await put(keyA, [good("g1"), good("g2")]);
    expect((await list(keyB)).stops).toEqual([]);
    await remove(keyB, [{ externalId: "g1", revision: 9 }]);
    expect((await list(keyA)).stops).toHaveLength(2);
  });

  it("removes a stop for its own organization", async () => {
    await put(keyA, [good("r1")]);
    expect((await remove(keyA, [{ externalId: "r1", revision: 2 }, { revision: 2 }])).results.map((r) => r.result)).toEqual(["removed", "invalid"]);
    expect((await list(keyA)).stops.map((s) => s.externalId)).not.toContain("r1");
  });

  it("refuses what it cannot read", async () => {
    expect((await put(keyA, Array(501).fill(good("g1")))).status).toBe(400);
    expect((await put(keyA, "not a list")).status).toBe(400);
    expect((await call(keyA, "PUT", "stops", "{oops")).status).toBe(400);
    expect((await list(keyA, "tomorrow")).status).toBe(400);
    expect((await put(undefined, [good("g1")])).status).toBe(401);
  });

  it("lets one app call again and again", async () => {
    for (let i = 0; i < 30; i++) expect((await list(keyA)).status).toBe(200);
  });

  it("answers the same over the service binding, with errors returned", async () => {
    const rpc = new CaravanRpc(createExecutionContext(), env);
    expect(await rpc.listStops("nope", DATE)).toMatchObject({ ok: false, status: 401 });
    expect(await rpc.putStops(keyB, [good("rpc1")])).toEqual({ ok: true, data: [{ externalId: "rpc1", result: "saved" }] });
    expect(await rpc.removeStops(keyB, "x")).toMatchObject({ ok: false, status: 400 });
    expect(await rpc.listStops(keyB, DATE)).toMatchObject({ ok: true, data: [{ externalId: "rpc1" }] });
  });
});
