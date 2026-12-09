import { deliverySchema, type DeliveryInput } from "@caravan/sdk";
import { env, runInDurableObject } from "cloudflare:test";
import { describe, expect, it } from "vitest";
import { addressKey } from "../src/core/address-key";
import { orgFor } from "../src/do/client";
import { APP_DELIVERIES_SQL } from "../src/do/audit";

const TODAY = "2026-12-09";
const KEY_A = { kind: "key", id: "A" } as const;
const base = deliverySchema.parse({ externalId: "d1", date: TODAY, revision: 1, name: "Zelda Quill", address: { line: "77 Hidden Lane", city: "Toronto" }, serviceMinutes: 3 });
const delivery = (over: Partial<DeliveryInput> = {}) => deliverySchema.parse({ ...base, ...over });
const at = (line: string) => ({ ...base.address, line });

function store(org: string) {
  const stub = orgFor(env, org);
  return {
    stub,
    put: (...deliveries: ReturnType<typeof delivery>[]) => stub.putDeliveries(org, deliveries, KEY_A, "api"),
    remove: (externalId: string, revision: number) => stub.removeDeliveries(org, [{ externalId, revision }], KEY_A, "api"),
    sql: <T extends Record<string, string | number | null>>(query: string, ...bindings: (string | number)[]) =>
      runInDurableObject(stub, (_o, state) => state.storage.sql.exec<T>(query, ...bindings).toArray()),
    activity: (keyIds: string[], since = 0) => stub.appActivity(org, keyIds, since),
    dashboard: (today = TODAY) => stub.dashboard(org, today),
  };
}

describe("app activity", () => {
  it("counts each delivery once however often it changes", async () => {
    const s = store("org_act_count");
    for (let revision = 1; revision <= 5; revision++) await s.put(delivery({ externalId: "d1", revision, name: `Name ${revision}` }));
    await s.put(delivery({ externalId: "d2" }));
    const [{ lastAt }] = await s.sql<{ lastAt: number }>("SELECT MAX(at) AS lastAt FROM audit_log");
    expect(await s.activity(["A"])).toEqual([{ keyId: "A", lastAt, deliveries: 2 }]);
  });

  it("does not move for an unchanged resend", async () => {
    const s = store("org_act_resend");
    await s.put(delivery({ externalId: "d1" }), delivery({ externalId: "d2" }));
    const before = await s.activity(["A"]);
    expect((await s.put(delivery({ externalId: "d2" })).then((r) => r[0].result))).toBe("unchanged");
    expect(await s.activity(["A"])).toEqual(before);
  });

  it("answers for a key that sent nothing", async () => {
    const s = store("org_act_none");
    await s.put(base);
    expect(await s.activity(["A", "B"])).toEqual([
      { keyId: "A", lastAt: expect.any(Number), deliveries: 1 },
      { keyId: "B", lastAt: null, deliveries: 0 },
    ]);
  });

  it("counts only the window but keeps the last time", async () => {
    const s = store("org_act_window");
    await s.put(base);
    const [row] = await s.activity(["A"], Date.now() + 1000);
    expect(row.deliveries).toBe(0);
    expect(row.lastAt).not.toBeNull();
  });

  it("takes at most 100 keys", async () => {
    const s = store("org_act_cap");
    const ids = Array.from({ length: 105 }, (_, i) => `k${i}`);
    expect((await s.activity(ids)).map((r) => r.keyId)).toEqual(ids.slice(0, 100));
  });

  it("reads through the index", async () => {
    const s = store("org_act_plan");
    const plan = await runInDurableObject(s.stub, (_o, state) =>
      state.storage.sql.exec<{ detail: string }>(`EXPLAIN QUERY PLAN ${APP_DELIVERIES_SQL}`, "A", 0).toArray().map((r) => r.detail).join("\n"),
    );
    expect(plan).toContain("audit_actor");
  });
});

describe("dashboard counts", () => {
  it("counts today's live deliveries only", async () => {
    const s = store("org_dash_today");
    await s.put(delivery({ externalId: "d1" }), delivery({ externalId: "d2" }), delivery({ externalId: "d3", date: "2026-12-10" }), delivery({ externalId: "d4" }));
    await s.remove("d4", 2);
    expect((await s.dashboard()).deliveries).toBe(2);
  });

  it("counts a building once and skips deliveries with their own point", async () => {
    const s = store("org_dash_lookup");
    await s.put(
      delivery({ externalId: "d1" }),
      delivery({ externalId: "d2", name: "Other" }),
      delivery({ externalId: "d3", address: at("5 Pointed St"), point: { lat: 43, lng: -79 } }),
      delivery({ externalId: "d4", date: "2026-12-01", address: at("9 Past St") }),
    );
    expect(await s.dashboard()).toMatchObject({ lookingUp: 1, notFound: 0 });
    await s.sql("UPDATE address_point SET status = 'not_found' WHERE key = ?", addressKey(base.address));
    expect(await s.dashboard()).toMatchObject({ lookingUp: 0, notFound: 1 });
  });

  it("counts today's lookups only, not tomorrow's", async () => {
    const s = store("org_dash_tomorrow");
    await s.put(delivery({ externalId: "d1" }), delivery({ externalId: "d2", date: "2026-12-10", address: at("1 Later St") }), delivery({ externalId: "d3", date: "2026-12-10", address: at("2 Later St") }));
    await s.sql("UPDATE address_point SET status = 'not_found' WHERE key = ?", addressKey(at("2 Later St")));
    expect(await s.dashboard()).toMatchObject({ lookingUp: 1, notFound: 0 });
    await s.sql("UPDATE address_point SET status = 'not_found' WHERE key = ?", addressKey(base.address));
    expect(await s.dashboard()).toMatchObject({ lookingUp: 0, notFound: 1 });
  });

  it("returns activity newest first without delivery ids", async () => {
    const s = store("org_dash_log");
    await s.put(base);
    await s.remove("d1", 2);
    const { activity } = await s.dashboard();
    expect(activity[0]).toMatchObject({ actorKind: "key", actorId: "A", action: "removed" });
    expect(activity[1].action).toBe("received");
    const text = JSON.stringify(activity);
    for (const leak of ["externalId", "revision", "Zelda", "Hidden Lane"]) expect(text).not.toContain(leak);
  });

  it("returns at most the last 200 lines", async () => {
    const s = store("org_dash_cap");
    await s.put(...Array.from({ length: 250 }, (_, i) => delivery({ externalId: `x${i}`, address: at(`${i} Row St`) })));
    expect((await s.dashboard()).activity).toHaveLength(200);
  });
});
