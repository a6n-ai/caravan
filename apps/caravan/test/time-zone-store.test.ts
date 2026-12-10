import { env, runInDurableObject } from "cloudflare:test";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { runCleanup } from "../src/do/cleanup";
import { orgFor } from "../src/do/client";
import { nextLocalHour } from "../src/shared/time-zone";
import { checked } from "./checked";
import { applyMigrations } from "./migrate";

beforeAll(applyMigrations);
afterEach(() => vi.useRealTimers());

const SYSTEM = { kind: "system", id: "test" } as const;
const PERSON = { kind: "person", id: "u1" } as const;
const PROBLEM = { problem: "Choose a time zone from the list." };
const send = (externalId: string, date: string) =>
  checked({ externalId, date, revision: 1, name: "A", address: { line: `${externalId} Main St` }, serviceMinutes: 3, orderRef: `ref-${externalId}` });

type Row = { external_id: string; data: string | null };

async function store(name: string) {
  const stub = orgFor(env, name);
  const query = <T extends Record<string, SqlStorageValue>>(sql: string) => runInDurableObject(stub, (_o, state) => state.storage.sql.exec<T>(sql).toArray());
  return {
    stub,
    put: (items: ReturnType<typeof send>[]) => stub.putDeliveries(name, items, SYSTEM, "api"),
    clean: (now: number) => runInDurableObject(stub, (_o, state) => runCleanup(state.storage, now)),
    save: (zone: unknown) => stub.saveTimeZone(name, zone as string | null, PERSON),
    cleared: async () => (await query<Row>("SELECT external_id, data FROM delivery ORDER BY external_id")).filter((r) => r.data === null).map((r) => r.external_id),
    audit: () => query<{ actor_kind: string; actor_id: string; external_id: string | null; revision: number | null }>("SELECT * FROM audit_log WHERE action = 'time_zone_changed' ORDER BY id"),
    alarm: () => runInDurableObject(stub, (_o, state) => state.storage.getAlarm()),
    kv: <T>(key: string) => runInDurableObject(stub, (_o, state) => state.storage.kv.get<T>(key)),
    plan: (at: number) =>
      runInDurableObject(stub, async (_o, state) => {
        state.storage.kv.put("next_cleanup_at", at);
        await state.storage.setAlarm(at);
      }),
  };
}

describe("the organization time zone", () => {
  it("saves a zone, goes back to none, and writes one audit line each time", async () => {
    const s = await store("tz_save");
    expect(await s.stub.timeZone("tz_save")).toBeNull();
    expect(await s.save("America/Toronto")).toEqual({ ok: true });
    expect(await s.stub.timeZone("tz_save")).toBe("America/Toronto");
    const lines = await s.audit();
    expect(lines).toHaveLength(1);
    expect(lines[0]).toMatchObject({ actor_kind: "person", actor_id: "u1", external_id: null, revision: null });
    expect(JSON.stringify(lines)).not.toContain("Toronto");
    expect(await s.save(null)).toEqual({ ok: true });
    expect(await s.stub.timeZone("tz_save")).toBeNull();
    expect(await s.audit()).toHaveLength(2);
  });

  it("refuses anything but a listed-looking zone name, and writes nothing", async () => {
    const s = await store("tz_bad");
    // The long one is written the IANA way, so only its length can refuse it.
    for (const bad of ["", "EST", "utc", "Mars/Base", `Area/X${"x".repeat(494)}`, 5]) {
      expect(await s.save(bad), String(bad)).toEqual(PROBLEM);
    }
    expect(await s.stub.timeZone("tz_bad")).toBeNull();
    expect(await s.audit()).toHaveLength(0);
  });

  it("a refused zone save keeps the zone that was stored", async () => {
    const s = await store("tz_keep");
    await s.save("Asia/Tokyo");
    expect(await s.save("Mars/Base")).toEqual(PROBLEM);
    expect(await s.stub.timeZone("tz_keep")).toBe("Asia/Tokyo");
    expect(await s.audit()).toHaveLength(1);
  });
});

describe("clean-up by the zone", () => {
  it("counts the kept days from the local date, and keeps the extra day only with no zone", async () => {
    const now = Date.parse("2026-12-09T15:00:00Z");
    // Frozen so an alarm cannot clean by the real date, which has passed this one.
    vi.useFakeTimers({ toFake: ["Date"], now });
    const dates = ["d0910", "d0909"] as const;
    const deliveries = () => [send(dates[0], "2026-09-10"), send(dates[1], "2026-09-09")];

    const none = await store("tz_cut_none");
    await none.put(deliveries());
    await none.clean(now);
    expect(await none.cleared()).toEqual([]);

    const toronto = await store("tz_cut_zone");
    await toronto.put(deliveries());
    await toronto.save("America/Toronto");
    await toronto.clean(now);
    expect(await toronto.cleared()).toEqual(["d0909"]);
  });

  it("uses the local date late in the evening, when UTC is already tomorrow", async () => {
    vi.useFakeTimers({ toFake: ["Date"], now: new Date("2026-12-10T03:30:00Z") });
    const s = await store("tz_cut_late");
    await s.put([send("a", "2026-09-08"), send("b", "2026-09-09"), send("c", "2026-09-10"), send("d", "2026-09-11")]);
    await s.save("America/Toronto");
    await s.clean(Date.parse("2026-12-10T03:30:00Z"));
    expect(await s.cleared()).toEqual(["a", "b"]);
  });

  it("counts what it will clear", async () => {
    vi.useFakeTimers({ toFake: ["Date"], now: new Date("2026-12-09T15:00:00Z") });
    const s = await store("tz_count");
    await s.put([send("a", "2026-09-09"), send("b", "2026-09-10"), send("c", "2026-09-08")]);
    await s.save("America/Toronto");
    expect(await s.stub.countExpired("tz_count", 90)).toBe(2);
    await s.clean(Date.now());
    expect(await s.cleared()).toEqual(["a", "c"]);
  });

  it("plans the next run by the zone", async () => {
    const now = Date.parse("2026-12-09T12:00:00Z");
    vi.useFakeTimers({ toFake: ["Date"], now });
    const s = await store("tz_next");
    await s.put([send("a", "2026-12-09")]);
    await s.save("Asia/Dubai");
    await s.clean(now);
    expect(await s.kv("next_cleanup_at")).toBe(nextLocalHour("Asia/Dubai", now, 3));
  });
});

describe("a zone change", () => {
  // A future day: the new-address lookup alarm is set at the faked "now", and must not fall behind the real clock and fire.
  const now = Date.parse("2036-12-09T12:00:00Z");
  const utc3 = nextLocalHour(null, now, 3);

  it("moves an alarm that is now too late", async () => {
    vi.useFakeTimers({ toFake: ["Date"], now });
    const s = await store("tz_move");
    await s.put([send("a", "2036-12-09")]);
    await s.plan(utc3);
    await s.save("Asia/Dubai");
    const dubai3 = nextLocalHour("Asia/Dubai", now, 3);
    expect(dubai3).toBeLessThan(utc3);
    expect(await s.alarm()).toBe(dubai3);
    expect(await s.kv("next_cleanup_at")).toBe(dubai3);
  });

  it("plans by a later zone without moving an earlier alarm", async () => {
    vi.useFakeTimers({ toFake: ["Date"], now });
    const s = await store("tz_later");
    await s.put([send("a", "2036-12-09")]);
    await s.plan(utc3);
    await s.save("America/Toronto");
    expect(await s.kv("next_cleanup_at")).toBe(nextLocalHour("America/Toronto", now, 3));
  });

  it("sets no alarm while no delivery holds details", async () => {
    vi.useFakeTimers({ toFake: ["Date"], now });
    const s = await store("tz_empty");
    await s.save("Asia/Dubai");
    expect(await s.alarm()).toBeNull();
    expect(await s.kv("next_cleanup_at")).toBeUndefined();
  });
});
