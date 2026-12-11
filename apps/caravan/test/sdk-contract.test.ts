import { createCaravanClient, type CaravanBinding, type CaravanClient, type DeliveryInput } from "@caravan/sdk";
import { createExecutionContext, env, SELF } from "cloudflare:test";
import { beforeAll, describe, expect, it } from "vitest";
import { CaravanRpc } from "../src/rpc/caravan-rpc";
import { createApiKey } from "../src/services/api-keys";
import type { Principal } from "../src/services/principal";
import { seed } from "../src/services/seed";
import { ORIGIN } from "./console-helpers";
import { applyMigrations } from "./migrate";

beforeAll(applyMigrations);

const DATE = "2026-12-09";
const delivery = (externalId: string): DeliveryInput => ({ externalId, date: DATE, revision: 1, name: "A", address: { line: "1 Main St" }, serviceMinutes: 3 });

async function keyFor(slug: string) {
  const { organizationId, userId } = await seed(env, { orgName: slug, slug, ownerEmail: `owner@${slug}.example`, ownerName: "Owner", region: "enam" });
  const owner: Principal = { organizationId, userId, roles: ["owner"] };
  return (await createApiKey(env, owner, { name: "app" })).secret;
}

// Typed, so the entrypoint and what an app declares for its binding cannot drift apart.
const binding = (): CaravanBinding => new CaravanRpc(createExecutionContext(), env);

const transports: Record<string, (apiKey: string) => CaravanClient> = {
  http: (apiKey) => createCaravanClient({ apiKey, url: `${ORIGIN}/`, fetch: (input, init) => SELF.fetch(input as string, init) }),
  binding: (apiKey) => createCaravanClient({ apiKey, binding: binding() }),
};

describe.each(Object.keys(transports))("the SDK over %s", (name) => {
  it("sends, reads and removes deliveries", async () => {
    const client = transports[name](await keyFor(`sdk-${name}`));
    expect(await client.putDeliveries([delivery("a"), delivery("b")])).toEqual({ ok: true, data: [{ externalId: "a", result: "saved" }, { externalId: "b", result: "saved" }] });
    expect(await client.listDeliveries(DATE)).toMatchObject({ ok: true, data: [{ externalId: "a", location: { status: "pending" } }, { externalId: "b" }] });
    expect(await client.removeDeliveries([{ externalId: "a", revision: 2 }])).toEqual({ ok: true, data: [{ externalId: "a", result: "removed" }] });
    expect(await client.listDeliveries(DATE)).toMatchObject({ ok: true, data: [{ externalId: "b" }] });
  });

  it("sends a long list in parts", async () => {
    const client = transports[name](await keyFor(`sdk-long-${name}`));
    const res = await client.putDeliveries(Array.from({ length: 501 }, (_, i) => delivery(`s${i}`)));
    expect(res.ok && res.data.map((r) => r.result)).toEqual(Array(501).fill("saved"));
  });

  it("reads the schema its organization is on", async () => {
    const res = await transports[name](await keyFor(`sdk-schema-${name}`)).getSchema();
    expect(res).toMatchObject({ ok: true, data: { version: 0, schema: { type: "object" } } });
  });

  it("reads a day's routes in one shape over both ways in, and none for a day with no plan", async () => {
    const client = transports[name](await keyFor(`sdk-routes-${name}`));
    expect(await client.listRoutes(DATE)).toEqual({ ok: true, data: { date: DATE, published: false, routes: [] } });
    expect(await client.listRoutes("tomorrow")).toMatchObject({ ok: false, status: 400 });
  });

  it("returns a refused key rather than throwing", async () => {
    expect(await transports[name]("ck_wrong").putDeliveries([delivery("a")])).toEqual({ ok: false, status: 401, error: "A valid API key is required" });
    expect(await transports[name]("ck_wrong").getSchema()).toEqual({ ok: false, status: 401, error: "A valid API key is required" });
    expect(await transports[name]("ck_wrong").listRoutes(DATE)).toEqual({ ok: false, status: 401, error: "A valid API key is required" });
  });
});

describe("the SDK when Caravan cannot be reached", () => {
  const http = (fetcher: typeof fetch) => createCaravanClient({ apiKey: "ck_x", url: ORIGIN, fetch: fetcher });

  it("never reports success it was not given", async () => {
    expect(await http(() => Promise.reject(new Error("offline"))).putDeliveries([delivery("a")])).toMatchObject({ ok: false, status: 0 });
    expect(await http(async () => new Response("<html>blocked</html>")).putDeliveries([delivery("a")])).toMatchObject({ ok: false, status: 200 });
    expect(await http(async () => Response.json({})).listDeliveries(DATE)).toMatchObject({ ok: false, status: 200 });
    expect(await http(async () => new Response("bad gateway", { status: 502 })).listDeliveries(DATE)).toMatchObject({ ok: false, status: 502 });
    expect(await http(() => Promise.reject(new Error("offline"))).getSchema()).toMatchObject({ ok: false, status: 0 });
    expect(await http(async () => new Response("<html>blocked</html>")).getSchema()).toMatchObject({ ok: false, status: 200 });
    expect(await http(async () => Response.json({ version: "1", schema: {} })).getSchema()).toMatchObject({ ok: false, status: 200 });
    expect(await http(async () => Response.json({ version: 1, schema: null })).getSchema()).toMatchObject({ ok: false, status: 200 });
    expect(await http(async () => Response.json({ version: 2, schema: { type: "object" } })).getSchema()).toEqual({ ok: true, data: { version: 2, schema: { type: "object" } } });
    expect(await http(() => Promise.reject(new Error("offline"))).listRoutes(DATE)).toMatchObject({ ok: false, status: 0 });
    expect(await http(async () => new Response("<html>blocked</html>")).listRoutes(DATE)).toMatchObject({ ok: false, status: 200 });
    expect(await http(async () => Response.json({ date: DATE, published: "yes", routes: [] })).listRoutes(DATE)).toMatchObject({ ok: false, status: 200 });
    expect(await http(async () => Response.json({ date: DATE, published: false, routes: {} })).listRoutes(DATE)).toMatchObject({ ok: false, status: 200 });
    expect(await http(async () => Response.json({ date: DATE, published: true, routes: [] })).listRoutes(DATE)).toEqual({ ok: true, data: { date: DATE, published: true, routes: [] } });
    const fail = () => Promise.reject(new Error("x"));
    const down: CaravanBinding = { putDeliveries: fail, removeDeliveries: fail, listDeliveries: fail, getSchema: fail, listRoutes: fail };
    expect(await createCaravanClient({ apiKey: "ck_x", binding: down }).listRoutes(DATE)).toMatchObject({ ok: false, status: 0 });
    expect(await createCaravanClient({ apiKey: "ck_x", binding: down }).getSchema()).toMatchObject({ ok: false, status: 0 });
    expect(await createCaravanClient({ apiKey: "ck_x", binding: down }).removeDeliveries([{ externalId: "a", revision: 1 }])).toMatchObject({ ok: false, status: 0 });
  });
});
