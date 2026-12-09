import { env, runInDurableObject } from "cloudflare:test";
import { describe, expect, it } from "vitest";
import { lookupAddress } from "../src/core/geocode";
import { orgFor } from "../src/do/client";
import { DAILY_LOOKUP_CAP, MAX_LOOKUP_ATTEMPTS, runLookups } from "../src/do/lookups";
import type { Env } from "../src/env";
import { checked } from "./checked";

const SYSTEM = { kind: "system", id: "test" } as const;
const withKeys: Env = { ...env, AWS_REGION: "us-east-1", AWS_ACCESS_KEY_ID: "test-id", AWS_SECRET_ACCESS_KEY: "test-only" };
const address = (line = "1 Main St", country: string | null = null) =>
  checked({ externalId: "x", date: "2026-12-09", revision: 1, name: "A", address: { line, country }, serviceMinutes: 3 }).address;

const match = (placeType: string, score = 0.98) => ({ ResultItems: [{ Position: [-79.4, 43.7], PlaceType: placeType, MatchScores: { Overall: score } }] });

function fake(reply: unknown, status = 200) {
  const bodies: Record<string, unknown>[] = [];
  const fetcher = (async (input: Request) => {
    bodies.push(await input.json());
    return Response.json(reply, { status });
  }) as unknown as typeof fetch;
  return { fetcher, bodies };
}

describe("address lookup", () => {
  const look = (f: ReturnType<typeof fake>, a = address()) => lookupAddress(withKeys, a, f.fetcher);

  it("reads the point, longitude first", async () => {
    expect(await look(fake(match("PointAddress")))).toEqual({ kind: "found", lat: 43.7, lng: -79.4 });
  });

  it("flags a weak score or a match that is not a house", async () => {
    expect((await look(fake(match("Street")))).kind).toBe("doubtful");
    expect((await look(fake(match("PointAddress", 0.5)))).kind).toBe("doubtful");
    expect((await look(fake(match("InterpolatedAddress")))).kind).toBe("found");
  });

  it("asks for a result it may store, within the country when one is given", async () => {
    const f = fake(match("PointAddress"));
    await look(f, address("1 Main St", "ca"));
    await look(f);
    expect(f.bodies[0]).toEqual({ QueryText: "1 Main St", IntendedUse: "Storage", MaxResults: 1, Filter: { IncludeCountries: ["CA"] } });
    expect(f.bodies[1]).not.toHaveProperty("Filter");
  });

  it("keeps a long address within what AWS accepts, keeping its postal code", async () => {
    const f = fake(match("PointAddress"));
    await look(f, { ...address("Flat 12, ".repeat(22)), city: "Dubai", region: "Marina", postalCode: "00000" });
    const text = f.bodies[0].QueryText as string;
    expect(text.length).toBeLessThanOrEqual(200);
    expect(text.endsWith(", Dubai, Marina, 00000")).toBe(true);
  });

  it("tells no match apart from a failed call", async () => {
    expect((await look(fake({ ResultItems: [] }))).kind).toBe("not_found");
    expect((await look(fake({ __type: "ValidationException" }, 400))).kind).toBe("not_found");
    expect((await look(fake({ __type: "ExpiredTokenException" }, 400))).kind).toBe("failed");
    expect((await look(fake({}, 403))).kind).toBe("failed");
    expect((await look(fake({}, 500))).kind).toBe("failed");
  });
});

async function seeded(org: string, count = 1) {
  const stub = orgFor(env, org);
  const deliveries = Array.from({ length: count }, (_, i) => checked({ externalId: `s${i}`, date: "2026-12-09", revision: 1, name: "A", address: { line: `${i + 1} Main St` }, serviceMinutes: 3 }));
  await stub.putDeliveries(org, deliveries, SYSTEM, "api");
  return {
    stub,
    deliveries,
    list: () => stub.listDeliveries(org, "2026-12-09"),
    run: (fetcher: typeof fetch, runEnv: Env = withKeys) =>
      runInDurableObject(stub, (_o, state) => runLookups(state.storage, runEnv, fetcher)),
    rows: () =>
      runInDurableObject(stub, (_o, state) => state.storage.sql.exec<{ attempts: number; next_try_at: number }>("SELECT attempts, next_try_at FROM address_point").toArray()),
  };
}

describe("lookups in the organization store", () => {
  it("fills in every waiting address, ten at a time, and each only once", async () => {
    const s = await seeded("org_many", 25);
    const f = fake(match("PointAddress"));
    let runs = 0;
    while ((await s.run(f.fetcher)) !== null && runs < 10) runs++;
    expect(runs).toBe(2);
    expect(f.bodies).toHaveLength(25);
    expect((await s.list()).every((v) => v.location.status === "found" && v.location.source === "lookup")).toBe(true);
    await s.run(f.fetcher);
    expect(f.bodies).toHaveLength(25);
  });

  it("leaves a failed address waiting, and waits before asking again", async () => {
    const s = await seeded("org_down");
    const f = fake({}, 500);
    const before = Date.now();
    const alarm = await s.run(f.fetcher);
    expect((await s.list())[0].location.status).toBe("pending");
    expect((await s.rows())[0]).toMatchObject({ attempts: 1 });
    expect(alarm).toBeGreaterThanOrEqual(before + 2 * 60_000);
    await s.run(f.fetcher);
    expect(f.bodies).toHaveLength(1);
  });

  it("wakes at once for a new address while another waits to retry", async () => {
    const s = await seeded("org_wake");
    await s.run(fake({}, 500).fetcher);
    const alarm = await runInDurableObject(s.stub, async (o, state) => {
      await o.putDeliveries("org_wake", [{ ...s.deliveries[0], externalId: "new", address: { ...s.deliveries[0].address, line: "9 New St" } }], SYSTEM, "api");
      return state.storage.getAlarm();
    });
    expect(alarm).toBeLessThanOrEqual(Date.now());
  });

  it("spends nothing on an address no delivery uses any more", async () => {
    const s = await seeded("org_gone");
    await s.stub.removeDeliveries("org_gone", [{ externalId: "s0", revision: 2 }], SYSTEM, "api");
    const f = fake(match("PointAddress"));
    expect(await s.run(f.fetcher)).toBeNull();
    expect(f.bodies).toHaveLength(0);
    expect(await s.rows()).toHaveLength(0);
  });

  it("stops at the day's limit and starts again after midnight UTC", async () => {
    const s = await seeded("org_cap", 3);
    await runInDurableObject(s.stub, (_o, state) => {
      state.storage.kv.put(`lookups:${new Date().toISOString().slice(0, 10)}`, DAILY_LOOKUP_CAP - 1);
    });
    const f = fake(match("PointAddress"));
    const alarm = await s.run(f.fetcher);
    expect(f.bodies).toHaveLength(1);
    expect(new Date(alarm!).toISOString()).toMatch(/T00:00:00\.000Z$/);
    await s.run(f.fetcher);
    expect(f.bodies).toHaveLength(1);
  });

  it("calls nobody and spends no attempt while there are no AWS keys", async () => {
    const s = await seeded("org_nokeys");
    const f = fake(match("PointAddress"));
    expect(await s.run(f.fetcher, { ...withKeys, AWS_ACCESS_KEY_ID: "" })).toBeGreaterThan(Date.now());
    expect(f.bodies).toHaveLength(0);
    expect((await s.rows())[0].attempts).toBe(0);
  });

  it("does not wake hourly when no AWS keys and nothing waits", async () => {
    const s = await seeded("org_nokeys_idle");
    await s.stub.removeDeliveries("org_nokeys_idle", [{ externalId: "s0", revision: 2 }], SYSTEM, "api");
    await runInDurableObject(s.stub, (_o, state) => {
      state.storage.sql.exec("DELETE FROM address_point");
    });
    expect(await s.run(fake({}).fetcher, { ...withKeys, AWS_ACCESS_KEY_ID: "" })).toBeNull();
  });

  it("gives up on the tenth failed lookup and marks the address not found", async () => {
    const s = await seeded("org_tenth");
    await runInDurableObject(s.stub, (_o, state) => {
      state.storage.sql.exec("UPDATE address_point SET attempts = 9");
    });
    expect(await s.run(fake({}, 500).fetcher)).toBeNull();
    expect((await s.list())[0].location.status).toBe("not_found");
    expect(MAX_LOOKUP_ATTEMPTS).toBe(10);
  });

  it("keeps trying until the tenth failure", async () => {
    const s = await seeded("org_ninth");
    await runInDurableObject(s.stub, (_o, state) => {
      state.storage.sql.exec("UPDATE address_point SET attempts = 8");
    });
    expect(await s.run(fake({}, 500).fetcher)).not.toBeNull();
    expect((await s.list())[0].location.status).toBe("pending");
  });
});
