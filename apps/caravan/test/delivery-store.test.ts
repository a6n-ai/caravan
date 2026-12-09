import { deliverySchema, type DeliveryInput } from "@caravan/sdk";
import { env, runInDurableObject } from "cloudflare:test";
import { describe, expect, it } from "vitest";
import { addressKey } from "../src/core/address-key";
import { orgFor } from "../src/do/client";

const DATE = "2026-12-09";
const base = deliverySchema.parse({ externalId: "d1", date: DATE, revision: 1, name: "A", address: { line: "1 Main St", city: "Toronto" }, serviceMinutes: 3 });
const delivery = (over: Partial<DeliveryInput> = {}) => deliverySchema.parse({ ...base, ...over });

function store(org: string) {
  const stub = orgFor(env, org);
  return {
    stub,
    put: async (...deliveries: ReturnType<typeof delivery>[]) => (await stub.putDeliveries(org, deliveries)).map((r) => r.result),
    remove: async (externalId: string, revision: number) => (await stub.removeDeliveries(org, [{ externalId, revision }]))[0].result,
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
});
