import { deliverySchema, type DeliveryInput } from "@caravan/sdk";
import { ForbiddenError, NotFoundError, ValidationError } from "@foundry/commons/errors";
import { env, runInDurableObject } from "cloudflare:test";
import { beforeAll, describe, expect, it } from "vitest";
import * as ops from "../src/console/ops";
import { orgFor } from "../src/do/client";
import type { Planner } from "../src/core/planner";
import { readDashboard } from "../src/services/dashboard";
import { saveDriver } from "../src/services/drivers";
import { saveStartPoint } from "../src/services/org-settings";
import { planDay, publish } from "../src/services/planning";
import { addByHand, editByHand, fixAddress, listStaffDeliveries, readDeliveryForm, readEditable, removeByHand } from "../src/services/staff-deliveries";
import { activityText } from "../src/shared/activity";
import { DEFAULT_FIELD_SETTINGS, EXTERNAL_ID_MAX, type OwnField } from "../src/shared/delivery-fields";
import { todayIn } from "../src/shared/time-zone";
import { join, org } from "./console-helpers";
import { applyMigrations } from "./migrate";

beforeAll(applyMigrations);

const DATE = "2026-12-09";
const KEY = { kind: "key", id: "key_1" } as const;
const sent = (over: Partial<DeliveryInput> = {}) =>
  deliverySchema.parse({ externalId: "d1", date: DATE, revision: 1, name: "Zelda Quill", address: { line: "77 Hidden Lane", city: "Toronto" }, serviceMinutes: 3, ...over });
// Far from today, so nothing here depends on the real clock.
const FAR = "2027-04-14";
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
        { externalId: "d1", name: "Zelda Quill", address: "77 Hidden Lane, Toronto", pin: "pending", pinSource: null, from: "app", point: null, driver: null },
        { externalId, name: "Hand Person", address: "5 Walk St, Toronto", pin: "pending", pinSource: null, from: "hand", point: null, driver: null },
      ]),
    );
    await expect(listStaffDeliveries(env, s.owner.p, "tomorrow")).rejects.toThrow(ValidationError);
  });

  it("names the driver of a published plan, the same to a dispatcher as to an owner, and no one before that", async () => {
    const s = await store("sd-driver");
    const driver = await join(s.organizationId, "rider@sd-driver.example", "driver");
    const nameless = await join(s.organizationId, "plain@sd-driver.example", "driver");
    await saveDriver(env, s.owner.p, driver.p.userId, { code: "D7", shiftStart: "09:00", shiftEnd: "17:00", maxStops: 10, active: true });
    await saveDriver(env, s.owner.p, nameless.p.userId, { code: null, shiftStart: "09:00", shiftEnd: "17:00", maxStops: 10, active: true });
    await saveStartPoint(env, s.owner.p, { name: "Depot", address: { line: "1 Depot Rd" }, point: { lat: 43.5, lng: -79.5 } });
    await s.put(sent({ point: { lat: 43.6, lng: -79.4 } }), sent({ externalId: "d2", address: { line: "9 Other Ave" }, point: { lat: 43.7, lng: -79.4 } }), sent({ externalId: "d3", address: { line: "3 Third Ave" } }));
    // The first driver takes the first stop, the other the second; the third has no pin and is left off.
    const planner: Planner = {
      async plan(input) {
        const placed = input.stops.map((st, i) => ({ externalId: st.externalId, arrival: 600 + i, legMinutes: 1 }));
        return {
          routes: input.vehicles.map((v, i) => ({ driverId: v.driverId, stops: placed.filter((_, j) => j === i), driveMinutes: 1, distanceMetres: 1 })),
          unassigned: [],
          engine: "fake",
        };
      },
      legs: async (_start, stops) => stops.map(() => 1),
    };
    await planDay(env, s.owner.p, { date: DATE, driverIds: [driver.p.userId, nameless.p.userId], even: false }, planner);
    const dispatcher = await join(s.organizationId, "plan@sd-driver.example", "dispatcher");

    const draft = await listStaffDeliveries(env, s.owner.p, DATE);
    expect(draft.map((r) => r.driver)).toEqual([null, null, null]);
    await publish(env, s.owner.p, { date: DATE, anyway: true });
    const rows = await listStaffDeliveries(env, s.owner.p, DATE);
    expect(Object.fromEntries(rows.map((r) => [r.externalId, r.driver]))).toEqual({ d1: "D7", d2: nameless.email, d3: null });
    expect(await listStaffDeliveries(env, dispatcher.p, DATE)).toEqual(rows);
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

  it("gives each row its point, or null while it has none, the same to a dispatcher as to an owner", async () => {
    const s = await store("sd-point");
    await s.put(sent(), sent({ externalId: "d2", address: { line: "9 Other Ave", city: "Toronto" } }), sent({ externalId: "d3", address: { line: "4 Sent St", city: "Toronto" }, point: { lat: 43.7, lng: -79.4 } }));
    await fixAddress(env, s.owner.p, { externalId: "d1", lat: 43.65, lng: -79.38 });

    const rows = await listStaffDeliveries(env, s.owner.p, DATE);
    const points = Object.fromEntries(rows.map((r) => [r.externalId, r.point]));
    expect(points).toEqual({ d1: { lat: 43.65, lng: -79.38 }, d2: null, d3: { lat: 43.7, lng: -79.4 } });
    const dispatcher = await join(s.organizationId, "point@sd-disp.example", "dispatcher");
    expect(await listStaffDeliveries(env, dispatcher.p, DATE)).toEqual(rows);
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
    expect((error as Error).message).toMatch(/phone/i);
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

describe("editing and removing by hand", () => {
  const CHANGED = "Only deliveries added by hand or from a file can be changed here. An app owns this one.";
  const REMOVED = "Only deliveries added by hand or from a file can be removed here. An app owns this one.";
  const refusal = (run: () => Promise<unknown>) => run().then(() => null, (e: Error) => e);
  const settingsWith = (builtIn: Partial<typeof DEFAULT_FIELD_SETTINGS.builtIn>) => ({ ...DEFAULT_FIELD_SETTINGS, builtIn: { ...DEFAULT_FIELD_SETTINGS.builtIn, ...builtIn } });

  it("edit changes a hand delivery and the list shows it", async () => {
    const s = await store("sd-edit");
    const { externalId } = await addByHand(env, s.owner.p, hand);
    await editByHand(env, s.owner.p, { ...hand, externalId, notes: "ring twice", brand: "Acme" });
    expect(await readEditable(env, s.owner.p, externalId)).toMatchObject({ externalId, name: "Hand Person", notes: "ring twice", brand: "Acme" });
    expect(await listStaffDeliveries(env, s.owner.p, DATE)).toEqual([expect.objectContaining({ externalId, name: "Hand Person", from: "hand" })]);
  });

  it("the browser's own id and revision are never used", async () => {
    const s = await store("sd-own-id");
    const added = await addByHand(env, s.owner.p, { ...hand, externalId: "mine", revision: 7 });
    expect(added.externalId).toMatch(/^hand_/);
    expect(await s.sql("SELECT revision FROM delivery WHERE external_id = ?", added.externalId)).toEqual([{ revision: 1 }]);
    await editByHand(env, s.owner.p, { ...hand, externalId: added.externalId, revision: 99, notes: "again" });
    expect(await s.sql("SELECT revision FROM delivery WHERE external_id = ?", added.externalId)).toEqual([{ revision: 2 }]);
  });

  it("edit of an app delivery is refused in plain words", async () => {
    const s = await store("sd-foreign");
    await s.put(sent());
    const edit = await refusal(() => editByHand(env, s.owner.p, { ...hand, externalId: "d1" }));
    expect(edit).toBeInstanceOf(ValidationError);
    expect(edit?.message).toBe(CHANGED);
    const removal = await refusal(() => removeByHand(env, s.owner.p, { externalId: "d1" }));
    expect(removal).toBeInstanceOf(ValidationError);
    expect(removal?.message).toBe(REMOVED);
    expect(await s.sql("SELECT revision, removed FROM delivery")).toEqual([{ revision: 1, removed: 0 }]);
  });

  it("edit or remove of one that is not here is a NotFoundError", async () => {
    const s = await store("sd-missing-hand");
    const { externalId } = await addByHand(env, s.owner.p, hand);
    await removeByHand(env, s.owner.p, { externalId });
    for (const id of ["hand_unknown", externalId]) {
      await expect(editByHand(env, s.owner.p, { ...hand, externalId: id }), id).rejects.toThrow(NotFoundError);
      await expect(removeByHand(env, s.owner.p, { externalId: id }), id).rejects.toThrow(NotFoundError);
    }
    await expect(editByHand(env, s.owner.p, hand)).rejects.toThrow(new ValidationError("That delivery could not be read. Reload the page and try again."));
  });

  it("editDeliveryFn caps the id at 64 like the SDK and editByHand uses the same cap", async () => {
    expect(EXTERNAL_ID_MAX).toBe(64);
    const s = await store("sd-id-cap");
    const unreadable = new ValidationError("That delivery could not be read. Reload the page and try again.");
    await expect(editByHand(env, s.owner.p, { ...hand, externalId: "h".repeat(EXTERNAL_ID_MAX + 1) })).rejects.toThrow(unreadable);
    await expect(editByHand(env, s.owner.p, { ...hand, externalId: "h".repeat(EXTERNAL_ID_MAX) })).rejects.toThrow(NotFoundError);
    const sdk = deliverySchema.shape.externalId;
    expect(sdk.safeParse("h".repeat(EXTERNAL_ID_MAX)).success).toBe(true);
    expect(sdk.safeParse("h".repeat(EXTERNAL_ID_MAX + 1)).success).toBe(false);
  });

  it("brand, window and load are stored", async () => {
    const s = await store("sd-extras");
    const { externalId } = await addByHand(env, s.owner.p, hand);
    await editByHand(env, s.owner.p, { ...hand, externalId, brand: "Acme", window: { from: "09:00", to: "11:30" }, load: 12.5 });
    expect(await readEditable(env, s.owner.p, externalId)).toMatchObject({ brand: "Acme", window: { from: "09:00", to: "11:30" }, load: 12.5 });
  });

  it("a bad window, load or brand names the field and never the value", async () => {
    const s = await store("sd-bad-extras");
    const { externalId } = await addByHand(env, s.owner.p, hand);
    const bad: [string, Record<string, unknown>, RegExp][] = [
      ["window", { window: { from: "11:00", to: "09:00" } }, /^(?!.*\b9\b)(?!.*09:00)(?!.*11:00)/],
      ["window", { window: { from: "9", to: "09:30" } }, /^(?!.*\b9\b)(?!.*09:30)/],
      ["load", { load: -1 }, /^(?!.*-1)(?!.*too short)/],
      ["brand", { brand: "x".repeat(41) }, /^(?!.*xxxx)/],
    ];
    for (const [name, over, clean] of bad) {
      const error = await refusal(() => editByHand(env, s.owner.p, { ...hand, externalId, ...over }));
      expect(error, name).toBeInstanceOf(ValidationError);
      expect(error?.message, name).toMatch(new RegExp(name, "i"));
      expect(error?.message, name).toMatch(clean);
    }
  });

  it("a field turned off since the form opened is named by label, not lost silently", async () => {
    const s = await store("sd-off");
    await ops.saveFields(env, s.owner.headers, settingsWith({ phone: "off" }));
    const added = await addByHand(env, s.owner.p, { ...hand, phone: "416-555-0100" });
    expect(added.ignored).toEqual(["Phone"]);
    expect((await readEditable(env, s.owner.p, added.externalId)).phone).toBeNull();
  });

  it("a field that became required since the form opened is refused", async () => {
    const s = await store("sd-now-required");
    const { externalId } = await addByHand(env, s.owner.p, hand);
    await ops.saveFields(env, s.owner.headers, settingsWith({ brand: "required" }));
    // An edit that changes nothing is answered before the fields are checked, so this one changes the notes.
    const error = await refusal(() => editByHand(env, s.owner.p, { ...hand, externalId, notes: "ring twice" }));
    expect(error).toBeInstanceOf(ValidationError);
    expect(error?.message.startsWith("Brand")).toBe(true);
  });

  it("edit returns ignored labels", async () => {
    const s = await store("sd-edit-ignored");
    const { externalId } = await addByHand(env, s.owner.p, hand);
    await ops.saveFields(env, s.owner.headers, settingsWith({ phone: "off" }));
    expect(await editByHand(env, s.owner.p, { ...hand, externalId, phone: "416-555-0100" })).toEqual({ ignored: ["Phone"] });
  });

  it("readEditable gives no name for one the store made up, and saving the prefill changes nothing", async () => {
    const s = await store("sd-fallback-name");
    const bare = await addByHand(env, s.owner.p, { date: FAR, address: { line: "8 Bare Rd", city: "Toronto" } });
    const named = await addByHand(env, s.owner.p, { ...hand, date: FAR });
    const ref = await addByHand(env, s.owner.p, { date: FAR, orderRef: "A-77", address: { line: "1 Ref St" } });
    await s.stub.putDeliveries(s.organizationId, [sent({ externalId: "hand_old", date: FAR, name: "hand_old" })], { kind: "person", id: "u" }, "hand");
    expect((await readEditable(env, s.owner.p, bare.externalId)).name).toBeNull();
    expect((await readEditable(env, s.owner.p, named.externalId)).name).toBe("Hand Person");
    expect((await readEditable(env, s.owner.p, ref.externalId)).name).toBeNull();
    expect((await readEditable(env, s.owner.p, "hand_old")).name).toBeNull();

    for (const { externalId } of [bare, ref]) {
      const shown = await readEditable(env, s.owner.p, externalId);
      const typed = Object.fromEntries(Object.entries(shown).filter(([, v]) => v !== null));
      await editByHand(env, s.owner.p, typed);
      expect(await s.sql("SELECT revision FROM delivery WHERE external_id = ?", externalId), externalId).toEqual([{ revision: 1 }]);
    }
  });

  it("an edit names a built-in field turned off and an own field retired since, when they held something", async () => {
    const s = await store("sd-hidden");
    const gate: OwnField = { key: "gate", label: "Gate", type: "text", required: false, driverSees: true, retired: false, choices: [] };
    await ops.saveFields(env, s.owner.headers, { ...DEFAULT_FIELD_SETTINGS, own: [gate] });
    const full = { ...hand, date: FAR, phone: "416-555-0100", fields: { gate: "North" } };
    const { externalId } = await addByHand(env, s.owner.p, full);
    const plain = await addByHand(env, s.owner.p, { ...hand, date: FAR });
    expect(await editByHand(env, s.owner.p, { ...hand, date: FAR, externalId: plain.externalId, notes: "ring" })).toEqual({ ignored: [] });

    await ops.saveFields(env, s.owner.headers, { ...settingsWith({ phone: "off" }), own: [gate] });
    expect(await editByHand(env, s.owner.p, { ...hand, date: FAR, externalId, notes: "ring twice", fields: { gate: "North" } })).toEqual({ ignored: ["Phone"] });

    await ops.saveFields(env, s.owner.headers, { ...settingsWith({ phone: "off" }), own: [{ ...gate, retired: true }] });
    expect(await editByHand(env, s.owner.p, { ...hand, date: FAR, externalId, notes: "ring thrice" })).toEqual({ ignored: ["Gate"] });
    expect(await editByHand(env, s.owner.p, { ...hand, date: FAR, externalId: plain.externalId, notes: "ring" })).toEqual({ ignored: [] });
  });

  it("a half window is refused on the server too, naming the field and never the time", async () => {
    const s = await store("sd-half-window");
    const { externalId } = await addByHand(env, s.owner.p, hand);
    for (const window of [{ from: "09:17" }, { to: "09:17" }]) {
      for (const run of [() => addByHand(env, s.owner.p, { ...hand, window }), () => editByHand(env, s.owner.p, { ...hand, externalId, window })]) {
        const error = await refusal(run);
        expect(error, JSON.stringify(window)).toBeInstanceOf(ValidationError);
        expect(error?.message).toMatch(/window/i);
        expect(error?.message).not.toContain("09:17");
      }
    }
  });

  it("an id too long to be ours is as unreadable as none", async () => {
    const s = await store("sd-long-id");
    await expect(editByHand(env, s.owner.p, { ...hand, externalId: "h".repeat(129) })).rejects.toThrow(new ValidationError("That delivery could not be read. Reload the page and try again."));
  });

  it("a dispatcher can add, edit and remove; a driver cannot", async () => {
    const s = await store("sd-roles");
    const dispatcher = await join(s.organizationId, "plan@sd-roles.example", "dispatcher");
    const driver = await join(s.organizationId, "rider@sd-roles.example", "driver");
    const { externalId } = await ops.addDeliveryOp(env, dispatcher.headers, hand);
    expect(await ops.editableDeliveryPage(env, dispatcher.headers, { externalId })).toMatchObject({ externalId, name: "Hand Person" });
    await ops.editDeliveryOp(env, dispatcher.headers, { ...hand, externalId, notes: "side door" });
    await ops.removeDeliveryOp(env, dispatcher.headers, { externalId });
    const kept = await addByHand(env, s.owner.p, hand);
    await expect(ops.addDeliveryOp(env, driver.headers, hand)).rejects.toThrow(ForbiddenError);
    await expect(ops.editableDeliveryPage(env, driver.headers, { externalId: kept.externalId })).rejects.toThrow(ForbiddenError);
    await expect(ops.editDeliveryOp(env, driver.headers, { ...hand, externalId: kept.externalId })).rejects.toThrow(ForbiddenError);
    await expect(ops.removeDeliveryOp(env, driver.headers, { externalId: kept.externalId })).rejects.toThrow(ForbiddenError);
  });

  it("readEditable is for staff who may write, and answers only for staff-made deliveries", async () => {
    const s = await store("sd-readable");
    const dispatcher = await join(s.organizationId, "plan@sd-readable.example", "dispatcher");
    const driver = await join(s.organizationId, "rider@sd-readable.example", "driver");
    const { externalId } = await addByHand(env, s.owner.p, hand);
    await s.put(sent());
    expect(await readEditable(env, dispatcher.p, externalId)).toMatchObject({ externalId, name: "Hand Person" });
    await expect(readEditable(env, driver.p, externalId)).rejects.toThrow(ForbiddenError);
    const foreign = await refusal(() => readEditable(env, s.owner.p, "d1"));
    expect(foreign).toBeInstanceOf(ValidationError);
    expect(foreign?.message).toBe(CHANGED);
    await expect(readEditable(env, s.owner.p, "hand_unknown")).rejects.toThrow(NotFoundError);
  });

  it("readEditable leaves out what the form must not carry", async () => {
    const s = await store("sd-readable-shape");
    const { externalId } = await addByHand(env, s.owner.p, hand);
    expect(Object.keys(await readEditable(env, s.owner.p, externalId)).sort()).toEqual(
      ["address", "brand", "date", "email", "externalId", "fields", "load", "name", "notes", "orderRef", "phone", "serviceMinutes", "window"].sort(),
    );
  });

  it("remove then list and counts behave as for an app's removal", async () => {
    const s = await store("sd-remove");
    const { externalId } = await addByHand(env, s.owner.p, hand);
    expect((await s.stub.dashboard(s.organizationId, DATE)).deliveries).toBe(1);
    await removeByHand(env, s.owner.p, { externalId });
    expect(await listStaffDeliveries(env, s.owner.p, DATE)).toEqual([]);
    expect((await s.stub.dashboard(s.organizationId, DATE)).deliveries).toBe(0);
  });

  it("a dispatcher's activity shows what happened and no customer text", async () => {
    const s = await store("sd-activity");
    const dispatcher = await join(s.organizationId, "plan@sd-activity.example", "dispatcher");
    const typed = { date: todayIn(null), name: "Zelda Quill", address: { line: "77 Hidden Lane", city: "Toronto" } };
    const { externalId } = await addByHand(env, dispatcher.p, typed);
    await editByHand(env, dispatcher.p, { ...typed, externalId, notes: "ring twice" });
    await removeByHand(env, dispatcher.p, { externalId });
    const page = await readDashboard(env, s.owner.p);
    expect(page.activity!.map(activityText)).toEqual([`${dispatcher.email} removed 1 delivery`, `${dispatcher.email} updated 1 delivery`, `${dispatcher.email} added 1 delivery by hand`]);
    const text = JSON.stringify(page.activity);
    for (const hidden of ["Zelda", "Hidden Lane", "Toronto", "ring twice", externalId]) expect(text).not.toContain(hidden);
  });
});
