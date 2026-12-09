import { deliverySchema, type DeliveryInput } from "@caravan/sdk";
import { env, runInDurableObject } from "cloudflare:test";
import { beforeAll, describe, expect, it } from "vitest";
import { orgFor } from "../src/do/client";
import { FOREIGN } from "../src/do/delivery-errors";
import { DEFAULT_FIELD_SETTINGS } from "../src/shared/delivery-fields";
import { applyMigrations } from "./migrate";

beforeAll(applyMigrations);

// A fixed date well after the real clock: nothing here may start to differ once today passes it.
const DATE = "2036-03-09";
const PERSON = { kind: "person", id: "u1" } as const;
const KEY = { kind: "key", id: "key_1" } as const;
const ID = "csv_x";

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
    importRows: (...items: ReturnType<typeof draft>[]) => stub.importByStaff(name, items, PERSON),
    revision: async (id = ID) => (await sql<{ revision: number }>("SELECT revision FROM delivery WHERE external_id = ?", id))[0]?.revision,
    audit: () => sql<{ action: string; actor_kind: string; revision: number | null }>("SELECT action, actor_kind, revision FROM audit_log WHERE external_id IS NOT NULL ORDER BY id"),
  };
}

describe("the csv import write path", () => {
  it('imports a new delivery as revision 1 and records one person-actor "received" line with no name or address', async () => {
    const s = store("csv_new");
    expect(await s.importRows(draft())).toEqual([{ externalId: ID, result: "saved" }]);
    expect(await s.revision()).toBe(1);
    expect(await s.sql("SELECT source FROM delivery")).toEqual([{ source: "csv" }]);
    expect(await s.audit()).toEqual([{ action: "received", actor_kind: "person", revision: 1 }]);
    const lines = JSON.stringify(await s.sql("SELECT * FROM audit_log"));
    expect(lines).not.toContain("Zelda");
    expect(lines).not.toContain("Hidden Lane");
  });

  it("the same delivery again is unchanged and writes nothing", async () => {
    const s = store("csv_same");
    await s.importRows(draft());
    expect(await s.importRows(draft())).toEqual([{ externalId: ID, result: "unchanged" }]);
    expect(await s.revision()).toBe(1);
    expect(await s.audit()).toHaveLength(1);
  });

  it('changed content under the same id is saved as revision 2 with a "changed" line', async () => {
    const s = store("csv_changed");
    await s.importRows(draft());
    expect(await s.importRows(draft({ notes: "ring twice" }))).toEqual([{ externalId: ID, result: "saved" }]);
    expect(await s.revision()).toBe(2);
    expect(await s.audit()).toEqual([
      { action: "received", actor_kind: "person", revision: 1 },
      { action: "changed", actor_kind: "person", revision: 2 },
    ]);
  });

  it("two items with one id in one call both land: saved, then saved at revision 2", async () => {
    const s = store("csv_twice");
    expect(await s.importRows(draft(), draft({ notes: "later row" }))).toEqual([
      { externalId: ID, result: "saved" },
      { externalId: ID, result: "saved" },
    ]);
    expect(await s.revision()).toBe(2);
  });

  it("a removed row stays removed when the same content is imported again, and comes back when its content differs", async () => {
    const s = store("csv_removed");
    await s.importRows(draft());
    await s.stub.removeByStaff("csv_removed", ID, PERSON);
    expect(await s.importRows(draft())).toEqual([{ externalId: ID, result: "unchanged" }]);
    expect(await s.stub.deliveryForEdit("csv_removed", ID)).toBeNull();
    expect(await s.importRows(draft({ notes: "new" }))).toEqual([{ externalId: ID, result: "saved" }]);
    expect(await s.stub.deliveryForEdit("csv_removed", ID)).toMatchObject({ externalId: ID, notes: "new" });
    expect((await s.audit()).at(-1)).toEqual({ action: "received", actor_kind: "person", revision: 3 });
  });

  it("a row staff edited is saved over by an import whose content changed, at the next revision", async () => {
    const s = store("csv_edited");
    await s.importRows(draft());
    await s.stub.saveByStaff("csv_edited", draft({ notes: "by staff" }), PERSON, "edit");
    expect(await s.importRows(draft({ notes: "file changed" }))).toEqual([{ externalId: ID, result: "saved" }]);
    expect(await s.stub.deliveryForEdit("csv_edited", ID)).toMatchObject({ notes: "file changed" });
    expect(await s.revision()).toBe(3);
  });

  it("the same file again leaves a staff edit alone", async () => {
    const s = store("csv_edit_kept");
    await s.importRows(draft());
    await s.stub.saveByStaff("csv_edit_kept", draft({ notes: "by staff" }), PERSON, "edit");
    expect(await s.importRows(draft())).toEqual([{ externalId: ID, result: "unchanged" }]);
    expect(await s.stub.deliveryForEdit("csv_edit_kept", ID)).toMatchObject({ notes: "by staff" });
    expect(await s.revision()).toBe(2);
  });

  it("an edited then removed row stays removed when the same file is imported again", async () => {
    const s = store("csv_edit_removed");
    await s.importRows(draft());
    await s.stub.saveByStaff("csv_edit_removed", draft({ notes: "by staff" }), PERSON, "edit");
    await s.stub.removeByStaff("csv_edit_removed", ID, PERSON);
    expect(await s.importRows(draft())).toEqual([{ externalId: ID, result: "unchanged" }]);
    expect(await s.stub.deliveryForEdit("csv_edit_removed", ID)).toBeNull();
    expect(await s.importRows(draft({ notes: "file changed" }))).toEqual([{ externalId: ID, result: "saved" }]);
  });

  it("a csv row edited back to its imported content is unchanged on the same file, with nothing lost", async () => {
    const s = store("csv_edit_back");
    await s.importRows(draft());
    await s.stub.saveByStaff("csv_edit_back", draft({ notes: "by staff" }), PERSON, "edit");
    expect(await s.stub.saveByStaff("csv_edit_back", draft(), PERSON, "edit")).toEqual({ externalId: ID, result: "saved" });
    expect(await s.importRows(draft())).toEqual([{ externalId: ID, result: "unchanged" }]);
    expect(await s.stub.saveByStaff("csv_edit_back", draft(), PERSON, "edit")).toEqual({ externalId: ID, result: "unchanged" });
    expect(await s.stub.deliveryForEdit("csv_edit_back", ID)).toMatchObject({ notes: "" });
    expect(await s.revision()).toBe(3);
  });

  it("a changed file row that equals the staff edit moves the import hash forward without a new revision or audit line", async () => {
    const s = store("csv_hash_forward");
    await s.importRows(draft());
    await s.stub.saveByStaff("csv_hash_forward", draft({ notes: "by staff" }), PERSON, "edit");
    expect(await s.importRows(draft({ notes: "by staff" }))).toEqual([{ externalId: ID, result: "unchanged" }]);
    expect(await s.revision()).toBe(2);
    expect(await s.audit()).toHaveLength(2);
    await s.stub.saveByStaff("csv_hash_forward", draft({ notes: "second edit" }), PERSON, "edit");
    expect(await s.importRows(draft({ notes: "by staff" }))).toEqual([{ externalId: ID, result: "unchanged" }]);
    expect(await s.stub.deliveryForEdit("csv_hash_forward", ID)).toMatchObject({ notes: "second edit" });
    expect(await s.revision()).toBe(3);
    expect(await s.audit()).toHaveLength(3);
  });

  it("heldDays leaves out a hand delivery whose id starts with csv_", async () => {
    const s = store("csv_held_hand");
    await s.stub.saveByStaff("csv_held_hand", draft({ externalId: "csv_by_hand" }), PERSON, "add");
    await s.importRows(draft());
    expect(await s.stub.heldDays("csv_held_hand", ["csv_by_hand", ID])).toEqual({ [ID]: DATE });
  });

  it("a hand delivery's edit hashes the edit: the same edit again is unchanged, a different one is saved", async () => {
    const s = store("csv_hand");
    await s.stub.saveByStaff("csv_hand", draft({ externalId: "by_hand" }), PERSON, "add");
    expect(await s.stub.saveByStaff("csv_hand", draft({ externalId: "by_hand", notes: "a" }), PERSON, "edit")).toEqual({ externalId: "by_hand", result: "saved" });
    expect(await s.stub.saveByStaff("csv_hand", draft({ externalId: "by_hand", notes: "a" }), PERSON, "edit")).toEqual({ externalId: "by_hand", result: "unchanged" });
    expect(await s.stub.saveByStaff("csv_hand", draft({ externalId: "by_hand", notes: "b" }), PERSON, "edit")).toEqual({ externalId: "by_hand", result: "saved" });
    const [{ input_hash }] = await s.sql<{ input_hash: string }>("SELECT input_hash FROM delivery");
    expect(input_hash).toBeTruthy();
  });

  it('an invalid item is answered "invalid" and the others in the call are still saved', async () => {
    const s = store("csv_invalid");
    await s.stub.saveFieldSettings("csv_invalid", { ...DEFAULT_FIELD_SETTINGS, builtIn: { ...DEFAULT_FIELD_SETTINGS.builtIn, phone: "required" } }, KEY);
    const [bad, good] = await s.importRows(draft({ externalId: "bad", phone: null }), draft({ externalId: "good", phone: "555 0100" }));
    expect(bad).toEqual({ externalId: "bad", result: "invalid", error: "phone: required" });
    expect(good).toEqual({ externalId: "good", result: "saved" });
    expect(await s.sql("SELECT external_id FROM delivery")).toEqual([{ external_id: "good" }]);
  });

  it("an import cannot overwrite a hand or app delivery with the same id, and an app cannot overwrite a csv one", async () => {
    const s = store("csv_foreign");
    await s.stub.saveByStaff("csv_foreign", draft({ externalId: "by_hand" }), PERSON, "add");
    await s.stub.putDeliveries("csv_foreign", [deliverySchema.parse({ ...draft({ externalId: "by_app" }), revision: 1 })], KEY, "api");
    expect(await s.importRows(draft({ externalId: "by_hand", notes: "x" }), draft({ externalId: "by_app", notes: "x" }))).toEqual([
      { externalId: "by_hand", result: "invalid", error: FOREIGN },
      { externalId: "by_app", result: "invalid", error: FOREIGN },
    ]);
    await s.importRows(draft());
    expect(await s.stub.putDeliveries("csv_foreign", [deliverySchema.parse({ ...draft(), revision: 99 })], KEY, "api")).toEqual([{ externalId: ID, result: "invalid", error: FOREIGN }]);
  });

  it("a csv delivery can be edited and removed by staff, keeping source csv", async () => {
    const s = store("csv_staff");
    await s.importRows(draft());
    expect(await s.stub.saveByStaff("csv_staff", draft({ notes: "fixed" }), PERSON, "edit")).toEqual({ externalId: ID, result: "saved" });
    expect(await s.sql("SELECT source, revision FROM delivery")).toEqual([{ source: "csv", revision: 2 }]);
    expect(await s.stub.removeByStaff("csv_staff", ID, PERSON)).toEqual({ externalId: ID, result: "removed" });
    expect(await s.sql("SELECT source, removed FROM delivery")).toEqual([{ source: "csv", removed: 1 }]);
  });

  it("checkStaffDeliveries answers null for a good delivery and the checker's error for one missing a required field, and writes nothing", async () => {
    const s = store("csv_check");
    await s.stub.saveFieldSettings("csv_check", { ...DEFAULT_FIELD_SETTINGS, builtIn: { ...DEFAULT_FIELD_SETTINGS.builtIn, phone: "required" } }, KEY);
    const before = { audit: await s.sql("SELECT * FROM audit_log"), rows: await s.sql("SELECT * FROM delivery"), alarm: await runInDurableObject(s.stub, (_o, state) => state.storage.getAlarm()) };
    expect(await s.stub.checkStaffDeliveries("csv_check", [draft({ phone: "555 0100" }), draft({ phone: null })])).toEqual([null, "phone: required"]);
    expect(await s.sql("SELECT * FROM audit_log")).toEqual(before.audit);
    expect(await s.sql("SELECT * FROM delivery")).toEqual(before.rows);
    expect(await s.sql("SELECT * FROM address_point")).toEqual([]);
    expect(await runInDurableObject(s.stub, (_o, state) => state.storage.getAlarm())).toEqual(before.alarm);
  });
});
