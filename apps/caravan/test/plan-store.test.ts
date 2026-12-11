import { env, runInDurableObject } from "cloudflare:test";
import { describe, expect, it } from "vitest";
import { orgFor } from "../src/do/client";
import { runCleanup } from "../src/do/cleanup";
import type { StoredPlan } from "../src/shared/plan-edit";

const BY = { kind: "person", id: "usr_boss" } as const;
const DATE = "2036-03-04";

function store(name: string) {
  const stub = orgFor(env, name);
  const sql = <T extends Record<string, SqlStorageValue>>(query: string, ...bindings: (string | number)[]) =>
    runInDurableObject(stub, (_o, state) => state.storage.sql.exec<T>(query, ...bindings).toArray());
  return { stub, sql, org: name };
}

const stop = (externalId: string, arrival: number) => ({ externalId, arrival, legMinutes: 5 });
const route = (driverId: string, ids: string[]) => ({
  driverId,
  shiftStart: 540,
  shiftEnd: 1020,
  driveMinutes: 5 * ids.length,
  distanceMetres: 1200,
  stops: ids.map((id, i) => stop(id, 560 + i * 10)),
});
const plan = (routes: StoredPlan["routes"], unassigned: StoredPlan["unassigned"] = [], status: StoredPlan["status"] = "draft"): StoredPlan => ({ date: DATE, status, routes, unassigned, engine: "test" });
const expectedOf = async (s: ReturnType<typeof store>) => {
  const held = (await s.stub.readPlan(s.org, DATE))!;
  return { plan: held.plan, plannedAt: held.plannedAt };
};
const pins = { s1: "43,-79", s2: "43,-78" };

describe("a day's route plan in the store", () => {
  it("round-trips routes in order, with stops and what was left out", async () => {
    const s = store("plan_roundtrip");
    const saved = plan([route("d_b", ["s3", "s1"]), route("d_a", ["s2"])], [{ externalId: "s9", reason: "Could not fit" }]);
    await s.stub.savePlan(s.org, DATE, saved, pins, BY);
    const read = await s.stub.readPlan(s.org, DATE);
    expect(read).toMatchObject({ pinKeys: pins, publishedAt: null });
    expect(read!.plannedAt).toBeGreaterThan(0);
    expect(read!.plan).toEqual(saved);
  });

  it("answers null for a day with no plan", async () => {
    const s = store("plan_none");
    expect(await s.stub.readPlan(s.org, DATE)).toBeNull();
  });

  it("replaces everything when the same day is saved again", async () => {
    const s = store("plan_replace");
    await s.stub.savePlan(s.org, DATE, plan([route("d_a", ["s1", "s2"])], [{ externalId: "s9", reason: "x" }]), pins, BY);
    const next = plan([route("d_a", ["s2"])]);
    await s.stub.savePlan(s.org, DATE, next, { s2: "43,-78" }, BY);
    const read = await s.stub.readPlan(s.org, DATE);
    expect(read!.plan).toEqual(next);
    expect(read!.pinKeys).toEqual({ s2: "43,-78" });
    expect(await s.sql("SELECT external_id FROM route_stop")).toHaveLength(1);
  });

  it("leaves the old plan intact when a save fails midway", async () => {
    const s = store("plan_atomic");
    const old = plan([route("d_a", ["s1"])]);
    await s.stub.savePlan(s.org, DATE, old, pins, BY);
    // The same stop on two routes breaks the database's one-route-per-stop key.
    await runInDurableObject(s.stub, async (instance) => {
      await expect(instance.savePlan(s.org, DATE, plan([route("d_a", ["s5"]), route("d_b", ["s5"])]), pins, BY)).rejects.toThrow("UNIQUE");
    });
    expect((await s.stub.readPlan(s.org, DATE))!.plan).toEqual(old);
    expect(await s.sql("SELECT id FROM audit_log")).toHaveLength(1);
  });

  it("keeps plans of other days apart", async () => {
    const s = store("plan_days");
    await s.stub.savePlan(s.org, DATE, plan([route("d_a", ["s1"])]), pins, BY);
    await s.stub.savePlan(s.org, "2036-03-05", { ...plan([route("d_a", ["s1"])]), date: "2036-03-05" }, pins, BY);
    expect(await s.sql("SELECT plan_date FROM route_stop")).toHaveLength(2);
  });

  it("saves an edit without touching the status or the pins, and refuses an unknown day", async () => {
    const s = store("plan_edit");
    expect(await s.stub.saveEdit(s.org, DATE, plan([]), BY, { plan: plan([]), plannedAt: 0 })).toBe("no plan");
    await s.stub.savePlan(s.org, DATE, plan([route("d_a", ["s1", "s2"])]), pins, BY);
    await s.stub.publishPlan(s.org, DATE, BY, await expectedOf(s));
    const edited = plan([route("d_a", ["s2"])], [{ externalId: "s1", reason: "moved out" }], "published");
    expect(await s.stub.saveEdit(s.org, DATE, edited, BY, await expectedOf(s))).toBe("saved");
    const read = await s.stub.readPlan(s.org, DATE);
    expect(read!.plan).toEqual(edited);
    expect(read!.pinKeys).toEqual(pins);
    expect(read!.publishedAt).not.toBeNull();
  });

  it("publishes once", async () => {
    const s = store("plan_publish");
    expect(await s.stub.publishPlan(s.org, DATE, BY, { plan: plan([]), plannedAt: 0 })).toBe("no plan");
    await s.stub.savePlan(s.org, DATE, plan([route("d_a", ["s1"])]), pins, BY);
    expect(await s.stub.publishPlan(s.org, DATE, BY, await expectedOf(s))).toBe("published");
    expect(await s.stub.publishPlan(s.org, DATE, BY, await expectedOf(s))).toBe("already published");
    const read = await s.stub.readPlan(s.org, DATE);
    expect(read!.plan.status).toBe("published");
    expect(read!.publishedAt).toBeGreaterThan(0);
  });

  it("a new save of a published day is a draft again", async () => {
    const s = store("plan_redraft");
    await s.stub.savePlan(s.org, DATE, plan([route("d_a", ["s1"])]), pins, BY);
    await s.stub.publishPlan(s.org, DATE, BY, await expectedOf(s));
    await s.stub.savePlan(s.org, DATE, plan([route("d_a", ["s1"])]), pins, BY);
    const read = await s.stub.readPlan(s.org, DATE);
    expect(read!.plan.status).toBe("draft");
    expect(read!.publishedAt).toBeNull();
  });

  it("tells a driver's stops only once published", async () => {
    const s = store("plan_by_stop");
    await s.stub.savePlan(s.org, DATE, plan([route("d_a", ["s1"]), route("d_b", ["s2"])]), pins, BY);
    expect(await s.stub.plannedDriversByStop(s.org, DATE)).toEqual({});
    await s.stub.publishPlan(s.org, DATE, BY, await expectedOf(s));
    expect(await s.stub.plannedDriversByStop(s.org, DATE)).toEqual({ s1: "d_a", s2: "d_b" });
    expect(await s.stub.plannedDriversByStop(s.org, "2036-03-05")).toEqual({});
  });

  it("audits one line per write, with no stop id", async () => {
    const s = store("plan_audit");
    await s.stub.savePlan(s.org, DATE, plan([route("d_a", ["s1"])]), pins, BY);
    await s.stub.saveEdit(s.org, DATE, plan([route("d_a", ["s1"])]), BY, await expectedOf(s));
    await s.stub.publishPlan(s.org, DATE, BY, await expectedOf(s));
    expect(await s.stub.publishPlan(s.org, DATE, BY, await expectedOf(s))).toBe("already published");
    expect(await s.stub.saveEdit(s.org, "2036-04-01", plan([]), BY, { plan: plan([]), plannedAt: 0 })).toBe("no plan");
    const audit = await s.sql<{ action: string; actor_kind: string; actor_id: string; external_id: string | null }>("SELECT action, actor_kind, actor_id, external_id FROM audit_log ORDER BY id");
    expect(audit).toEqual([
      { action: "plan_created", actor_kind: "person", actor_id: "usr_boss", external_id: null },
      { action: "route_edited", actor_kind: "person", actor_id: "usr_boss", external_id: null },
      { action: "plan_published", actor_kind: "person", actor_id: "usr_boss", external_id: null },
    ]);
  });

  it("refuses another organization's name", async () => {
    const s = store("plan_bind");
    await s.stub.readPlan(s.org, DATE);
    await runInDurableObject(s.stub, async (instance) => {
      await expect(instance.readPlan("org_theirs", DATE)).rejects.toThrow("another organization");
      await expect(instance.savePlan("org_theirs", DATE, plan([]), {}, BY)).rejects.toThrow("another organization");
    });
  });

  it("clean-up deletes plans past the kept days with their stops, keeps newer ones, and a plan alone keeps clean-up scheduled", async () => {
    const s = store("plan_cleanup");
    const old = "2020-01-01";
    await s.stub.savePlan(s.org, old, { ...plan([route("d_a", ["o1"])], [{ externalId: "o2", reason: "x" }]), date: old }, { o1: "43,-79" }, BY);
    await s.stub.savePlan(s.org, DATE, plan([route("d_a", ["s1"])]), pins, BY);
    const count = async (table: string) => (await s.sql<{ n: number }>(`SELECT COUNT(*) AS n FROM ${table}`))[0].n;
    await runInDurableObject(s.stub, (_o, state) => runCleanup(state.storage, Date.parse("2026-12-11T12:00:00Z")));
    expect([await count("route_plan"), await count("route"), await count("route_stop"), await count("route_unassigned")]).toEqual([1, 1, 1, 0]);
    expect(await s.stub.readPlan(s.org, old)).toBeNull();
    expect(await s.stub.readPlan(s.org, DATE)).not.toBeNull();
    expect(await runInDurableObject(s.stub, (_o, state) => state.storage.kv.get("next_cleanup_at"))).toBeGreaterThan(0);
  });

  it("refuses an edit built from a plan that has changed since, and writes nothing", async () => {
    const s = store("plan_changed");
    await s.stub.savePlan(s.org, DATE, plan([route("d_a", ["s1", "s2"])]), pins, BY);
    const stale = await expectedOf(s);
    await s.stub.savePlan(s.org, DATE, plan([route("d_b", ["s1", "s2"])]), pins, BY);
    expect(await s.stub.saveEdit(s.org, DATE, plan([route("d_a", ["s2"])]), BY, stale)).toBe("changed");
    expect((await s.stub.readPlan(s.org, DATE))!.plan.routes.map((r) => r.driverId)).toEqual(["d_b"]);
    expect(await s.sql("SELECT 1 FROM audit_log WHERE action = 'route_edited'")).toHaveLength(0);
  });

  it("refuses to publish a plan other than the one looked at, and publishes nothing", async () => {
    const s = store("plan_publish_changed");
    await s.stub.savePlan(s.org, DATE, plan([route("d_a", ["s1"])]), pins, BY);
    const seen = await expectedOf(s);
    await s.stub.savePlan(s.org, DATE, plan([route("d_b", ["s1"])]), pins, BY);
    expect(await s.stub.publishPlan(s.org, DATE, BY, seen)).toBe("changed");
    expect((await s.stub.readPlan(s.org, DATE))!.plan.status).toBe("draft");
    expect(await s.sql("SELECT 1 FROM audit_log WHERE action = 'plan_published'")).toHaveLength(0);
  });
});
