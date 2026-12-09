import { deliverySchema } from "@caravan/sdk";
import { ForbiddenError, ValidationError } from "@foundry/commons/errors";
import { env, runInDurableObject } from "cloudflare:test";
import { beforeAll, describe, expect, it } from "vitest";
import * as ops from "../src/console/ops";
import { orgFor } from "../src/do/client";
import { DEFAULT_FIELD_SETTINGS, fieldSettingsSchema, type FieldSettings, type OwnField } from "../src/shared/delivery-fields";
import { join, org } from "./console-helpers";
import { applyMigrations } from "./migrate";

beforeAll(applyMigrations);

const gate: OwnField = { key: "gate", label: "Gate", type: "text", required: false, driverSees: true, retired: false, choices: [] };
const withPhone = (presence: "required" | "optional" | "off", own: OwnField[] = []): FieldSettings => ({
  ...DEFAULT_FIELD_SETTINGS,
  builtIn: { ...DEFAULT_FIELD_SETTINGS.builtIn, phone: presence },
  own,
});

describe("field settings", () => {
  it("reads version 0 first, then saves version 1 and leaves stored deliveries as they were", async () => {
    const { organizationId, owner } = await org("fs-save");
    expect(await ops.fieldSettingsPage(env, owner.headers)).toEqual({ version: 0, settings: DEFAULT_FIELD_SETTINGS });

    const stub = orgFor(env, organizationId);
    const sent = deliverySchema.parse({ externalId: "d1", date: "2026-12-09", revision: 1, name: "A", address: { line: "1 Main St" }, serviceMinutes: 3 });
    await stub.putDeliveries(organizationId, [sent], { kind: "key", id: "key_1" }, "api");
    const before = await stub.listDeliveries(organizationId, "2026-12-09");

    expect(await ops.saveFields(env, owner.headers, withPhone("required", [gate]))).toEqual({ version: 1 });
    expect(await ops.fieldSettingsPage(env, owner.headers)).toEqual({ version: 1, settings: withPhone("required", [gate]) });
    expect(await stub.listDeliveries(organizationId, "2026-12-09")).toEqual(before);
  });

  it("answers an invalid change with its sentence and makes no new version", async () => {
    const { owner } = await org("fs-bad");
    await ops.saveFields(env, owner.headers, withPhone("optional", [gate]));
    await expect(ops.saveFields(env, owner.headers, withPhone("optional", [gate, { ...gate, label: "Again" }]))).rejects.toThrow(new ValidationError('Two fields use the key "gate".'));
    await expect(ops.saveFields(env, owner.headers, withPhone("optional"))).rejects.toThrow(
      new ValidationError('"Gate" cannot be deleted. Retire it instead; values already saved stay.'),
    );
    expect((await ops.fieldSettingsPage(env, owner.headers)).version).toBe(1);
  });

  it("refuses a body of the wrong shape before the store sees it", async () => {
    const { owner } = await org("fs-shape");
    const bad = { ...withPhone("optional"), builtIn: { ...DEFAULT_FIELD_SETTINGS.builtIn, phone: "sometimes" } };
    await expect(ops.saveFields(env, owner.headers, bad as unknown as FieldSettings)).rejects.toThrow(ValidationError);
    await expect(ops.saveFields(env, owner.headers, { own: [] } as unknown as FieldSettings)).rejects.toThrow(ValidationError);
    expect((await ops.fieldSettingsPage(env, owner.headers)).version).toBe(0);
  });

  it("gives staff the plain sentence for a missing label or an empty choice, not a shape error", async () => {
    const { owner } = await org("fs-plain");
    const choice: OwnField = { ...gate, key: "size", type: "choice", choices: [{ value: "S", retired: false }] };
    await expect(ops.saveFields(env, owner.headers, withPhone("optional", [{ ...gate, label: "  " }]))).rejects.toThrow(new ValidationError("Every field needs a label."));
    await expect(ops.saveFields(env, owner.headers, withPhone("optional", [{ ...choice, choices: [{ value: "", retired: false }] }]))).rejects.toThrow(
      new ValidationError("A choice cannot be empty."),
    );
    expect((await ops.fieldSettingsPage(env, owner.headers)).version).toBe(0);
  });

  it("stops a huge list early, and keeps the exact sentences near the limit", async () => {
    const { owner } = await org("fs-caps");
    const fields = (n: number) => Array.from({ length: n }, (_, i) => ({ ...gate, key: `f${i}` }));
    const choices = (n: number) => Array.from({ length: n }, (_, i) => ({ value: `v${i}`, retired: false }));
    expect(fieldSettingsSchema.safeParse(withPhone("optional", fields(101))).success).toBe(false);
    expect(fieldSettingsSchema.safeParse(withPhone("optional", [{ ...gate, type: "choice", choices: choices(101) }])).success).toBe(false);
    await expect(ops.saveFields(env, owner.headers, withPhone("optional", fields(51)))).rejects.toThrow(
      new ValidationError("A delivery can have at most 50 fields of your own."),
    );
    await expect(ops.saveFields(env, owner.headers, withPhone("optional", [{ ...gate, type: "choice", choices: choices(51) }]))).rejects.toThrow(
      new ValidationError('"Gate" can have at most 50 choices.'),
    );
  });

  it("writes fields_changed, by the person who saved", async () => {
    const { organizationId, owner } = await org("fs-audit");
    await ops.saveFields(env, owner.headers, withPhone("required"));
    const rows = await runInDurableObject(orgFor(env, organizationId), (_o, state) =>
      state.storage.sql.exec<{ actor_kind: string; actor_id: string; action: string }>("SELECT actor_kind, actor_id, action FROM audit_log").toArray(),
    );
    expect(rows).toEqual([{ actor_kind: "person", actor_id: owner.p.userId, action: "fields_changed" }]);
  });

  it("lets an admin manage fields, and refuses a dispatcher and a driver", async () => {
    const { organizationId } = await org("fs-roles");
    const admin = await join(organizationId, "admin@fs-roles.example", "admin");
    const dispatcher = await join(organizationId, "plan@fs-roles.example", "dispatcher");
    const driver = await join(organizationId, "rider@fs-roles.example", "driver");
    expect(await ops.saveFields(env, admin.headers, withPhone("off"))).toEqual({ version: 1 });
    for (const who of [dispatcher, driver]) {
      await expect(ops.fieldSettingsPage(env, who.headers)).rejects.toThrow(ForbiddenError);
      await expect(ops.saveFields(env, who.headers, withPhone("required"))).rejects.toThrow(ForbiddenError);
    }
    expect((await ops.fieldSettingsPage(env, admin.headers)).version).toBe(1);
  });

  it("keeps one organization's fields away from another's", async () => {
    const a = await org("fs-iso-a");
    const b = await org("fs-iso-b");
    await ops.saveFields(env, a.owner.headers, withPhone("required", [gate]));
    expect(await ops.fieldSettingsPage(env, b.owner.headers)).toEqual({ version: 0, settings: DEFAULT_FIELD_SETTINGS });
  });
});
