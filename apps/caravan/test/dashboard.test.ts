import { env } from "cloudflare:test";
import { eq } from "drizzle-orm";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { securityDb } from "../src/db/security/client";
import { user } from "../src/db/security/schema";
import { createApiKey, revokeApiKey } from "../src/services/api-keys";
import { readDashboard } from "../src/services/dashboard";
import { putDeliveries } from "../src/services/deliveries";
import { saveDriver } from "../src/services/drivers";
import { saveFieldSettings } from "../src/services/field-settings";
import { changeRole, inviteMember, removeMember } from "../src/services/members";
import { activityText } from "../src/shared/activity";
import { todayUtc } from "../src/shared/console";
import { DEFAULT_FIELD_SETTINGS } from "../src/shared/delivery-fields";
import { join, org } from "./console-helpers";
import { applyMigrations } from "./migrate";

beforeAll(applyMigrations);
afterEach(() => vi.useRealTimers());

const shift = (code: string) => ({ code, shiftStart: "09:00", shiftEnd: "17:00", maxStops: 40, active: true });
const tomorrow = () => new Date(Date.now() + 86_400_000).toISOString().slice(0, 10);
const sent = (externalId: string, date = todayUtc(), more: object = {}) => ({ externalId, date, revision: 1, name: "Zelda Quill", address: { line: "77 Hidden Lane", city: "Toronto" }, serviceMinutes: 3, ...more });
const asKey = (organizationId: string, keyId: string) => ({ organizationId, keyId, userId: null, roles: [] as [] });
const words = (page: Awaited<ReturnType<typeof readDashboard>>) => page.activity!.map(activityText);

describe("dashboard", () => {
  it("counts today's deliveries and drivers on shift", async () => {
    // Pinned mid-day so sending and reading cannot straddle 00:00 UTC.
    vi.useFakeTimers({ toFake: ["Date"], now: new Date("2026-12-09T12:00:00Z") });
    const { organizationId, owner } = await org("dash-today");
    const key = await createApiKey(env, owner.p, { name: "Shop" });
    await putDeliveries(env, asKey(organizationId, key.id), [sent("t1"), sent("t2"), sent("n1", tomorrow())]);
    const one = await join(organizationId, "one@dash-today.example", "driver");
    const two = await join(organizationId, "two@dash-today.example", "driver");
    await saveDriver(env, owner.p, one.p.userId, shift("A1"));
    await saveDriver(env, owner.p, two.p.userId, shift("A2"));
    await changeRole(env, owner.p, owner.headers, two.memberId, "dispatcher");
    const page = await readDashboard(env, owner.p);
    expect(page.today).toMatchObject({ date: todayUtc(), deliveries: 2, driversOnShift: 1 });
  });

  it("does not call a current member with an empty name a former one", async () => {
    const { organizationId, owner } = await org("dash-blank");
    const admin = await join(organizationId, "admin@dash-blank.example", "admin");
    await securityDb(env).update(user).set({ name: "" }).where(eq(user.id, admin.p.userId!));
    await saveFieldSettings(env, admin.p, DEFAULT_FIELD_SETTINGS);
    expect(words(await readDashboard(env, owner.p))).toEqual(["A member changed the delivery fields"]);
  });

  it("gives an owner apps, the checklist and activity", async () => {
    const { organizationId, owner } = await org("dash-owner");
    const fresh = await readDashboard(env, owner.p);
    expect(fresh.gettingStarted).toEqual({ fields: false, driver: false, app: false });
    expect(fresh.apps).toEqual([]);
    await saveFieldSettings(env, owner.p, DEFAULT_FIELD_SETTINGS);
    await inviteMember(env, owner.p, owner.headers, { email: "rider@dash-owner.example", role: "driver" });
    const key = await createApiKey(env, owner.p, { name: "Shop" });
    await putDeliveries(env, asKey(organizationId, key.id), [sent("o1")]);
    const page = await readDashboard(env, owner.p);
    expect(page.gettingStarted).toBeNull();
    expect(page.apps).toHaveLength(1);
    expect(words(page)[0]).toMatch(/^Shop /);
  });

  it("gives a dispatcher only today", async () => {
    vi.useFakeTimers({ toFake: ["Date"], now: new Date("2026-12-09T12:00:00Z") });
    const { organizationId, owner } = await org("dash-disp");
    const key = await createApiKey(env, owner.p, { name: "Shop" });
    await putDeliveries(env, asKey(organizationId, key.id), [sent("d1")]);
    const dispatcher = await join(organizationId, "plan@dash-disp.example", "dispatcher");
    const page = await readDashboard(env, dispatcher.p);
    expect(page.today.deliveries).toBe(1);
    expect(page.apps).toBeNull();
    expect(page.gettingStarted).toBeNull();
    expect(page.activity).toBeNull();
    const text = JSON.stringify(page);
    expect(text).not.toContain("Shop");
    expect(text).not.toContain(owner.email);
  });

  it("names a revoked app and a former member", async () => {
    const { organizationId, owner } = await org("dash-gone");
    const key = await createApiKey(env, owner.p, { name: "Shop" });
    await putDeliveries(env, asKey(organizationId, key.id), [sent("g1")]);
    await revokeApiKey(env, owner.p, key.id);
    const admin = await join(organizationId, "admin@dash-gone.example", "admin");
    await saveFieldSettings(env, admin.p, DEFAULT_FIELD_SETTINGS);
    expect(words(await readDashboard(env, owner.p))).toEqual([`${admin.email} changed the delivery fields`, "Shop received 1 delivery"]);
    await removeMember(env, owner.p, owner.headers, admin.memberId);
    expect(words(await readDashboard(env, owner.p))).toEqual(["A former member changed the delivery fields", "Shop received 1 delivery"]);
  });

  it("never shows customer details in activity", async () => {
    const { organizationId, owner } = await org("dash-privacy");
    const key = await createApiKey(env, owner.p, { name: "Shop" });
    const results = await putDeliveries(env, asKey(organizationId, key.id), [sent("ext-secret-77", todayUtc(), { phone: "416-555-0199", orderRef: "ORD-48151623" })]);
    expect(results[0].result).toBe("saved");
    const text = JSON.stringify((await readDashboard(env, owner.p)).activity);
    for (const hidden of ["Zelda", "Hidden Lane", "Toronto", "416-555-0199", "ext-secret-77", "ORD-48151623"]) expect(text).not.toContain(hidden);
  });
});
