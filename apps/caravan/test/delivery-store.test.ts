import { deliverySchema, type DeliveryInput } from "@caravan/sdk";
import { env, runInDurableObject } from "cloudflare:test";
import { describe, expect, it } from "vitest";
import { addressKey } from "../src/core/address-key";
import { orgFor } from "../src/do/client";
import { DEFAULT_FIELD_SETTINGS, type FieldSettings, type OwnField } from "../src/shared/delivery-fields";

const DATE = "2026-12-09";
const KEY = { kind: "key", id: "key_1" } as const;
const base = deliverySchema.parse({ externalId: "d1", date: DATE, revision: 1, name: "A", address: { line: "1 Main St", city: "Toronto" }, serviceMinutes: 3 });
const delivery = (over: Partial<DeliveryInput> = {}) => deliverySchema.parse({ ...base, ...over });
const settings = (builtIn: Partial<FieldSettings["builtIn"]> = {}, own: OwnField[] = []): FieldSettings => ({
  ...DEFAULT_FIELD_SETTINGS,
  builtIn: { ...DEFAULT_FIELD_SETTINGS.builtIn, ...builtIn },
  own,
});
const gate: OwnField = { key: "gate", label: "Gate", type: "text", required: false, driverSees: true, retired: false, choices: [] };

function store(org: string) {
  const stub = orgFor(env, org);
  return {
    stub,
    put: async (...deliveries: ReturnType<typeof delivery>[]) => (await stub.putDeliveries(org, deliveries, KEY, "api")).map((r) => r.result),
    remove: async (externalId: string, revision: number) => (await stub.removeDeliveries(org, [{ externalId, revision }], KEY, "api"))[0].result,
    sql: <T extends Record<string, string | number | null>>(query: string, ...bindings: (string | number)[]) =>
      runInDurableObject(stub, (_o, state) => state.storage.sql.exec<T>(query, ...bindings).toArray()),
    list: (date = DATE) => stub.listDeliveries(org, date),
    points: () =>
      runInDurableObject(stub, (_o, state) => state.storage.sql.exec<{ key: string; status: string }>("SELECT key, status FROM address_point").toArray()),
  };
}

describe("delivery store", () => {
  it("keeps one delivery however often it is sent", async () => {
    const s = store("org_repeat");
    expect(await s.put(base)).toEqual(["saved"]);
    expect(await s.put(base)).toEqual(["unchanged"]);
    expect(await s.list()).toHaveLength(1);
  });

  it("never answers \"unchanged\" to a change that reuses a revision", async () => {
    const s = store("org_reuse");
    await s.put(base);
    expect(await s.put(delivery({ address: { ...base.address, line: "99 Other St" } }))).toEqual(["stale"]);
    expect((await s.list())[0].address.line).toBe("1 Main St");
  });

  it("ignores an older change that arrives late", async () => {
    const s = store("org_old");
    await s.put(delivery({ revision: 3, name: "New" }));
    expect(await s.put(delivery({ revision: 2, name: "Old" }))).toEqual(["stale"]);
    expect((await s.list())[0].name).toBe("New");
  });

  it("keeps a removed delivery removed until a newer change brings it back", async () => {
    const s = store("org_removed");
    await s.put(base);
    expect(await s.remove("d1", 4)).toBe("removed");
    expect(await s.remove("d1", 4)).toBe("unchanged");
    expect(await s.put(delivery({ revision: 4 }))).toEqual(["stale"]);
    expect(await s.list()).toHaveLength(0);
    expect(await s.put(delivery({ revision: 5 }))).toEqual(["saved"]);
    expect(await s.list()).toHaveLength(1);
    expect(await s.remove("d1", 2)).toBe("stale");
  });

  it("remembers a removal that arrives before its delivery", async () => {
    const s = store("org_early");
    expect(await s.remove("never-seen", 5)).toBe("removed");
    expect(await s.put(delivery({ externalId: "never-seen", revision: 1 }))).toEqual(["stale"]);
    expect(await s.list()).toHaveLength(0);
  });

  it("moves a delivery to its new date", async () => {
    const s = store("org_move");
    await s.put(base);
    await s.put(delivery({ revision: 2, date: "2026-12-10" }));
    expect(await s.list()).toHaveLength(0);
    expect(await s.list("2026-12-10")).toHaveLength(1);
  });

  it("asks for one lookup per building, and none when the app sends the point", async () => {
    const s = store("org_points");
    const unit = (id: string, unitNo: string) => delivery({ externalId: id, address: { ...base.address, unit: unitNo } });
    await s.put(unit("u1", "1"), unit("u2", "2"), delivery({ externalId: "p", address: { line: "2 Side St" }, point: { lat: 1, lng: 2 } }));
    expect(await s.points()).toEqual([{ key: addressKey(base.address), status: "pending" }]);
    const byId = Object.fromEntries((await s.list()).map((v) => [v.externalId, v.location]));
    expect(byId.u1).toEqual({ status: "pending", point: null, source: null });
    expect(byId.p).toEqual({ status: "found", point: { lat: 1, lng: 2 }, source: "app" });
  });

  it("shows a looked-up point, and a point fixed by staff over the app's own", async () => {
    const s = store("org_staff");
    await s.put(base, delivery({ externalId: "p", point: { lat: 1, lng: 2 } }));
    const setPoint = (status: string, source: string) =>
      runInDurableObject(s.stub, (_o, state) => {
        state.storage.sql.exec("UPDATE address_point SET status = ?, lat = 43, lng = -79, source = ?", status, source);
      });
    const locations = async () => Object.fromEntries((await s.list()).map((v) => [v.externalId, v.location]));
    await setPoint("doubtful", "lookup");
    expect((await locations()).d1).toEqual({ status: "doubtful", point: { lat: 43, lng: -79 }, source: "lookup" });
    expect((await locations()).p.source).toBe("app");
    await setPoint("found", "staff");
    expect((await locations()).p).toEqual({ status: "found", point: { lat: 43, lng: -79 }, source: "staff" });
  });

  it("writes one building the same way however it is typed, in any script", () => {
    const a = (line: string, extra: Record<string, string> = {}) => addressKey(delivery({ address: { line, ...extra } }).address);
    expect(a("1  Main St.")).toBe(a("1 main st"));
    expect(a("12 Main St")).not.toBe(a("1-2 Main St"));
    expect(a("1 Main St", { city: "York" })).not.toBe(a("1 Main St", { region: "York" }));
    expect(a("१२ गांधी मार्ग")).not.toBe(a("१२ गंधी मर्ग"));
  });

  it("answers \"unchanged\" to a resend the organization's later rules would change", async () => {
    const s = store("org_rules");
    await s.stub.saveFieldSettings("org_rules", settings({}, [gate]), KEY);
    expect(await s.put(delivery({ phone: "416-555-0100", fields: { gate: "12" } }))).toEqual(["saved"]);
    await s.stub.saveFieldSettings("org_rules", settings({ phone: "off" }, [gate]), KEY);
    expect(await s.put(delivery({ phone: "416-555-0100", fields: { gate: "12" } }))).toEqual(["unchanged"]);
    const required = { ...gate, key: "dock", label: "Dock", required: true };
    await s.stub.saveFieldSettings("org_rules", settings({ phone: "off" }, [gate, required]), KEY);
    expect(await s.put(delivery({ phone: "416-555-0100", fields: { gate: "12" } }))).toEqual(["unchanged"]);
  });

  it("recognises a resend without the fallback fields, and one with its keys in another order", async () => {
    const s = store("org_fallback");
    const { name: _n, serviceMinutes: _m, ...bare } = base;
    expect(await s.put(deliverySchema.parse(bare))).toEqual(["saved"]);
    expect(await s.put(deliverySchema.parse(bare))).toEqual(["unchanged"]);
    const reordered = { fields: {}, revision: 1, address: { city: "Toronto", line: "1 Main St" }, date: DATE, externalId: "x1" };
    const first = { externalId: "x1", date: DATE, revision: 1, address: { line: "1 Main St", city: "Toronto" }, fields: {} };
    expect(await s.put(deliverySchema.parse(first))).toEqual(["saved"]);
    expect(await s.put(deliverySchema.parse(reordered))).toEqual(["unchanged"]);
  });

  it("answers \"stale\" when a stored row has no hash to compare", async () => {
    const s = store("org_nohash");
    await s.put(base);
    await s.sql("UPDATE delivery SET input_hash = NULL");
    expect(await s.put(base)).toEqual(["stale"]);
  });

  it("refuses a write or removal from another source", async () => {
    const s = store("org_source");
    await s.put(base);
    await s.sql("UPDATE delivery SET source = 'hand'");
    const results = await s.stub.putDeliveries("org_source", [delivery({ revision: 2 })], KEY, "api");
    expect(results).toEqual([{ externalId: "d1", result: "invalid", error: "This delivery came from somewhere else" }]);
    expect(await s.stub.removeDeliveries("org_source", [{ externalId: "d1", revision: 2 }], KEY, "api")).toEqual(results);
    expect(await s.sql("SELECT revision, removed, source FROM delivery")).toEqual([{ revision: 1, removed: 0, source: "hand" }]);
    expect(await s.sql("SELECT action FROM audit_log")).toEqual([{ action: "received" }]);
  });

  it("stores nothing, and writes no audit line, for a refused delivery", async () => {
    const s = store("org_refused");
    await s.stub.saveFieldSettings("org_refused", settings({ phone: "required" }), KEY);
    const [result] = await s.stub.putDeliveries("org_refused", [delivery({ phone: null })], KEY, "api");
    expect(result).toEqual({ externalId: "d1", result: "invalid", error: "phone: required" });
    expect(await s.sql("SELECT * FROM delivery")).toEqual([]);
    expect(await s.points()).toEqual([]);
    expect(await s.sql("SELECT action FROM audit_log")).toEqual([{ action: "fields_changed" }]);
  });

  it("names the fields it ignored", async () => {
    const s = store("org_ignored");
    await s.stub.saveFieldSettings("org_ignored", settings({ phone: "off" }), KEY);
    expect(await s.stub.putDeliveries("org_ignored", [delivery({ phone: "416" })], KEY, "api")).toEqual([
      { externalId: "d1", result: "saved", ignored: ["phone"] },
    ]);
  });

  it("records who did what, and no customer detail", async () => {
    const s = store("org_audit");
    const secret = { name: "Zorblax Quimby", phone: "555-0187", email: "zq@example.com", notes: "leave behind the mauve door", fields: { gate: "Xylo-77" } };
    await s.stub.saveFieldSettings("org_audit", settings({}, [gate]), KEY);
    await s.put(delivery({ ...secret, address: { line: "88 Quuxington Way" } }));
    await s.put(delivery({ ...secret, revision: 2, address: { line: "88 Quuxington Way" } }));
    await s.remove("d1", 3);
    const rows = await s.sql("SELECT actor_kind, actor_id, action, external_id, revision FROM audit_log ORDER BY id");
    expect(rows.map((r) => [r.action, r.external_id, r.revision])).toEqual([
      ["fields_changed", null, null],
      ["received", "d1", 1],
      ["changed", "d1", 2],
      ["removed", "d1", 3],
    ]);
    expect(rows.every((r) => r.actor_kind === "key" && r.actor_id === "key_1")).toBe(true);
    const everything = JSON.stringify(await s.sql("SELECT * FROM audit_log"));
    for (const detail of ["Zorblax", "Quimby", "Quuxington", "555-0187", "zq@example.com", "mauve", "Xylo-77"]) expect(everything).not.toContain(detail);
  });

  it("records the version of the fields that judged each delivery", async () => {
    const s = store("org_version");
    expect(await s.stub.fieldSettings("org_version")).toMatchObject({ version: 0, settings: DEFAULT_FIELD_SETTINGS });
    await s.put(base);
    expect(await s.stub.saveFieldSettings("org_version", settings({ phone: "off" }), KEY)).toEqual({ version: 1 });
    await s.put(delivery({ externalId: "d2" }));
    expect(await s.stub.saveFieldSettings("org_version", settings({ phone: "off" }, [gate]), KEY)).toEqual({ version: 2 });
    await s.put(delivery({ externalId: "d3" }));
    expect(await s.sql("SELECT external_id, schema_version FROM delivery ORDER BY external_id")).toEqual([
      { external_id: "d1", schema_version: 0 },
      { external_id: "d2", schema_version: 1 },
      { external_id: "d3", schema_version: 2 },
    ]);
    const now = await s.stub.fieldSettings("org_version");
    expect(now.version).toBe(2);
    expect(now.settings.own).toEqual([gate]);
    expect(now.json).toMatchObject({ type: "object" });
    expect((await s.sql("SELECT version FROM delivery_schema ORDER BY version")).map((r) => r.version)).toEqual([1, 2]);
  });

  it("refuses a field change that breaks the rules, and keeps the version", async () => {
    const s = store("org_badfields");
    await s.stub.saveFieldSettings("org_badfields", settings({}, [gate]), KEY);
    expect(await s.stub.saveFieldSettings("org_badfields", settings(), KEY)).toEqual({ problem: expect.stringContaining("cannot be deleted") });
    expect((await s.stub.fieldSettings("org_badfields")).version).toBe(1);
    expect(await s.sql("SELECT action FROM audit_log")).toEqual([{ action: "fields_changed" }]);
  });
});
