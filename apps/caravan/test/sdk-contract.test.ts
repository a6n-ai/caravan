import { createCaravanClient, type CaravanBinding, type CaravanClient, type StopInput } from "@caravan/sdk";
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
const stop = (externalId: string): StopInput => ({ externalId, date: DATE, revision: 1, name: "A", address: { line: "1 Main St" }, serviceMinutes: 3 });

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
  it("sends, reads and removes stops", async () => {
    const client = transports[name](await keyFor(`sdk-${name}`));
    expect(await client.putStops([stop("a"), stop("b")])).toEqual({ ok: true, data: [{ externalId: "a", result: "saved" }, { externalId: "b", result: "saved" }] });
    expect(await client.listStops(DATE)).toMatchObject({ ok: true, data: [{ externalId: "a", location: { status: "pending" } }, { externalId: "b" }] });
    expect(await client.removeStops([{ externalId: "a", revision: 2 }])).toEqual({ ok: true, data: [{ externalId: "a", result: "removed" }] });
    expect(await client.listStops(DATE)).toMatchObject({ ok: true, data: [{ externalId: "b" }] });
  });

  it("sends a long list in parts", async () => {
    const client = transports[name](await keyFor(`sdk-long-${name}`));
    const res = await client.putStops(Array.from({ length: 501 }, (_, i) => stop(`s${i}`)));
    expect(res.ok && res.data.map((r) => r.result)).toEqual(Array(501).fill("saved"));
  });

  it("returns a refused key rather than throwing", async () => {
    expect(await transports[name]("ck_wrong").putStops([stop("a")])).toEqual({ ok: false, status: 401, error: "A valid API key is required" });
  });
});

describe("the SDK when Caravan cannot be reached", () => {
  const http = (fetcher: typeof fetch) => createCaravanClient({ apiKey: "ck_x", url: ORIGIN, fetch: fetcher });

  it("never reports success it was not given", async () => {
    expect(await http(() => Promise.reject(new Error("offline"))).putStops([stop("a")])).toMatchObject({ ok: false, status: 0 });
    expect(await http(async () => new Response("<html>blocked</html>")).putStops([stop("a")])).toMatchObject({ ok: false, status: 200 });
    expect(await http(async () => Response.json({})).listStops(DATE)).toMatchObject({ ok: false, status: 200 });
    expect(await http(async () => new Response("bad gateway", { status: 502 })).listStops(DATE)).toMatchObject({ ok: false, status: 502 });
    const down: CaravanBinding = { putStops: () => Promise.reject(new Error("x")), removeStops: () => Promise.reject(new Error("x")), listStops: () => Promise.reject(new Error("x")) };
    expect(await createCaravanClient({ apiKey: "ck_x", binding: down }).removeStops([{ externalId: "a", revision: 1 }])).toMatchObject({ ok: false, status: 0 });
  });
});
