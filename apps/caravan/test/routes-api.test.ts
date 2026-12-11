import { deliverySchema, type RouteView } from "@caravan/sdk";
import { createExecutionContext, env, SELF } from "cloudflare:test";
import { beforeAll, describe, expect, it, vi } from "vitest";
import type { Planner } from "../src/core/planner";
import { orgFor } from "../src/do/client";
import { CaravanRpc } from "../src/rpc/caravan-rpc";
import { createApiKey } from "../src/services/api-keys";
import { saveDriver } from "../src/services/drivers";
import { saveStartPoint } from "../src/services/org-settings";
import { planDay, publish } from "../src/services/planning";
import type { PlanOutput } from "../src/shared/plan";
import { join, ORIGIN, org } from "./console-helpers";
import { applyMigrations } from "./migrate";

beforeAll(applyMigrations);

const DATE = "2036-05-06";
const SOURCE = { kind: "key", id: "key_1" } as const;
const sent = (externalId: string) =>
  deliverySchema.parse({ externalId, date: DATE, revision: 1, name: `Secret Name ${externalId}`, phone: "416-555-0199", address: { line: `${externalId} Private St` }, serviceMinutes: 5, point: { lat: 43.61, lng: -79.4 } });

// One driver gets everything in order, arriving ten minutes apart from 09:00.
const planner: Planner = {
  async plan(input) {
    const [v] = input.vehicles;
    const out: PlanOutput = {
      routes: [{ driverId: v!.driverId, stops: input.stops.map((s, i) => ({ externalId: s.externalId, arrival: v!.shiftStart + 10 * (i + 1), legMinutes: 10 })), driveMinutes: 0, distanceMetres: 0 }],
      unassigned: [],
      engine: "fake",
    };
    return out;
  },
  async legs(_start, stops) {
    return stops.map(() => 7);
  },
};

async function setup(slug: string, opts: { publish: boolean }) {
  const { organizationId, owner } = await org(slug);
  const driver = await join(organizationId, `d@${slug}.example`, "driver");
  await saveDriver(env, owner.p, driver.p.userId, { code: "D7", shiftStart: "09:00", shiftEnd: "17:00", maxStops: 10, active: true });
  await saveStartPoint(env, owner.p, { name: "Depot", address: { line: "1 Depot Rd" }, point: { lat: 43.5, lng: -79.5 } });
  await orgFor(env, organizationId).putDeliveries(organizationId, [sent("a"), sent("b")], SOURCE, "api");
  await planDay(env, owner.p, { date: DATE, driverIds: [driver.p.userId], even: false }, planner);
  if (opts.publish) await publish(env, owner.p, { date: DATE, anyway: true });
  return { organizationId, owner, driver, secret: (await createApiKey(env, owner.p, { name: "app" })).secret };
}

const get = async (key: string | undefined, query = `date=${DATE}`) => {
  const res = await SELF.fetch(`${ORIGIN}/api/v1/routes?${query}`, { headers: key ? { authorization: `Bearer ${key}` } : {} });
  return { status: res.status, text: await res.text() };
};
const view = async (key: string) => {
  const res = await get(key);
  expect(res.status).toBe(200);
  return JSON.parse(res.text) as RouteView;
};

describe("routes API", () => {
  it("answers nothing for a draft plan and for a day with no plan", async () => {
    const s = await setup("ra-draft", { publish: false });
    const draft = await get(s.secret);
    expect(JSON.parse(draft.text)).toEqual({ date: DATE, published: false, routes: [] });
    expect(draft.text).not.toContain(s.driver.p.userId);
    expect(await view(s.secret)).toMatchObject({ published: false });
    expect(JSON.parse((await get(s.secret, "date=2036-05-07")).text)).toEqual({ date: "2036-05-07", published: false, routes: [] });
  });

  it("gives a published plan's routes in order, labelled by the driver's code, with clock arrivals", async () => {
    const s = await setup("ra-published", { publish: true });
    expect(await view(s.secret)).toEqual({
      date: DATE,
      published: true,
      routes: [
        {
          driverId: s.driver.p.userId,
          driver: "D7",
          stops: [
            { externalId: "a", position: 0, arrival: "09:10" },
            { externalId: "b", position: 1, arrival: "09:20" },
          ],
        },
      ],
    });
  });

  it("labels a driver who is no longer active as the plan page does, and carries no customer details", async () => {
    const s = await setup("ra-gone", { publish: true });
    await saveDriver(env, s.owner.p, s.driver.p.userId, { code: "D7", shiftStart: "09:00", shiftEnd: "17:00", maxStops: 10, active: false });
    const res = await get(s.secret);
    expect(JSON.parse(res.text).routes[0]).toMatchObject({ driver: "Driver no longer active" });
    for (const hidden of ["Secret Name", "Private St", "416-555", "43.61", "-79.4", "phone", "address"]) expect(res.text).not.toContain(hidden);
  });

  it("shows a key nothing of another organization", async () => {
    const mine = await setup("ra-own", { publish: true });
    const other = await setup("ra-other", { publish: true });
    expect((await view(mine.secret)).routes.map((r) => r.driverId)).toEqual([mine.driver.p.userId]);
    expect((await view(other.secret)).routes.map((r) => r.driverId)).toEqual([other.driver.p.userId]);
    const outsider = (await org("ra-outsider")).owner;
    const key = (await createApiKey(env, outsider.p, { name: "app" })).secret;
    expect(JSON.parse((await get(key)).text)).toEqual({ date: DATE, published: false, routes: [] });
  });

  it("refuses a bad date, a missing key and a wrong key", async () => {
    const s = await setup("ra-refuse", { publish: true });
    const bad = await get(s.secret, "date=tomorrow");
    expect(bad.status).toBe(400);
    expect(JSON.parse(bad.text)).toEqual({ error: "Give the date as YYYY-MM-DD" });
    expect((await get(s.secret, "")).status).toBe(400);
    expect((await get(undefined)).status).toBe(401);
    expect((await get("ck_wrong")).status).toBe(401);
  });

  it("counts against the key's limit, over HTTP and the binding", async () => {
    const s = await setup("ra-limit", { publish: true });
    const limit = vi.spyOn(env.API_LIMIT, "limit");
    await get(s.secret);
    await new CaravanRpc(createExecutionContext(), env).listRoutes(s.secret, DATE);
    expect(limit).toHaveBeenCalledTimes(2);
    expect(new Set(limit.mock.calls.map(([arg]) => arg.key)).size).toBe(1);
    limit.mockResolvedValue({ success: false });
    expect((await get(s.secret)).status).toBe(429);
    expect(await new CaravanRpc(createExecutionContext(), env).listRoutes(s.secret, DATE)).toMatchObject({ ok: false, status: 429 });
    limit.mockRestore();
  });

  it("answers the same over the service binding", async () => {
    const s = await setup("ra-binding", { publish: true });
    expect(await new CaravanRpc(createExecutionContext(), env).listRoutes(s.secret, DATE)).toEqual({ ok: true, data: await view(s.secret) });
    expect(await new CaravanRpc(createExecutionContext(), env).listRoutes(s.secret, "tomorrow")).toMatchObject({ ok: false, status: 400 });
  });
});
