import type { DeliveryResult, DeliveryView } from "@caravan/sdk";
import { createExecutionContext, env, SELF } from "cloudflare:test";
import { beforeAll, describe, expect, it } from "vitest";
import { CaravanRpc } from "../src/rpc/caravan-rpc";
import { createApiKey } from "../src/services/api-keys";
import type { Principal } from "../src/services/principal";
import { seed } from "../src/services/seed";
import { orgFor } from "../src/do/client";
import { DEFAULT_FIELD_SETTINGS } from "../src/shared/delivery-fields";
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
  keyA = await keyFor("deliveries-a");
  keyB = await keyFor("deliveries-b");
});

async function call<T>(key: string | undefined, method: string, path: string, body?: string) {
  const res = await SELF.fetch(`${ORIGIN}/api/v1/${path}`, {
    method,
    headers: { "content-type": "application/json", ...(key ? { authorization: `Bearer ${key}` } : {}) },
    body,
  });
  return { status: res.status, ...((await res.json()) as T) };
}

const put = (key: string | undefined, deliveries: unknown) => call<{ results: DeliveryResult[] }>(key, "PUT", "deliveries", JSON.stringify({ deliveries }));
const remove = (key: string, deliveries: unknown) => call<{ results: DeliveryResult[] }>(key, "POST", "deliveries/remove", JSON.stringify({ deliveries }));
const list = (key: string, date = DATE) => call<{ deliveries: DeliveryView[] }>(key, "GET", `deliveries?date=${date}`);

describe("deliveries API", () => {
  it("saves the good deliveries of a batch and names the bad one", async () => {
    const res = await put(keyA, [good("g1"), { externalId: "bad", revision: 1 }, good("g2")]);
    expect(res.status).toBe(200);
    expect(res.results.map((r) => r.result)).toEqual(["saved", "invalid", "saved"]);
    expect(res.results[1]).toMatchObject({ externalId: "bad", error: expect.stringContaining("date") });
    expect((await list(keyA)).deliveries.map((s) => s.externalId)).toEqual(["g1", "g2"]);
  });

  it("refuses a key it never defined, and names it", async () => {
    const keyC = await keyFor("deliveries-c");
    const res = await put(keyC, [{ ...good("x1"), extras: [] }, { ...good("x2"), address: { line: "1 Main St", planet: "Mars" } }, { ...good("x3"), serviceMinutes: undefined, name: undefined }]);
    expect(res.results).toEqual([
      { externalId: "x1", result: "invalid", error: "extras: not a field here" },
      { externalId: "x2", result: "invalid", error: "address.planet: not a field here" },
      { externalId: "x3", result: "saved" },
    ]);
    expect((await list(keyC)).deliveries.find((d) => d.externalId === "x3")).toMatchObject({ name: "x3", serviceMinutes: 5 });
  });

  it("keeps one organization away from another's deliveries", async () => {
    await put(keyA, [good("g1"), good("g2")]);
    expect((await list(keyB)).deliveries).toEqual([]);
    await remove(keyB, [{ externalId: "g1", revision: 9 }]);
    expect((await list(keyA)).deliveries).toHaveLength(2);
  });

  it("removes a delivery for its own organization", async () => {
    await put(keyA, [good("r1")]);
    expect((await remove(keyA, [{ externalId: "r1", revision: 2 }, { revision: 2 }])).results.map((r) => r.result)).toEqual(["removed", "invalid"]);
    expect((await list(keyA)).deliveries.map((s) => s.externalId)).not.toContain("r1");
  });

  it("refuses what it cannot read", async () => {
    expect((await put(keyA, Array(501).fill(good("g1")))).status).toBe(400);
    expect((await put(keyA, "not a list")).status).toBe(400);
    expect((await call(keyA, "PUT", "deliveries", "{oops")).status).toBe(400);
    expect((await list(keyA, "tomorrow")).status).toBe(400);
    expect((await put(undefined, [good("g1")])).status).toBe(401);
  });

  it("lets one app call again and again", async () => {
    for (let i = 0; i < 30; i++) expect((await list(keyA)).status).toBe(200);
  });

  it("answers the same over the service binding, with errors returned", async () => {
    const rpc = new CaravanRpc(createExecutionContext(), env);
    expect(await rpc.listDeliveries("nope", DATE)).toMatchObject({ ok: false, status: 401 });
    expect(await rpc.putDeliveries(keyB, [good("rpc1")])).toEqual({ ok: true, data: [{ externalId: "rpc1", result: "saved" }] });
    expect(await rpc.removeDeliveries(keyB, "x")).toMatchObject({ ok: false, status: 400 });
    expect(await rpc.listDeliveries(keyB, DATE)).toMatchObject({ ok: true, data: [{ externalId: "rpc1" }] });
  });
});

describe("schema API", () => {
  async function keyWithGate(slug: string) {
    const { organizationId, userId } = await seed(env, { orgName: slug, slug, ownerEmail: `owner@${slug}.example`, ownerName: "Owner", region: "enam" });
    const secret = (await createApiKey(env, { organizationId, userId, roles: ["owner"] }, { name: "app" })).secret;
    const gate = { key: "gate", label: "Gate", type: "text" as const, required: false, driverSees: true, retired: false, choices: [] };
    await orgFor(env, organizationId).saveFieldSettings(organizationId, { ...DEFAULT_FIELD_SETTINGS, own: [gate] }, { kind: "person", id: userId });
    return secret;
  }

  it("gives an organization its own version and schema, over HTTP and the binding", async () => {
    const withGate = await keyWithGate("schema-a");
    const plain = await keyFor("schema-b");
    const http = await call<{ version: number; schema: { properties: { fields: { properties: object } } } }>(withGate, "GET", "schema");
    expect(http.status).toBe(200);
    expect(http.version).toBe(1);
    expect(Object.keys(http.schema.properties.fields.properties)).toEqual(["gate"]);
    const other = await call<{ version: number; schema: { properties: { fields?: unknown } } }>(plain, "GET", "schema");
    expect(other.version).toBe(0);
    expect(JSON.stringify(other.schema)).not.toContain("gate");

    const rpc = new CaravanRpc(createExecutionContext(), env);
    expect(await rpc.getSchema(withGate)).toEqual({ ok: true, data: { version: http.version, schema: http.schema } });
    expect(await rpc.getSchema("nope")).toMatchObject({ ok: false, status: 401 });
  });

  it("wants a key", async () => {
    expect((await call(undefined, "GET", "schema")).status).toBe(401);
  });
});
