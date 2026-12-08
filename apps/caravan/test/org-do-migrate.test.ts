import { env, runInDurableObject } from "cloudflare:test";
import { describe, expect, it } from "vitest";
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
    expect(result.rerun).toBe(ORG_MIGRATIONS.length);
    expect(result.appliedAgain).toBe(0);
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
});
