import { ForbiddenError, ValidationError } from "@foundry/commons/errors";
import { env, runInDurableObject } from "cloudflare:test";
import { beforeAll, describe, expect, it } from "vitest";
import * as ops from "../src/console/ops";
import { RETENTION_PROBLEM, runCleanup } from "../src/do/cleanup";
import { orgFor } from "../src/do/client";
import { OrgDO } from "../src/do/org-do";
import { checked } from "./checked";
import { join, org } from "./console-helpers";
import { applyMigrations } from "./migrate";

beforeAll(applyMigrations);

const SYSTEM = { kind: "system", id: "test" } as const;
const DAY = 86_400_000;
const dayOffset = (days: number) => new Date(Date.now() + days * DAY).toISOString().slice(0, 10);
const send = (externalId: string, date: string, extra: object = {}) =>
  checked({ externalId, date, revision: 1, name: "A", address: { line: `${externalId} Main St` }, serviceMinutes: 3, orderRef: `ref-${externalId}`, ...extra });

type Row = { external_id: string; date: string | null; revision: number; removed: number; data: string | null; address_key: string | null; order_ref: string | null; input_hash: string | null; source: string };

async function store(name: string) {
  const stub = orgFor(env, name);
  const query = <T extends Record<string, SqlStorageValue>>(sql: string) => runInDurableObject(stub, (_o, state) => state.storage.sql.exec<T>(sql).toArray());
  return {
    stub,
    put: (items: ReturnType<typeof send>[]) => stub.putDeliveries(name, items, SYSTEM, "api"),
    clean: (now = Date.now()) => runInDurableObject(stub, (_o, state) => runCleanup(state.storage, now)),
    rows: () => query<Row>("SELECT * FROM delivery ORDER BY external_id"),
    row: async (id: string) => (await query<Row>(`SELECT * FROM delivery WHERE external_id = '${id}'`))[0],
    audit: (action: string) => query<{ actor_kind: string; actor_id: string; external_id: string | null; revision: number | null }>(`SELECT * FROM audit_log WHERE action = '${action}' ORDER BY id`),
    points: () => query<{ key: string; source: string | null }>("SELECT key, source FROM address_point ORDER BY key"),
    sql: (statement: string) => runInDurableObject(stub, (_o, state) => void state.storage.sql.exec(statement)),
    alarm: () => runInDurableObject(stub, (_o, state) => state.storage.getAlarm()),
    wake: () => runInDurableObject(stub, (o) => o.alarm()),
  };
}

describe("clearing old details", () => {
  it("clears what is past the days plus one, keeps the rest, and writes one line each", async () => {
    const s = await store("ret_clear");
    await s.put([send("old", dayOffset(-92)), send("edge", dayOffset(-91)), send("recent", dayOffset(-89)), send("later", dayOffset(5)), send("gone", dayOffset(-100))]);
    await s.stub.removeDeliveries("ret_clear", [{ externalId: "gone", revision: 2 }], SYSTEM, "api");
    await s.clean();

    const byId = Object.fromEntries((await s.rows()).map((r) => [r.external_id, r]));
    for (const id of ["old", "gone"]) {
      expect(byId[id]).toMatchObject({ data: null, address_key: null, order_ref: null, input_hash: null, source: "api" });
    }
    expect(byId.old).toMatchObject({ revision: 1, date: dayOffset(-92), removed: 0 });
    expect(byId.gone).toMatchObject({ revision: 2, removed: 1 });
    for (const id of ["edge", "recent", "later"]) {
      expect(byId[id].data, id).not.toBeNull();
      expect(byId[id].input_hash, id).not.toBeNull();
    }
    const lines = await s.audit("details_deleted");
    expect(lines.map((l) => l.external_id).sort()).toEqual(["gone", "old"]);
    expect(lines[0]).toMatchObject({ actor_kind: "system", actor_id: "cleanup" });
    await s.clean();
    expect(await s.audit("details_deleted")).toHaveLength(2);
  });

  it("never lists a cleared delivery", async () => {
    const s = await store("ret_list");
    const date = dayOffset(-200);
    await s.put([send("old", date)]);
    await s.clean();
    expect(await s.stub.listDeliveries("ret_list", date)).toEqual([]);
  });

  it("answers stale when the cleared revision is sent again, and takes a newer one", async () => {
    const s = await store("ret_stale");
    const old = send("old", dayOffset(-200));
    await s.put([old]);
    await s.clean();
    expect(await s.put([old])).toEqual([{ externalId: "old", result: "stale" }]);
    expect((await s.put([{ ...old, revision: 2 }]))[0].result).toBe("saved");
  });

  it("deletes looked-up points nobody uses, and keeps staff pins and points still used", async () => {
    const s = await store("ret_points");
    await s.put([send("old", dayOffset(-200)), send("older", dayOffset(-300)), send("fresh", dayOffset(1))]);
    const keyOf = async (id: string) => (await s.row(id)).address_key!;
    const [old, older, fresh] = [await keyOf("old"), await keyOf("older"), await keyOf("fresh")];
    await s.sql(`UPDATE address_point SET source = 'staff', status = 'found', lat = 1, lng = 2 WHERE key = '${older}'`);
    await s.sql(`UPDATE address_point SET source = 'lookup', status = 'found', lat = 1, lng = 2 WHERE key = '${old}'`);
    await s.clean();
    expect((await s.points()).map((p) => p.key).sort()).toEqual([older, fresh].sort());
  });

  it("deletes a pending point with no source once nothing uses it", async () => {
    const s = await store("ret_pending");
    await s.put([send("old", dayOffset(-200))]);
    expect(await s.points()).toHaveLength(1);
    await s.clean();
    expect(await s.points()).toEqual([]);
  });
});

describe("how long details are kept", () => {
  it("defaults to 90, accepts 30 and 730, and refuses anything else in plain words", async () => {
    const s = await store("ret_days");
    expect(await s.stub.retention("ret_days")).toBe(90);
    for (const bad of [29, 731, 45.5, Number.NaN]) {
      const result = await s.stub.saveRetention("ret_days", bad, { kind: "person", id: "u1" });
      expect(result, String(bad)).toEqual({ problem: expect.stringContaining("30") });
    }
    expect(await s.stub.retention("ret_days")).toBe(90);
    expect(await s.audit("retention_changed")).toHaveLength(0);
    expect(await s.stub.saveRetention("ret_days", 30, { kind: "person", id: "u1" })).toEqual({ ok: true });
    expect(await s.stub.retention("ret_days")).toBe(30);
    expect(await s.stub.saveRetention("ret_days", 730, { kind: "person", id: "u1" })).toEqual({ ok: true });
    const lines = await s.audit("retention_changed");
    expect(lines).toHaveLength(2);
    expect(lines[0]).toMatchObject({ actor_kind: "person", actor_id: "u1", external_id: null, revision: null });
  });

  it("clears by the saved days", async () => {
    const s = await store("ret_short");
    await s.put([send("a", dayOffset(-40))]);
    await s.clean();
    expect((await s.row("a")).data).not.toBeNull();
    await s.stub.saveRetention("ret_short", 30, { kind: "person", id: "u1" });
    await s.clean();
    expect((await s.row("a")).data).toBeNull();
  });

  it("counts what a run with those days would clear", async () => {
    const s = await store("ret_count");
    await s.put([send("a", dayOffset(-40)), send("b", dayOffset(-100)), send("c", dayOffset(-400)), send("d", dayOffset(3))]);
    await s.stub.removeDeliveries("ret_count", [{ externalId: "c", revision: 2 }], SYSTEM, "api");
    const counts = await Promise.all([30, 90, 365, 730].map((days) => s.stub.countExpired("ret_count", days)));
    expect(counts).toEqual([3, 2, 1, 0]);
    await s.stub.saveRetention("ret_count", 90, { kind: "person", id: "u1" });
    await s.clean();
    expect((await s.audit("details_deleted")).length).toBe(counts[1]);
    expect(await s.stub.countExpired("ret_count", 90)).toBe(0);
  });
});

describe("the one alarm", () => {
  it("sets none for an empty store, and none after the alarm runs", async () => {
    const s = await store("alarm_empty");
    expect(await s.alarm()).toBeNull();
    await s.wake();
    expect(await s.alarm()).toBeNull();
  });

  it("schedules the next 03:00 UTC clean-up for the first accepted delivery, when nothing waits for a lookup", async () => {
    const s = await store("alarm_first");
    await s.put([send("p", dayOffset(1), { point: { lat: 1, lng: 2 } })]);
    const at = (await s.alarm())!;
    expect(new Date(at).toISOString()).toMatch(/T03:00:00\.000Z$/);
    expect(at).toBeGreaterThan(Date.now());
    expect(at).toBeLessThanOrEqual(Date.now() + DAY);
  });

  it("does not wake hourly without AWS keys when nothing is pending, and sets none once nothing holds details", async () => {
    const s = await store("alarm_nokeys");
    await s.put([send("p", dayOffset(-200), { point: { lat: 1, lng: 2 } })]);
    await runInDurableObject(s.stub, (_o, state) => state.storage.kv.put("next_cleanup_at", 0));
    await s.wake();
    expect(await s.alarm()).toBeNull();
    expect((await s.row("p")).data).toBeNull();
  });

  it("keeps the hourly retry while something waits and there are no keys", async () => {
    const s = await store("alarm_wait");
    await s.put([send("w", dayOffset(1))]);
    await s.wake();
    const at = (await s.alarm())!;
    expect(at).toBeGreaterThan(Date.now() + 50 * 60_000);
    expect(at).toBeLessThanOrEqual(Date.now() + 61 * 60_000);
  });

  it("reschedules the clean-up when the days are saved", async () => {
    const s = await store("alarm_save");
    await s.put([send("p", dayOffset(1), { point: { lat: 1, lng: 2 } })]);
    await runInDurableObject(s.stub, async (_o, state) => {
      state.storage.kv.delete("next_cleanup_at");
      await state.storage.deleteAlarm();
    });
    await s.stub.saveRetention("alarm_save", 60, { kind: "person", id: "u1" });
    expect(new Date((await s.alarm())!).toISOString()).toMatch(/T03:00:00\.000Z$/);
  });
});

describe("the alarm after a deploy and when lookups fail", () => {
  const forget = (stub: ReturnType<typeof orgFor>) =>
    runInDurableObject(stub, async (_o, state) => {
      state.storage.kv.delete("next_cleanup_at");
      await state.storage.deleteAlarm();
    });
  // A second object over the same storage, built as after a deploy; its constructor does the start-up work.
  const restart = (stub: ReturnType<typeof orgFor>) =>
    runInDurableObject(stub, async (_o, state) => {
      new OrgDO(state, env);
      await state.blockConcurrencyWhile(async () => {});
    });

  it("schedules a clean-up when a store already holds details but has none planned", async () => {
    const s = await store("alarm_boot");
    await s.put([send("old", dayOffset(-200), { point: { lat: 1, lng: 2 } })]);
    await forget(s.stub);
    await restart(s.stub);
    expect(new Date((await s.alarm())!).toISOString()).toMatch(/T03:00:00\.000Z$/);
    await runInDurableObject(s.stub, (_o, state) => state.storage.kv.put("next_cleanup_at", 0));
    await s.wake();
    expect((await s.row("old")).data).toBeNull();
  });

  it("sets no alarm on a restart while no delivery holds details", async () => {
    const s = await store("alarm_boot_empty");
    await s.put([send("old", dayOffset(-200), { point: { lat: 1, lng: 2 } })]);
    await s.clean();
    await forget(s.stub);
    await restart(s.stub);
    expect(await s.alarm()).toBeNull();
  });

  it("restores a lost alarm when details are held and a clean-up is planned but no alarm exists", async () => {
    const s = await store("alarm_lost");
    await s.put([send("old", dayOffset(-200), { point: { lat: 1, lng: 2 } })]);
    const planned = Date.now() + 2 * DAY;
    await runInDurableObject(s.stub, async (_o, state) => {
      state.storage.kv.put("next_cleanup_at", planned);
      await state.storage.deleteAlarm();
    });
    await restart(s.stub);
    expect(await s.alarm()).toBe(planned);
  });

  it("keeps an earlier alarm on a restart", async () => {
    const s = await store("alarm_kept");
    await s.put([send("old", dayOffset(-200), { point: { lat: 1, lng: 2 } })]);
    const soon = Date.now() + 60_000;
    await runInDurableObject(s.stub, async (_o, state) => {
      state.storage.kv.put("next_cleanup_at", Date.now() + 2 * DAY);
      await state.storage.setAlarm(soon);
    });
    await restart(s.stub);
    expect(await s.alarm()).toBe(soon);
  });

  it("sets no alarm for an empty store with a stale plan", async () => {
    const s = await store("alarm_stale_empty");
    await s.put([send("old", dayOffset(-200), { point: { lat: 1, lng: 2 } })]);
    await s.clean();
    await runInDurableObject(s.stub, async (_o, state) => {
      state.storage.kv.put("next_cleanup_at", Date.now() - DAY);
      await state.storage.deleteAlarm();
    });
    await restart(s.stub);
    expect(await s.alarm()).toBeNull();
  });

  it("clears old details and keeps an alarm even when the lookups throw", async () => {
    const s = await store("alarm_lookups_throw");
    await s.put([send("old", dayOffset(-200), { point: { lat: 1, lng: 2 } })]);
    await runInDurableObject(s.stub, async (o, state) => {
      state.storage.kv.put("next_cleanup_at", 0);
      await state.storage.deleteAlarm();
      (o as unknown as { env: unknown }).env = new Proxy({}, { get: () => { throw new Error("secret lookup detail"); } });
      await o.alarm();
    });
    expect((await s.row("old")).data).toBeNull();
    const at = (await s.alarm())!;
    expect(at).toBeGreaterThan(Date.now() + 50 * 60_000);
    expect(at).toBeLessThanOrEqual(Date.now() + 61 * 60_000);
  });
});

describe("retention in the console", () => {
  it("reads, counts and saves for an owner, and refuses a dispatcher and a bad value", async () => {
    const { organizationId, owner } = await org("ret-ops");
    expect(await ops.retentionPage(env, owner.headers)).toBe(90);
    expect(await ops.saveRetentionDays(env, owner.headers, { days: 120 })).toBeUndefined();
    expect(await ops.retentionPage(env, owner.headers)).toBe(120);
    expect(await ops.countExpiredPage(env, owner.headers, { days: 30 })).toBe(0);
    await expect(ops.saveRetentionDays(env, owner.headers, { days: 5 })).rejects.toThrow(ValidationError);
    expect(await orgFor(env, organizationId).retention(organizationId)).toBe(120);

    const dispatcher = await join(organizationId, "plan@ret-ops.example", "dispatcher");
    await expect(ops.retentionPage(env, dispatcher.headers)).rejects.toThrow(ForbiddenError);
    await expect(ops.saveRetentionDays(env, dispatcher.headers, { days: 60 })).rejects.toThrow(ForbiddenError);
    await expect(ops.countExpiredPage(env, dispatcher.headers, { days: 60 })).rejects.toThrow(ForbiddenError);
  });

  it("counts only for days the store would accept, in plain words", async () => {
    const { owner } = await org("ret-count-bound");
    for (const days of [1e15, -5, 29, 731, 90.5, Number.NaN]) {
      await expect(ops.countExpiredPage(env, owner.headers, { days }), String(days)).rejects.toThrow(new ValidationError(RETENTION_PROBLEM));
    }
    expect(await ops.countExpiredPage(env, owner.headers, { days: 730 })).toBe(0);
  });
});
