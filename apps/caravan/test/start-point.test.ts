import { env, runInDurableObject } from "cloudflare:test";
import { ForbiddenError, ValidationError } from "@foundry/commons/errors";
import { beforeAll, describe, expect, it } from "vitest";
import * as ops from "../src/console/ops";
import { orgFor } from "../src/do/client";
import type { Env } from "../src/env";
import { readStartPoint, saveStartPoint } from "../src/services/org-settings";
import { activityText } from "../src/shared/activity";
import { join, org } from "./console-helpers";
import { applyMigrations } from "./migrate";

beforeAll(applyMigrations);

const withKeys: Env = { ...env, AWS_REGION: "us-east-1", AWS_ACCESS_KEY_ID: "test-id", AWS_SECRET_ACCESS_KEY: "test-only" };
const NAME = "Zeta Depot";
const LINE = "77 Quarry Lane";
const depot = (point: { lat: number; lng: number } | null = null) => ({ name: NAME, address: { line: LINE, city: "Hamilton", country: "CA" }, point });
const stored = (point: { lat: number; lng: number } | null) => ({
  name: NAME,
  address: { line: LINE, unit: null, city: "Hamilton", region: null, postalCode: null, country: "CA" },
  point,
});

const answer = (items: unknown[]) => {
  const calls: unknown[] = [];
  const fetcher = (async (input: Request) => {
    calls.push(await input.json());
    return Response.json({ ResultItems: items });
  }) as unknown as typeof fetch;
  return { fetcher, calls };
};
const house = [{ Position: [-79.8, 43.2], PlaceType: "PointAddress", MatchScores: { Overall: 0.98 } }];
const street = [{ Position: [-79.8, 43.2], PlaceType: "Street", MatchScores: { Overall: 0.98 } }];
const failing = (async () => Response.json({}, { status: 500 })) as unknown as typeof fetch;

describe("the start point", () => {
  it("keeps a point that was sent, reads it back and clears it", async () => {
    const { owner } = await org("spgiven");
    const here = { lat: 43.25, lng: -79.87 };
    expect(await saveStartPoint(env, owner.p, depot(here))).toEqual({ pin: "given" });
    expect(await readStartPoint(env, owner.p)).toEqual(stored(here));
    expect(await saveStartPoint(env, owner.p, null)).toEqual({ pin: "cleared" });
    expect(await readStartPoint(env, owner.p)).toBeNull();
  });

  it("stores the address without a point when it cannot be looked up", async () => {
    const { owner } = await org("spmissing");
    expect(await saveStartPoint(env, owner.p, depot())).toEqual({ pin: "missing" });
    expect(await readStartPoint(env, owner.p)).toEqual(stored(null));
  });

  it("looks the address up once and fills the point when it matches", async () => {
    const { owner } = await org("spfound");
    const f = answer(house);
    expect(await saveStartPoint(withKeys, owner.p, depot(), f.fetcher)).toEqual({ pin: "found" });
    expect(f.calls).toHaveLength(1);
    expect(await readStartPoint(env, owner.p)).toEqual(stored({ lat: 43.2, lng: -79.8 }));
  });

  it("fills the point and says so when the match is doubtful", async () => {
    const { owner } = await org("spdoubt");
    expect(await saveStartPoint(withKeys, owner.p, depot(), answer(street).fetcher)).toEqual({ pin: "doubtful" });
    expect(await readStartPoint(env, owner.p)).toEqual(stored({ lat: 43.2, lng: -79.8 }));
  });

  it("leaves the point empty when the lookup finds nothing or fails", async () => {
    const { owner } = await org("spnone");
    expect(await saveStartPoint(withKeys, owner.p, depot(), answer([]).fetcher)).toEqual({ pin: "missing" });
    expect(await saveStartPoint(withKeys, owner.p, depot(), failing)).toEqual({ pin: "missing" });
    expect(await readStartPoint(env, owner.p)).toEqual(stored(null));
  });

  it("does not look up an address when a point came with it", async () => {
    const { owner } = await org("spnolookup");
    const f = answer(house);
    expect(await saveStartPoint(withKeys, owner.p, depot({ lat: 1, lng: 2 }), f.fetcher)).toEqual({ pin: "given" });
    expect(f.calls).toHaveLength(0);
  });

  it("names the field that is wrong, never what was typed", async () => {
    const { owner } = await org("spbad");
    const typed = "TYPED-SECRET-VALUE";
    const bad: Record<string, unknown> = {
      "blank name": { ...depot(), name: "   " },
      "latitude 91": { ...depot({ lat: 91, lng: 0 }), name: typed },
      "no address line": { ...depot(), name: typed, address: { city: typed } },
      "unknown key": { ...depot(), [typed]: typed },
      "not an object": typed,
    };
    for (const [what, input] of Object.entries(bad)) {
      const error = await saveStartPoint(env, owner.p, input).catch((e) => e);
      expect(error, what).toBeInstanceOf(ValidationError);
      expect(error.message, what).not.toContain(typed);
      expect(error.message, what).not.toContain(LINE);
    }
    expect(await readStartPoint(env, owner.p)).toBeNull();
  });

  it("lets an admin save, and refuses a dispatcher and a driver for read and write", async () => {
    const { organizationId, owner } = await org("sproles");
    const admin = await join(organizationId, "admin@sproles.example", "admin");
    await ops.saveStartPointOp(env, admin.headers, { value: depot({ lat: 1, lng: 2 }) });
    expect((await ops.startPointPage(env, owner.headers))?.name).toBe(NAME);
    for (const role of ["dispatcher", "driver"] as const) {
      const person = await join(organizationId, `${role}@sproles.example`, role);
      await expect(ops.startPointPage(env, person.headers), role).rejects.toThrow(ForbiddenError);
      await expect(ops.saveStartPointOp(env, person.headers, { value: null }), role).rejects.toThrow(ForbiddenError);
      await expect(readStartPoint(env, person.p), role).rejects.toThrow(ForbiddenError);
    }
    expect((await ops.startPointPage(env, owner.headers))?.name).toBe(NAME);
  });

  it("refuses a write from another origin", async () => {
    const { owner } = await org("spcsrf");
    const foreign = new Headers(owner.headers);
    foreign.set("origin", "https://evil.example");
    await expect(ops.saveStartPointOp(env, foreign, { value: depot() })).rejects.toThrow(ForbiddenError);
    expect(await ops.startPointPage(env, owner.headers)).toBeNull();
  });

  it("is not readable from another organization", async () => {
    const a = await org("spa");
    const b = await org("spb");
    await saveStartPoint(env, a.owner.p, depot({ lat: 1, lng: 2 }));
    expect(await readStartPoint(env, b.owner.p)).toBeNull();
    expect(await ops.startPointPage(env, b.owner.headers)).toBeNull();
  });

  it("logs one line per save and keeps the name and address out of every column", async () => {
    const { organizationId, owner } = await org("splog");
    await saveStartPoint(env, owner.p, depot({ lat: 1, lng: 2 }));
    await saveStartPoint(env, owner.p, null);
    const rows = await runInDurableObject(orgFor(env, organizationId), (_o, state) => {
      const columns = ["id", "at", "actor_kind", "actor_id", "action", "external_id", "revision"];
      const exec = (sql: string, ...args: string[]) => state.storage.sql.exec<{ n: number }>(sql, ...args).one().n;
      return {
        saves: exec("SELECT COUNT(*) AS n FROM audit_log WHERE action = 'start_point_changed'"),
        leaks: [NAME, LINE, "Hamilton"].map((text) =>
          exec(`SELECT COUNT(*) AS n FROM audit_log WHERE ${columns.map((c) => `CAST(${c} AS TEXT) LIKE ?`).join(" OR ")}`, ...columns.map(() => `%${text}%`)),
        ),
      };
    });
    expect(rows).toEqual({ saves: 2, leaks: [0, 0, 0] });
    const lines = ((await ops.dashboardPage(env, owner.headers)).activity ?? []).map(activityText);
    expect(lines).toContain(`${owner.email} changed the start point`);
  });
});
