import { env, runInDurableObject } from "cloudflare:test";
import { describe, expect, it } from "vitest";
import { orgFor } from "../src/do/client";
import type { DriverInput } from "../src/shared/driver";

const BY = { kind: "person", id: "usr_boss" } as const;
const shift: DriverInput = { code: "Z9", shiftStart: "08:00", shiftEnd: "16:00", maxStops: 30, active: true };

function store(name: string) {
  const stub = orgFor(env, name);
  const sql = <T extends Record<string, SqlStorageValue>>(query: string, ...bindings: (string | number)[]) =>
    runInDurableObject(stub, (_o, state) => state.storage.sql.exec<T>(query, ...bindings).toArray());
  return { stub, sql, org: name };
}

async function added(s: ReturnType<typeof store>, ...drivers: { name: string; code?: string | null; note?: string | null }[]) {
  const r = await s.stub.addPendingDrivers(s.org, drivers.map((d) => ({ code: null, note: null, ...d })), BY);
  if (!r.ok) throw new Error(r.problems.join("; "));
  return r.ids;
}

describe("drivers without a login in the store", () => {
  it("stores every line with the default profile, in line order, and audits one line each without names", async () => {
    const s = store("pen_add");
    const ids = await added(s, { name: "Zelda Quill", code: "A1", note: "van 2" }, { name: "Bo" });
    expect(ids).toHaveLength(2);
    for (const id of ids) expect(id).toMatch(/^pen_/);
    expect(await s.stub.listDrivers(s.org)).toEqual([
      { userId: ids[0], name: "Zelda Quill", note: "van 2", code: "A1", shiftStart: "09:00", shiftEnd: "17:00", maxStops: 60, active: true },
      { userId: ids[1], name: "Bo", note: null, code: null, shiftStart: "09:00", shiftEnd: "17:00", maxStops: 60, active: true },
    ]);
    const audit = await s.sql<{ action: string; actor_kind: string; actor_id: string }>("SELECT action, actor_kind, actor_id FROM audit_log");
    expect(audit).toEqual([
      { action: "driver_added", actor_kind: "person", actor_id: "usr_boss" },
      { action: "driver_added", actor_kind: "person", actor_id: "usr_boss" },
    ]);
    expect(JSON.stringify(await s.sql("SELECT * FROM audit_log"))).not.toContain("Zelda");
  });

  it("refuses the whole request when a code is held by an active driver", async () => {
    const s = store("pen_clash");
    await added(s, { name: "Held", code: "A1" });
    const result = await s.stub.addPendingDrivers(s.org, [{ name: "New", code: null, note: null }, { name: "Clash", code: "a1", note: null }], BY);
    expect(result).toEqual({ ok: false, problems: ["Line 2: another driver already has that code"] });
    expect(await s.stub.listDrivers(s.org)).toHaveLength(1);
    expect(await s.sql("SELECT id FROM audit_log")).toHaveLength(1);
  });

  it("names the pasted line in a code clash, not the position in the list", async () => {
    const s = store("pen_line");
    await added(s, { name: "Held", code: "A1" });
    const result = await s.stub.addPendingDrivers(s.org, [{ name: "Ada", code: null, note: null, line: 1 }, { name: "Bo", code: "A1", note: null, line: 3 }], BY);
    expect(result).toEqual({ ok: false, problems: ["Line 3: another driver already has that code"] });
  });

  it("lets a code be reused once its holder is inactive", async () => {
    const s = store("pen_inactive");
    const [id] = await added(s, { name: "Old", code: "A1" });
    await s.stub.deactivateDriver(s.org, id);
    expect((await s.stub.addPendingDrivers(s.org, [{ name: "New", code: "A1", note: null }], BY)).ok).toBe(true);
  });

  it("lists a signed-in driver with a null name and note", async () => {
    const s = store("pen_signed");
    await s.stub.saveDriver(s.org, "usr_a", shift);
    expect(await s.stub.listDrivers(s.org)).toEqual([{ userId: "usr_a", name: null, note: null, ...shift }]);
  });

  it("saves a pending profile but never creates one from a pen_ id", async () => {
    const s = store("pen_save");
    expect(await s.stub.saveDriver(s.org, "pen_missing", shift)).toBe("not here");
    expect(await s.stub.listDrivers(s.org)).toEqual([]);
    const [id] = await added(s, { name: "Ada", note: "van 2" });
    expect(await s.stub.saveDriver(s.org, id, shift)).toBe("saved");
    expect(await s.stub.listDrivers(s.org)).toEqual([{ userId: id, name: "Ada", note: "van 2", ...shift }]);
  });

  it("links a pending driver to a person: name cleared, note and profile kept", async () => {
    const s = store("pen_link");
    const [id] = await added(s, { name: "Ada", code: "A1", note: "van 2" });
    expect(await s.stub.linkDriver(s.org, id, "usr_ada", BY)).toBe("linked");
    expect(await s.stub.listDrivers(s.org)).toEqual([
      { userId: "usr_ada", name: null, note: "van 2", code: "A1", shiftStart: "09:00", shiftEnd: "17:00", maxStops: 60, active: true },
    ]);
    expect(await s.sql<{ action: string }>("SELECT action FROM audit_log ORDER BY id")).toEqual([{ action: "driver_added" }, { action: "driver_linked" }]);
  });

  it("will not link onto someone who already has a profile", async () => {
    const s = store("pen_set");
    const [id] = await added(s, { name: "Ada" });
    await s.stub.saveDriver(s.org, "usr_ada", shift);
    expect(await s.stub.linkDriver(s.org, id, "usr_ada", BY)).toBe("already set up");
    expect(await s.stub.listDrivers(s.org)).toHaveLength(2);
    expect(await s.sql("SELECT id FROM audit_log")).toHaveLength(1);
  });

  it("will not link a signed-in id or an unknown id", async () => {
    const s = store("pen_nope");
    await s.stub.saveDriver(s.org, "usr_a", shift);
    expect(await s.stub.linkDriver(s.org, "usr_a", "usr_b", BY)).toBe("not pending");
    expect(await s.stub.linkDriver(s.org, "pen_unknown", "usr_b", BY)).toBe("not pending");
    expect(await s.stub.listDrivers(s.org)).toHaveLength(1);
    expect(await s.sql("SELECT id FROM audit_log")).toHaveLength(0);
  });
});
