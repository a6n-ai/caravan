import { deliverySchema, type DeliveryInput } from "@caravan/sdk";
import { NotFoundError, ValidationError } from "@foundry/commons/errors";
import { env, runInDurableObject } from "cloudflare:test";
import { beforeAll, describe, expect, it } from "vitest";
import * as ops from "../src/console/ops";
import { orgFor } from "../src/do/client";
import { addByHand, fixAddress, listStaffDeliveries, readDeliveryForm } from "../src/services/staff-deliveries";
import { DEFAULT_FIELD_SETTINGS, type OwnField } from "../src/shared/delivery-fields";
import { join, org } from "./console-helpers";
import { applyMigrations } from "./migrate";

beforeAll(applyMigrations);

const DATE = "2026-12-09";
const KEY = { kind: "key", id: "key_1" } as const;
const sent = (over: Partial<DeliveryInput> = {}) =>
  deliverySchema.parse({ externalId: "d1", date: DATE, revision: 1, name: "Zelda Quill", address: { line: "77 Hidden Lane", city: "Toronto" }, serviceMinutes: 3, ...over });
const hand = { date: DATE, name: "Hand Person", address: { line: "5 Walk St", city: "Toronto" } };

async function store(slug: string) {
  const { organizationId, owner } = await org(slug);
  const stub = orgFor(env, organizationId);
  return {
    organizationId,
    owner,
    stub,
    put: (...items: ReturnType<typeof sent>[]) => stub.putDeliveries(organizationId, items, KEY, "api"),
    sql: <T extends Record<string, string | number | null>>(query: string, ...bindings: (string | number)[]) =>
      runInDurableObject(stub, (_o, state) => state.storage.sql.exec<T>(query, ...bindings).toArray()),
  };
}

describe("staff deliveries", () => {
  it("lists one date's live deliveries with their pin and where they came from", async () => {
    const s = await store("sd-list");
    await s.put(sent(), sent({ externalId: "gone", address: { line: "1 Gone St" } }), sent({ externalId: "later", date: "2026-12-10", address: { line: "2 Later St" } }));
    await s.stub.removeDeliveries(s.organizationId, [{ externalId: "gone", revision: 2 }], KEY, "api");
    const { externalId } = await addByHand(env, s.owner.p, hand);

    const unnamed = await addByHand(env, s.owner.p, { date: DATE, address: { line: "8 Bare Rd" } });

    const rows = await listStaffDeliveries(env, s.owner.p, DATE);
    expect(rows).toHaveLength(3);
    expect(rows.find((r) => r.externalId === unnamed.externalId)).toMatchObject({ name: "8 Bare Rd", from: "hand" });
    expect(rows).toEqual(
      expect.arrayContaining([
        { externalId: "d1", name: "Zelda Quill", address: "77 Hidden Lane, Toronto", pin: "pending", pinSource: null, from: "app" },
        { externalId, name: "Hand Person", address: "5 Walk St, Toronto", pin: "pending", pinSource: null, from: "hand" },
      ]),
    );
    await expect(listStaffDeliveries(env, s.owner.p, "tomorrow")).rejects.toThrow(ValidationError);
  });

  it("places a staff pin for every delivery at that building", async () => {
    const s = await store("sd-pin");
    await s.put(sent(), sent({ externalId: "d2" }));
    await fixAddress(env, s.owner.p, { externalId: "d1", lat: 43.65, lng: -79.38 });

    const rows = await listStaffDeliveries(env, s.owner.p, DATE);
    expect(rows.map((r) => ({ pin: r.pin, pinSource: r.pinSource }))).toEqual([
      { pin: "found", pinSource: "staff" },
      { pin: "found", pinSource: "staff" },
    ]);
    const audit = await s.sql("SELECT actor_kind, actor_id, external_id FROM audit_log WHERE action = 'pin_fixed'");
    expect(audit).toEqual([{ actor_kind: "person", actor_id: s.owner.p.userId, external_id: "d1" }]);
  });

  it("looks a not-found address up again and wakes the store", async () => {
    const s = await store("sd-retry");
    await s.put(sent());
    await s.sql("UPDATE address_point SET status = 'not_found', attempts = 10");
    // Read in the same turn: once the alarm fires it runs the lookup and sets itself later.
    const alarm = await runInDurableObject(s.stub, async (o, state) => {
      // The put already set an alarm at now; a later one makes sure only fixPin can bring it forward.
      await state.storage.setAlarm(Date.now() + 3_600_000);
      expect(await o.fixPin(s.organizationId, "d1", "retry", { kind: "person", id: "u" })).toBe("fixed");
      return state.storage.getAlarm();
    });

    const [point] = await s.sql<{ status: string; attempts: number; lat: number | null; source: string | null }>("SELECT status, attempts, lat, source FROM address_point");
    expect(point).toEqual({ status: "pending", attempts: 0, lat: null, source: null });
    expect(alarm).toBeLessThanOrEqual(Date.now() + 1000);

    await expect(fixAddress(env, s.owner.p, { externalId: "d1", retry: true })).rejects.toThrow(ValidationError);
    await s.sql("UPDATE address_point SET status = 'not_found'");
    await fixAddress(env, s.owner.p, { externalId: "d1", retry: true });
    expect((await s.sql("SELECT status FROM address_point"))[0]).toEqual({ status: "pending" });
  });

  it("keeps an earlier alarm when it looks an address up again", async () => {
    const s = await store("sd-alarm");
    await s.put(sent());
    await s.sql("UPDATE address_point SET status = 'not_found'");
    const { before, after } = await runInDurableObject(s.stub, async (o, state) => {
      // An alarm already due is earlier than "now": the look-up rides on it instead of moving it.
      await state.storage.setAlarm(Date.now() - 5_000);
      const before = await state.storage.getAlarm();
      expect(await o.fixPin(s.organizationId, "d1", "retry", { kind: "person", id: "u" })).toBe("fixed");
      return { before, after: await state.storage.getAlarm() };
    });
    expect(after).toBe(before);
  });

  it("answers no delivery for one that was removed or whose details were cleared", async () => {
    const s = await store("sd-gone");
    await s.put(sent({ externalId: "gone" }), sent({ externalId: "cleared", address: { line: "3 Cleared St" } }));
    await s.stub.removeDeliveries(s.organizationId, [{ externalId: "gone", revision: 2 }], KEY, "api");
    await s.sql("UPDATE delivery SET data = NULL WHERE external_id = 'cleared'");
    const by = { kind: "person", id: "u" } as const;
    for (const externalId of ["gone", "cleared"]) {
      expect(await s.stub.fixPin(s.organizationId, externalId, { lat: 43.6, lng: -79.4 }, by), externalId).toBe("no delivery");
      expect(await s.stub.fixPin(s.organizationId, externalId, "retry", by), externalId).toBe("no delivery");
      await expect(fixAddress(env, s.owner.p, { externalId, lat: 43.6, lng: -79.4 })).rejects.toThrow(new NotFoundError("That delivery is not here"));
    }
    expect(await s.sql("SELECT key FROM address_point WHERE status = 'found'")).toEqual([]);
  });

  it("refuses a pin for a delivery that is not here", async () => {
    const s = await store("sd-missing");
    const other = await store("sd-other");
    await other.put(sent({ externalId: "theirs" }));
    await expect(fixAddress(env, s.owner.p, { externalId: "nope", lat: 1, lng: 1 })).rejects.toThrow(new NotFoundError("That delivery is not here"));
    await expect(fixAddress(env, s.owner.p, { externalId: "theirs", lat: 1, lng: 1 })).rejects.toThrow(NotFoundError);
    await expect(fixAddress(env, s.owner.p, { externalId: "nope", retry: true })).rejects.toThrow(NotFoundError);
    await s.put(sent());
    await expect(fixAddress(env, s.owner.p, { externalId: "d1", lat: 91, lng: 0 })).rejects.toThrow(new ValidationError("That pin is not on the map"));
    expect(await s.sql("SELECT key FROM address_point WHERE status = 'found'")).toEqual([]);
  });

  it("adds a delivery by hand that an app cannot overwrite", async () => {
    const s = await store("sd-hand");
    const { externalId } = await addByHand(env, s.owner.p, hand);
    expect(externalId).toMatch(/^hand_/);
    expect(await s.sql("SELECT source, revision FROM delivery WHERE external_id = ?", externalId)).toEqual([{ source: "hand", revision: 1 }]);
    expect(await s.sql("SELECT actor_kind, actor_id FROM audit_log WHERE action = 'received' AND external_id = ?", externalId)).toEqual([
      { actor_kind: "person", actor_id: s.owner.p.userId },
    ]);
    const [result] = await s.put(sent({ externalId, revision: 5 }));
    expect(result).toEqual({ externalId, result: "invalid", error: "This delivery came from somewhere else" });
  });

  it("refuses a hand delivery that misses a required field, without echoing what was typed", async () => {
    const s = await store("sd-required");
    await ops.saveFields(env, s.owner.headers, { ...DEFAULT_FIELD_SETTINGS, builtIn: { ...DEFAULT_FIELD_SETTINGS.builtIn, phone: "required" } });
    const error = await addByHand(env, s.owner.p, { ...hand, name: "Zed Q" }).catch((e: Error) => e);
    expect(error).toBeInstanceOf(ValidationError);
    expect((error as Error).message).toContain("phone");
    expect((error as Error).message).not.toContain("Zed Q");

    const wrong = await addByHand(env, s.owner.p, { ...hand, email: "Zed Q" }).catch((e: Error) => e);
    expect(wrong).toBeInstanceOf(ValidationError);
    expect((wrong as Error).message).not.toContain("Zed Q");
    await expect(addByHand(env, s.owner.p, "nonsense")).rejects.toThrow(ValidationError);
  });

  it("lets a dispatcher list, fix and add", async () => {
    const s = await store("sd-disp");
    const dispatcher = await join(s.organizationId, "plan@sd-disp.example", "dispatcher");
    const retired: OwnField = { key: "gate", label: "Gate", type: "choice", required: false, driverSees: true, retired: false, choices: [{ value: "A", retired: false }, { value: "B", retired: true }] };
    const old: OwnField = { ...retired, key: "old", label: "Old", type: "text", choices: [], retired: true };
    await ops.saveFields(env, s.owner.headers, { ...DEFAULT_FIELD_SETTINGS, own: [retired, old] });

    const form = await ops.deliveryFormPage(env, dispatcher.headers);
    expect(form.own.map((f) => f.key)).toEqual(["gate"]);
    expect(form.own[0].choices).toEqual([{ value: "A", retired: false }]);
    expect(form.defaultServiceMinutes).toBe(5);
    expect(await readDeliveryForm(env, dispatcher.p)).toEqual(form);

    const { externalId } = await ops.addDeliveryOp(env, dispatcher.headers, hand);
    expect(await ops.deliveriesPage(env, dispatcher.headers, { date: DATE })).toEqual([expect.objectContaining({ externalId, from: "hand" })]);
    await ops.fixAddressOp(env, dispatcher.headers, { externalId, lat: 43.6, lng: -79.4 });
    expect((await ops.deliveriesPage(env, dispatcher.headers, { date: DATE }))[0]).toMatchObject({ pin: "found", pinSource: "staff" });
  });
});
