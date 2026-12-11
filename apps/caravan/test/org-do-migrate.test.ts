import { env, runInDurableObject } from "cloudflare:test";
import { describe, expect, it } from "vitest";
import { addressKey } from "../src/core/address-key";
import { orgFor } from "../src/do/client";
import { applied, migrate, ORG_MIGRATIONS } from "../src/do/migrations";

describe("organization store migrations", () => {
  it("brings a fresh store to the latest version, and running again changes nothing", async () => {
    const result = await runInDurableObject(orgFor(env, "org_fresh"), (_instance, state) => {
      const before = applied.count;
      return {
        version: state.storage.kv.get<number>("schema_version"),
        tables: state.storage.sql.exec<{ name: string }>("SELECT name FROM sqlite_master WHERE type = 'table'").toArray().map((r) => r.name),
        rerun: migrate(state.storage),
        appliedAgain: applied.count - before,
      };
    });
    expect(result.version).toBe(ORG_MIGRATIONS.length);
    expect(result.tables).toContain("driver");
    expect(result.tables).toEqual(expect.arrayContaining(["route_plan", "route", "route_stop", "route_unassigned"]));
    expect(result.version).toBe(6);
    expect(result.rerun).toBe(ORG_MIGRATIONS.length);
    expect(result.appliedAgain).toBe(0);
  });

  it("upgrades a v2 store with rows", async () => {
    const address = { line: "1 Main St", unit: null, city: null, region: null, postalCode: null, country: null };
    const old = {
      externalId: "d1", date: "2026-12-09", revision: 1, brand: null, name: "A", phone: null, email: null, address, point: null,
      notes: "", extras: [{ label: "Gate", value: "12" }], serviceMinutes: 3, load: null, window: null, messages: true,
    };
    await runInDurableObject(orgFor(env, "org_v2"), async (instance, state) => {
      // A new store is already current, so empty it and build it as version 2 left it.
      await state.storage.deleteAll();
      state.storage.sql.exec(ORG_MIGRATIONS[0]);
      state.storage.sql.exec(ORG_MIGRATIONS[1]);
      state.storage.kv.put("schema_version", 2);
      state.storage.sql.exec("INSERT INTO stop VALUES ('d1', '2026-12-09', 1, 0, ?, ?, 0)", JSON.stringify(old), addressKey(address));
      state.storage.sql.exec("INSERT INTO address_point VALUES (?, 'found', 43, -79, 'lookup', 0, 0, 0)", addressKey(address));

      expect(migrate(state.storage)).toBe(ORG_MIGRATIONS.length);

      const { extras: _dropped, ...kept } = old;
      const upgraded = { ...kept, orderRef: null, fields: {} };
      expect(await instance.listDeliveries("org_v2", "2026-12-09")).toStrictEqual([
        { ...upgraded, location: { status: "found", point: { lat: 43, lng: -79 }, source: "lookup" } },
      ]);
      // Version 2 kept no hash, so a reused revision cannot be proven a repeat.
      expect(await instance.putDeliveries("org_v2", [upgraded], { kind: "system", id: "test" }, "api")).toEqual([{ externalId: "d1", result: "stale" }]);
    });
  });

  it("upgrades a v3 store with audit lines", async () => {
    await runInDurableObject(orgFor(env, "org_v3"), async (_instance, state) => {
      await state.storage.deleteAll();
      for (const script of ORG_MIGRATIONS.slice(0, 3)) state.storage.sql.exec(script);
      state.storage.kv.put("schema_version", 3);
      state.storage.sql.exec("INSERT INTO audit_log (at, actor_kind, actor_id, action) VALUES (1, 'key', 'A', 'received'), (2, 'person', 'u1', 'fields_changed')");

      expect(migrate(state.storage)).toBe(ORG_MIGRATIONS.length);

      expect(state.storage.sql.exec("SELECT id FROM audit_log").toArray()).toHaveLength(2);
      expect(state.storage.sql.exec("SELECT name FROM sqlite_master WHERE name = 'audit_actor'").toArray()).toHaveLength(1);
    });
  });

  it("migrates once when the first requests arrive together", async () => {
    const before = applied.count;
    const lists = await Promise.all(Array.from({ length: 5 }, () => orgFor(env, "org_race").listDrivers("org_race")));
    expect(lists).toEqual([[], [], [], [], []]);
    expect(applied.count - before).toBe(ORG_MIGRATIONS.length);
  });

  it("refuses to serve another organization's name", async () => {
    await orgFor(env, "org_mine").listDrivers("org_mine");
    await runInDurableObject(orgFor(env, "org_mine"), async (instance) => {
      await expect(instance.listDrivers("org_theirs")).rejects.toThrow("another organization");
    });
  });

  it("upgrades a v4 store: a driver row survives with no name or note", async () => {
    await runInDurableObject(orgFor(env, "org_v4"), async (instance, state) => {
      await state.storage.deleteAll();
      for (const script of ORG_MIGRATIONS.slice(0, 4)) state.storage.sql.exec(script);
      state.storage.kv.put("schema_version", 4);
      state.storage.sql.exec("INSERT INTO driver VALUES ('usr_1', 'A1', '08:00', '16:00', 30, 1, 1, 1)");

      expect(migrate(state.storage)).toBe(ORG_MIGRATIONS.length);

      expect(await instance.listDrivers("org_v4")).toEqual([
        { userId: "usr_1", code: "A1", shiftStart: "08:00", shiftEnd: "16:00", maxStops: 30, active: true, name: null, note: null },
      ]);
    });
  });

  it("upgrades a v5 store without losing drivers or deliveries", async () => {
    await runInDurableObject(orgFor(env, "org_v5"), async (instance, state) => {
      await state.storage.deleteAll();
      for (const script of ORG_MIGRATIONS.slice(0, 5)) state.storage.sql.exec(script);
      state.storage.kv.put("schema_version", 5);
      state.storage.sql.exec("INSERT INTO driver VALUES ('usr_1', 'A1', '08:00', '16:00', 30, 1, 1, 1, 'Ana', NULL)");
      state.storage.sql.exec("INSERT INTO delivery (external_id, date, revision, removed, updated_at) VALUES ('d1', '2036-01-01', 1, 1, 0)");

      expect(migrate(state.storage)).toBe(6);

      expect(await instance.listDrivers("org_v5")).toHaveLength(1);
      expect(state.storage.sql.exec("SELECT external_id FROM delivery").toArray()).toHaveLength(1);
      expect(state.storage.sql.exec("SELECT name FROM sqlite_master WHERE name = 'route_stop'").toArray()).toHaveLength(1);
      expect(await instance.readPlan("org_v5", "2036-01-01")).toBeNull();
    });
  });
});
