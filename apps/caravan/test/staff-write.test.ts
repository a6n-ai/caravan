import { deliverySchema, type DeliveryInput } from "@caravan/sdk";
import { env, runInDurableObject } from "cloudflare:test";
import { beforeAll, describe, expect, it } from "vitest";
import { runCleanup } from "../src/do/cleanup";
import { orgFor } from "../src/do/client";
import { FOREIGN, EXISTS, NOT_HERE } from "../src/do/delivery-errors";
import { DEFAULT_FIELD_SETTINGS } from "../src/shared/delivery-fields";
import { applyMigrations } from "./migrate";

beforeAll(applyMigrations);

// A fixed date well after the real clock: nothing here may start to differ once today passes it.
const DATE = "2027-03-09";
const PERSON = { kind: "person", id: "u1" } as const;
const KEY = { kind: "key", id: "key_1" } as const;
const ID = "hand_x";

function draft(over: Partial<DeliveryInput> = {}) {
  const { revision: _revision, ...item } = deliverySchema.parse({ externalId: ID, date: DATE, revision: 1, name: "Zelda Quill", address: { line: "77 Hidden Lane", city: "Toronto" }, serviceMinutes: 3, ...over });
  return item;
}

function store(name: string) {
  const stub = orgFor(env, name);
  const sql = <T extends Record<string, SqlStorageValue>>(query: string, ...bindings: (string | number)[]) =>
    runInDurableObject(stub, (_o, state) => state.storage.sql.exec<T>(query, ...bindings).toArray());
  return {
    stub,
    sql,
    save: (item: ReturnType<typeof draft>, mode: "add" | "edit") => stub.saveByStaff(name, item, PERSON, mode),
    remove: (id = ID) => stub.removeByStaff(name, id, PERSON),
    putApp: (items: Parameters<typeof stub.putDeliveries>[1]) => stub.putDeliveries(name, items, KEY, "api"),
    revision: async (id = ID) => (await sql<{ revision: number }>("SELECT revision FROM delivery WHERE external_id = ?", id))[0]?.revision,
    audit: () => sql<{ action: string; actor_kind: string; revision: number | null }>("SELECT action, actor_kind, revision FROM audit_log WHERE external_id IS NOT NULL ORDER BY id"),
  };
}

describe("the staff write path", () => {
  it("adds with revision 1 and raises it by one on each change", async () => {
    const s = store("sw_rev");
    expect(await s.save(draft(), "add")).toEqual({ externalId: ID, result: "saved" });
    expect(await s.revision()).toBe(1);
    expect(await s.save(draft({ notes: "ring twice" }), "edit")).toMatchObject({ result: "saved" });
    expect(await s.revision()).toBe(2);
    expect(await s.save(draft({ notes: "ring once" }), "edit")).toMatchObject({ result: "saved" });
    expect(await s.revision()).toBe(3);
    expect(await s.audit()).toEqual([
      { action: "received", actor_kind: "person", revision: 1 },
      { action: "changed", actor_kind: "person", revision: 2 },
      { action: "changed", actor_kind: "person", revision: 3 },
    ]);
  });

  it("an identical edit is unchanged and writes nothing", async () => {
    const s = store("sw_same");
    await s.save(draft(), "add");
    expect(await s.save(draft(), "edit")).toEqual({ externalId: ID, result: "unchanged" });
    expect(await s.revision()).toBe(1);
    expect(await s.audit()).toHaveLength(1);
  });

  it("an edit that sends back what the check fills in is unchanged, and a real change still saves", async () => {
    const s = store("sw_derived");
    const bare = { externalId: "bare", name: undefined, serviceMinutes: undefined, address: { line: "8 Bare Rd", city: "Toronto" } };
    await s.save(draft(bare), "add");
    const rows = () => s.sql<{ minutes: number; name: string }>("SELECT json_extract(data, '$.serviceMinutes') AS minutes, json_extract(data, '$.name') AS name FROM delivery");
    expect(await rows()).toEqual([{ minutes: DEFAULT_FIELD_SETTINGS.defaultServiceMinutes, name: "8 Bare Rd, Toronto" }]);
    expect(await s.save(draft(bare), "edit")).toEqual({ externalId: "bare", result: "unchanged" });
    const derived = { ...bare, name: "8 Bare Rd, Toronto", serviceMinutes: DEFAULT_FIELD_SETTINGS.defaultServiceMinutes };
    expect(await s.save(draft(derived), "edit")).toEqual({ externalId: "bare", result: "unchanged" });
    expect(await s.revision("bare")).toBe(1);
    expect(await s.audit()).toHaveLength(1);
    expect(await s.save(draft({ ...derived, notes: "ring twice" }), "edit")).toMatchObject({ result: "saved" });
    expect(await s.revision("bare")).toBe(2);
    expect(await s.audit()).toHaveLength(2);
  });

  it("a hand delivery saved before this path still counts as unchanged", async () => {
    const s = store("sw_old");
    await s.stub.putDeliveries("sw_old", [deliverySchema.parse({ ...draft(), revision: 1 })], PERSON, "hand");
    expect(await s.save(draft(), "edit")).toEqual({ externalId: ID, result: "unchanged" });
    expect(await s.revision()).toBe(1);
  });

  it("edit of an app's delivery is refused and leaves it alone", async () => {
    const s = store("sw_foreign");
    await s.putApp([deliverySchema.parse({ ...draft(), revision: 4 })]);
    const before = await s.sql("SELECT revision, source, data FROM delivery");
    expect(await s.save(draft({ notes: "mine now" }), "edit")).toEqual({ externalId: ID, result: "invalid", error: FOREIGN });
    expect(await s.sql("SELECT revision, source, data FROM delivery")).toEqual(before);
  });

  it("an app cannot overwrite a staff-made delivery", async () => {
    const s = store("sw_app");
    await s.save(draft(), "add");
    expect(await s.putApp([deliverySchema.parse({ ...draft(), revision: 99 })])).toEqual([{ externalId: ID, result: "invalid", error: FOREIGN }]);
  });

  it("edit of a missing or removed delivery is refused", async () => {
    const s = store("sw_missing");
    expect(await s.save(draft({ externalId: "nope" }), "edit")).toEqual({ externalId: "nope", result: "invalid", error: NOT_HERE });
    await s.save(draft(), "add");
    await s.remove();
    expect(await s.save(draft({ notes: "back" }), "edit")).toEqual({ externalId: ID, result: "invalid", error: NOT_HERE });
    expect(await s.sql("SELECT removed FROM delivery WHERE external_id = ?", ID)).toEqual([{ removed: 1 }]);
  });

  it("liveSource answers the source of a live row, null for a removed or missing one", async () => {
    const s = store("sw_source");
    await s.save(draft(), "add");
    await s.putApp([deliverySchema.parse({ ...draft({ externalId: "app_1" }), revision: 1 })]);
    expect(await s.stub.liveSource("sw_source", ID)).toBe("hand");
    expect(await s.stub.liveSource("sw_source", "app_1")).toBe("api");
    expect(await s.stub.liveSource("sw_source", "nope")).toBeNull();
    await s.remove();
    expect(await s.stub.liveSource("sw_source", ID)).toBeNull();
  });

  it("add never overwrites", async () => {
    const s = store("sw_exists");
    await s.save(draft(), "add");
    expect(await s.save(draft({ notes: "again" }), "add")).toEqual({ externalId: ID, result: "invalid", error: EXISTS });
    expect(await s.revision()).toBe(1);
  });

  it("removal marks the delivery removed, raises the revision, and is audited", async () => {
    const s = store("sw_remove");
    await s.save(draft(), "add");
    expect(await s.remove()).toEqual({ externalId: ID, result: "removed" });
    expect((await s.stub.deliveriesForStaff("sw_remove", DATE)).map((d) => d.externalId)).toEqual([]);
    expect(await s.revision()).toBe(2);
    expect((await s.audit()).at(-1)).toEqual({ action: "removed", actor_kind: "person", revision: 2 });
    expect(await s.remove()).toEqual({ externalId: ID, result: "invalid", error: NOT_HERE });
  });

  it("an app's delivery cannot be removed by staff", async () => {
    const s = store("sw_remove_app");
    await s.putApp([deliverySchema.parse({ ...draft(), revision: 1 })]);
    expect(await s.remove()).toEqual({ externalId: ID, result: "invalid", error: FOREIGN });
    expect((await s.stub.deliveriesForStaff("sw_remove_app", DATE)).map((d) => d.externalId)).toEqual([ID]);
  });

  it("a removed delivery's details are kept only as long as the retention rule says", async () => {
    const s = store("sw_retention");
    await s.save(draft(), "add");
    await s.remove();
    const data = () => s.sql<{ data: string | null }>("SELECT data FROM delivery");
    expect((await data())[0].data).not.toBeNull();
    await runInDurableObject(s.stub, (_o, state) => runCleanup(state.storage, Date.parse("2027-06-20T15:00:00Z")));
    expect((await data())[0].data).toBeNull();
  });

  it("an edit that changes the address waits for a lookup, and one that keeps it keeps the pin", async () => {
    const s = store("sw_pin");
    await s.save(draft(), "add");
    await s.stub.fixPin("sw_pin", ID, { lat: 43.65, lng: -79.38 }, PERSON);
    await s.save(draft({ notes: "side door" }), "edit");
    expect((await s.stub.deliveriesForStaff("sw_pin", DATE))[0].location).toMatchObject({ status: "found", source: "staff" });
    await s.save(draft({ notes: "side door", address: { line: "9 Elsewhere Ave", city: "Toronto" } }), "edit");
    const moved = (await s.stub.deliveriesForStaff("sw_pin", DATE))[0];
    expect(moved.location.status).toBe("pending");
    expect(moved.location.point).toBeNull();
  });

  it("a nameless delivery stores its address text as the name", async () => {
    const s = store("sw_name");
    const nameOf = async (id: string) => (await s.sql<{ name: string }>("SELECT json_extract(data, '$.name') AS name FROM delivery WHERE external_id = ?", id))[0].name;
    await s.save(draft({ externalId: "bare", name: undefined, address: { line: "8 Bare Rd", city: "Toronto" } }), "add");
    expect(await nameOf("bare")).toBe("8 Bare Rd, Toronto");
    await s.save(draft({ externalId: "line_only", name: undefined, address: { line: "3 Short St" } }), "add");
    expect(await nameOf("line_only")).toBe("3 Short St");

    await s.putApp([deliverySchema.parse({ ...draft({ externalId: "app_bare", name: undefined }), revision: 1 })]);
    expect(await nameOf("app_bare")).toBe("app_bare");

    await s.stub.saveFieldSettings("sw_name", { ...DEFAULT_FIELD_SETTINGS, builtIn: { ...DEFAULT_FIELD_SETTINGS.builtIn, name: "off" } }, PERSON);
    await s.save(draft({ externalId: "off", name: "Typed Name", address: { line: "4 Off Rd", city: "Toronto" } }), "add");
    expect(await nameOf("off")).toBe("4 Off Rd, Toronto");
  });

  it("two saves in a row both land and the last wins", async () => {
    const s = store("sw_race");
    await s.save(draft(), "add");
    await s.save(draft({ notes: "first" }), "edit");
    await s.save(draft({ notes: "second" }), "edit");
    expect(await s.revision()).toBe(3);
    expect((await s.stub.deliveryForEdit("sw_race", ID))?.notes).toBe("second");
  });

  it("deliveryForEdit answers only for a live staff-made delivery", async () => {
    const s = store("sw_edit");
    await s.save(draft(), "add");
    expect(await s.stub.deliveryForEdit("sw_edit", ID)).toMatchObject({ externalId: ID, name: "Zelda Quill", orderRef: null, fields: {} });
    await s.putApp([deliverySchema.parse({ ...draft({ externalId: "app_one" }), revision: 1 })]);
    expect(await s.stub.deliveryForEdit("sw_edit", "app_one")).toBeNull();
    expect(await s.stub.deliveryForEdit("sw_edit", "unknown")).toBeNull();
    await s.remove();
    expect(await s.stub.deliveryForEdit("sw_edit", ID)).toBeNull();
  });

  it("no audit row holds a name or an address", async () => {
    const s = store("sw_audit");
    await s.save(draft(), "add");
    await s.save(draft({ notes: "x" }), "edit");
    await s.remove();
    const rows = JSON.stringify(await s.sql("SELECT * FROM audit_log"));
    expect(rows).not.toContain("Zelda");
    expect(rows).not.toContain("Hidden Lane");
  });
});
