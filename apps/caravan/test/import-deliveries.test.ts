import { deliverySchema } from "@caravan/sdk";
import { ForbiddenError, ValidationError } from "@foundry/commons/errors";
import { env, runInDurableObject } from "cloudflare:test";
import { beforeAll, describe, expect, it } from "vitest";
import * as ops from "../src/console/ops";
import { orgFor } from "../src/do/client";
import { checkImport, importDeliveries } from "../src/services/import-deliveries";
import { addByHand, editByHand, listStaffDeliveries, removeByHand } from "../src/services/staff-deliveries";
import { DEFAULT_FIELD_SETTINGS } from "../src/shared/delivery-fields";
import type { ImportRowIn } from "../src/shared/import";
import { join, org } from "./console-helpers";
import { applyMigrations } from "./migrate";

beforeAll(applyMigrations);

// Far from today, so nothing here depends on the real clock.
const DATE = "2036-03-09";
const FOREIGN_TEXT = "Order number: already used by a delivery that did not come from a file";
const UNREADABLE = "That file could not be read. Reload the page and try again.";

const row = (n: number, over: Record<string, unknown> = {}): ImportRowIn => ({
  row: n,
  delivery: { date: DATE, name: `Person ${n}`, address: { line: `${n} Main St`, city: "Toronto" }, orderRef: `A-${n}`, ...over },
});

async function store(slug: string) {
  const { organizationId, owner } = await org(slug);
  const stub = orgFor(env, organizationId);
  return {
    organizationId,
    owner,
    stub,
    check: (rows: ImportRowIn[]) => checkImport(env, owner.p, { rows }),
    send: (rows: ImportRowIn[]) => importDeliveries(env, owner.p, { rows }),
    list: () => listStaffDeliveries(env, owner.p, DATE),
    sql: <T extends Record<string, string | number | null>>(query: string, ...bindings: (string | number)[]) =>
      runInDurableObject(stub, (_o, state) => state.storage.sql.exec<T>(query, ...bindings).toArray()),
  };
}

describe("importing deliveries from a file", () => {
  it("importing a file twice reports unchanged the second time, with an order number and without", async () => {
    const s = await store("imp-twice");
    const rows = [row(1), row(2, { orderRef: null })];
    expect(await s.send(rows)).toEqual({ saved: 2, unchanged: 0, refused: [], ignored: [] });
    expect(await s.list()).toHaveLength(2);
    expect(await s.send(rows)).toEqual({ saved: 0, unchanged: 2, refused: [], ignored: [] });
    expect(await s.list()).toHaveLength(2);
  });

  it("a missing key and a null key make the same delivery", async () => {
    const s = await store("imp-null");
    const { phone: _phone, ...bare } = row(1, { orderRef: null }).delivery;
    await s.send([{ row: 1, delivery: bare }]);
    expect(await s.send([{ row: 1, delivery: { ...bare, phone: null } }])).toMatchObject({ saved: 0, unchanged: 1 });
  });

  it("the browser's own id is never used", async () => {
    const s = await store("imp-id");
    await s.send([row(1, { externalId: "hand_mine", orderRef: "Z-9" })]);
    expect((await s.list()).map((r) => r.externalId)).toEqual(["csv_Z-9"]);
  });

  it("a corrected row with an order number becomes revision 2 of the same delivery; without one it adds a second delivery", async () => {
    const s = await store("imp-correct");
    await s.send([row(1)]);
    expect(await s.send([row(1, { notes: "ring twice" })])).toMatchObject({ saved: 1, unchanged: 0 });
    expect(await s.list()).toHaveLength(1);
    expect(await s.sql("SELECT revision FROM delivery WHERE external_id = 'csv_A-1'")).toEqual([{ revision: 2 }]);

    await s.send([row(2, { orderRef: null })]);
    await s.send([row(2, { orderRef: null, notes: "ring twice" })]);
    expect(await s.list()).toHaveLength(3);
  });

  it("a csv id can never match a hand or app delivery: an app delivery with a csv_ id refuses the import row with the sentence, and the app's delivery is untouched", async () => {
    const s = await store("imp-foreign");
    const app = deliverySchema.parse({ externalId: "csv_A-1", date: DATE, revision: 1, name: "App Person", address: { line: "9 App Rd" }, serviceMinutes: 3 });
    await s.stub.putDeliveries(s.organizationId, [app], { kind: "key", id: "key_1" }, "api");
    expect(await s.send([row(1), row(2)])).toEqual({ saved: 1, unchanged: 0, refused: [{ row: 1, error: FOREIGN_TEXT }], ignored: [] });
    expect(await s.sql("SELECT source, revision FROM delivery WHERE external_id = 'csv_A-1'")).toEqual([{ source: "api", revision: 1 }]);
  });

  it("an imported delivery shows as from \"file\", can be edited and removed by staff, and its edit keeps source csv", async () => {
    const s = await store("imp-edit");
    await s.send([row(1)]);
    expect(await s.list()).toEqual([expect.objectContaining({ externalId: "csv_A-1", name: "Person 1", from: "file" })]);

    await editByHand(env, s.owner.p, { externalId: "csv_A-1", date: DATE, name: "Person 1", address: { line: "1 Main St", city: "Toronto" }, notes: "gate code 4" });
    expect(await s.sql("SELECT source, revision FROM delivery WHERE external_id = 'csv_A-1'")).toEqual([{ source: "csv", revision: 2 }]);

    await removeByHand(env, s.owner.p, { externalId: "csv_A-1" });
    expect(await s.list()).toEqual([]);
  });

  it("refusals carry the row number and field label and never the typed value", async () => {
    const s = await store("imp-refuse");
    const rows = [row(1, { name: "Marge Simpson", email: "not-an-email-zzz" }), { row: 7, delivery: { date: DATE, name: "Homer Simpson" } }, row(3)];
    const checked = await s.check(rows);
    const sent = await s.send(rows);
    for (const answer of [checked, sent]) {
      expect(answer.refused.map((r) => r.row)).toEqual([1, 7]);
      expect(answer.refused[0].error).toMatch(/email/i);
      expect(answer.refused[1].error).toMatch(/address/i);
      const text = JSON.stringify(answer);
      for (const typed of ["zzz", "Marge", "Homer", "Simpson"]) expect(text).not.toContain(typed);
    }
    expect(sent).toMatchObject({ saved: 1 });
  });

  it("a row with no address is refused in plain words, not schema text", async () => {
    const s = await store("imp-no-address");
    const bare = { row: 1, delivery: { date: DATE, name: "Person 1" } };
    for (const answer of [await s.check([bare]), await s.send([bare])]) {
      expect(answer.refused).toEqual([{ row: 1, error: "Address line: required" }]);
    }
  });

  it("a row the organization's required fields refuse is refused by label, and the rest are saved", async () => {
    const s = await store("imp-required");
    await ops.saveFields(env, s.owner.headers, { ...DEFAULT_FIELD_SETTINGS, builtIn: { ...DEFAULT_FIELD_SETTINGS.builtIn, brand: "required" } });
    const rows = [row(1), row(2, { brand: "Acme" })];
    const checked = await s.check(rows);
    expect(checked.refused).toHaveLength(1);
    expect(checked.refused[0]).toMatchObject({ row: 1 });
    expect(checked.refused[0].error).toMatch(/brand/i);
    expect(await s.send(rows)).toMatchObject({ saved: 1, refused: [{ row: 1 }] });
  });

  it("an order number longer than 60 characters is refused for that row only", async () => {
    const s = await store("imp-long");
    const sixty = "x".repeat(60);
    const result = await s.send([row(1), row(2, { orderRef: `${sixty}y` }), row(3, { orderRef: sixty })]);
    expect(result).toEqual({ saved: 2, unchanged: 0, refused: [{ row: 2, error: "Order number is too long" }], ignored: [] });
    expect((await s.check([row(2, { orderRef: `${sixty}y` })])).refused).toEqual([{ row: 2, error: "Order number is too long" }]);
  });

  it("an order number with a control character is refused for that row with \"Order number has characters that cannot be used\" and nothing else in the request is affected", async () => {
    const s = await store("imp-control");
    const rows = [row(1), row(2, { orderRef: "A\u00072" }), row(3, { orderRef: "A\t3" }), row(4)];
    const refused = [
      { row: 2, error: "Order number has characters that cannot be used" },
      { row: 3, error: "Order number has characters that cannot be used" },
    ];
    expect((await s.check(rows)).refused).toEqual(refused);
    expect(await s.send(rows)).toEqual({ saved: 2, unchanged: 0, refused, ignored: [] });
    expect((await s.list()).map((r) => r.externalId).sort()).toEqual(["csv_A-1", "csv_A-4"]);
  });

  it("a whitespace-only order number is a blank one: same id as a blank cell", async () => {
    const s = await store("imp-blank-ref");
    await s.send([row(1, { orderRef: null })]);
    const [{ externalId }] = await s.list();
    expect(externalId).toMatch(/^csv_[0-9a-f]{32}$/);
    expect(await s.send([row(1, { orderRef: "   " })])).toMatchObject({ saved: 0, unchanged: 1 });
    expect((await s.list()).map((r) => r.externalId)).toEqual([externalId]);
  });

  it("a request that repeats a row number keeps every refusal, in check and in import", async () => {
    const s = await store("imp-repeat-row");
    await ops.saveFields(env, s.owner.headers, { ...DEFAULT_FIELD_SETTINGS, builtIn: { ...DEFAULT_FIELD_SETTINGS.builtIn, brand: "required" } });
    const rows = [row(1, { email: "bad", brand: "Acme" }), row(1), row(1, { orderRef: "B-1", brand: "Acme" })];
    const checked = await s.check(rows);
    const sent = await s.send(rows);
    expect(checked.refused).toHaveLength(2);
    expect(checked.refused.map((r) => r.row)).toEqual([1, 1]);
    expect(sent.refused).toEqual(checked.refused);
    expect(sent).toMatchObject({ saved: 1 });
  });

  it("moves counts only rows the check accepted", async () => {
    const s = await store("imp-moves-accepted");
    const OTHER = "2036-03-10";
    await ops.saveFields(env, s.owner.headers, { ...DEFAULT_FIELD_SETTINGS, builtIn: { ...DEFAULT_FIELD_SETTINGS.builtIn, brand: "required" } });
    await s.send([row(1, { brand: "Acme" }), row(2, { brand: "Acme" })]);
    const answer = await s.check([row(1, { date: OTHER }), row(2, { date: OTHER, brand: "Acme" })]);
    expect(answer).toEqual({ refused: [{ row: 1, error: expect.stringMatching(/brand/i) }], moves: 1 });
  });

  it("check writes nothing: the list and the audit are the same before and after", async () => {
    const s = await store("imp-check");
    await s.send([row(1)]);
    const snapshot = async () => ({ list: await s.list(), audit: await s.sql("SELECT * FROM audit_log"), held: await s.sql("SELECT external_id, revision FROM delivery") });
    const before = await snapshot();
    expect(await s.check([row(1, { notes: "changed" }), row(2), row(3, { email: "bad" })])).toEqual({ refused: [{ row: 3, error: expect.stringMatching(/email/i) }], moves: 0 });
    expect(await snapshot()).toEqual(before);
  });

  it("check counts the rows whose order number is held live on another day, and writes nothing", async () => {
    const s = await store("imp-moves");
    const OTHER = "2036-03-10";
    expect((await s.check([row(1), row(2)])).moves).toBe(0);
    await s.send([row(1), row(2)]);
    expect((await s.check([row(1), row(2)])).moves).toBe(0);
    const before = await s.sql("SELECT external_id, date, revision FROM delivery ORDER BY external_id");
    const audit = await s.sql("SELECT * FROM audit_log");
    expect(await s.check([row(1, { date: OTHER }), row(2), row(3, { date: OTHER })])).toEqual({ refused: [], moves: 1 });
    expect(await s.sql("SELECT external_id, date, revision FROM delivery ORDER BY external_id")).toEqual(before);
    expect(await s.sql("SELECT * FROM audit_log")).toEqual(audit);
    await removeByHand(env, s.owner.p, { externalId: "csv_A-1" });
    expect((await s.check([row(1, { date: OTHER })])).moves).toBe(0);
  });

  it("heldDays answers the date of each live csv delivery and leaves the rest out", async () => {
    const s = await store("imp-held-days");
    await s.send([row(1), row(2)]);
    const { externalId: hand } = await addByHand(env, s.owner.p, { date: DATE, name: "H", address: { line: "1 Hand St" } });
    await removeByHand(env, s.owner.p, { externalId: "csv_A-2" });
    expect(await s.stub.heldDays(s.organizationId, ["csv_A-1", "csv_A-2", hand, "csv_none"])).toEqual({ "csv_A-1": DATE });
  });

  it("more than 500 rows, a missing rows key, or a row that is not an object is refused with the plain sentence", async () => {
    const s = await store("imp-shape");
    const bad: unknown[] = [
      { rows: Array.from({ length: 501 }, (_, i) => row(i + 1)) },
      {},
      null,
      "rows",
      { rows: "no" },
      { rows: [5] },
      { rows: [null] },
      { rows: [{ row: 1 }] },
      { rows: [{ row: 1, delivery: [] }] },
      { rows: [{ row: 0, delivery: {} }] },
      { rows: [{ row: 1.5, delivery: {} }] },
      { rows: [{ row: 1_000_001, delivery: {} }] },
    ];
    for (const input of bad) {
      await expect(checkImport(env, s.owner.p, input), JSON.stringify(input).slice(0, 40)).rejects.toThrow(new ValidationError(UNREADABLE));
      await expect(importDeliveries(env, s.owner.p, input)).rejects.toThrow(new ValidationError(UNREADABLE));
    }
    expect(await s.send(Array.from({ length: 500 }, (_, i) => row(i + 1, { orderRef: null, address: { line: `${i + 1} Many St` } })))).toMatchObject({ saved: 500 });
  });

  it("a dispatcher can check and import; a driver cannot (Forbidden both)", async () => {
    const s = await store("imp-roles");
    const dispatcher = await join(s.organizationId, "d@imp-roles.example", "dispatcher");
    const driver = await join(s.organizationId, "r@imp-roles.example", "driver");
    expect(await ops.checkImportOp(env, dispatcher.headers, { rows: [row(1)] })).toEqual({ refused: [], moves: 0 });
    expect(await ops.importOp(env, dispatcher.headers, { rows: [row(1)] })).toMatchObject({ saved: 1 });
    await expect(ops.checkImportOp(env, driver.headers, { rows: [row(1)] })).rejects.toThrow(ForbiddenError);
    await expect(ops.importOp(env, driver.headers, { rows: [row(1)] })).rejects.toThrow(ForbiddenError);
    await expect(checkImport(env, driver.p, { rows: [] })).rejects.toThrow(ForbiddenError);
    await expect(importDeliveries(env, driver.p, { rows: [] })).rejects.toThrow(ForbiddenError);
  });

  it("the audit holds one person-actor line per saved delivery and nothing from the file", async () => {
    const s = await store("imp-audit");
    await s.send([row(1, { name: "Marge Simpson", notes: "side door" }), row(2, { orderRef: null })]);
    await s.send([row(1, { name: "Marge Simpson", notes: "side door" })]);
    const audit = await s.sql("SELECT * FROM audit_log WHERE external_id IS NOT NULL");
    expect(audit).toHaveLength(2);
    expect(audit.every((a) => a.actor_kind === "person" && a.actor_id === s.owner.p.userId)).toBe(true);
    const text = JSON.stringify(await s.sql("SELECT * FROM audit_log"));
    for (const typed of ["Marge", "Simpson", "Person 2", "Main St", "Toronto", "side door"]) expect(text).not.toContain(typed);
  });

  it("fields the organization does not take are listed by label in ignored", async () => {
    const s = await store("imp-ignored");
    await ops.saveFields(env, s.owner.headers, { ...DEFAULT_FIELD_SETTINGS, builtIn: { ...DEFAULT_FIELD_SETTINGS.builtIn, phone: "off" } });
    expect(await s.send([row(1, { phone: "416-555-0100" }), row(2, { phone: "416-555-0101" })])).toEqual({ saved: 2, unchanged: 0, refused: [], ignored: ["Phone"] });
  });
});
