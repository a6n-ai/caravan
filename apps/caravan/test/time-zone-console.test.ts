import { env } from "cloudflare:test";
import { ForbiddenError, ValidationError } from "@foundry/commons/errors";
import { beforeAll, describe, expect, it } from "vitest";
import * as ops from "../src/console/ops";
import { loadShell } from "../src/console/session-ops";
import { saveTimeZone } from "../src/services/org-settings";
import { activityText } from "../src/shared/activity";
import { cookies, insertUser, join, org, PASSWORD } from "./console-helpers";
import { applyMigrations } from "./migrate";

beforeAll(applyMigrations);

describe("the time zone in the console", () => {
  it("saves for an owner, reads back, shows in their shell and not in another organization's", async () => {
    const a = await org("tza");
    const b = await org("tzb");
    expect((await loadShell(env, a.owner.headers))?.timeZone).toBeNull();
    await ops.saveTimeZoneOp(env, a.owner.headers, { zone: "Europe/Paris" });
    expect(await ops.timeZonePage(env, a.owner.headers)).toBe("Europe/Paris");
    expect((await loadShell(env, a.owner.headers))?.timeZone).toBe("Europe/Paris");
    expect((await loadShell(env, b.owner.headers))?.timeZone).toBeNull();
  });

  it("lets an admin save, and refuses a dispatcher and a driver for read and write", async () => {
    const { organizationId, owner } = await org("tzroles");
    const admin = await join(organizationId, "admin@tzroles.example", "admin");
    await ops.saveTimeZoneOp(env, admin.headers, { zone: "Asia/Tokyo" });
    expect(await ops.timeZonePage(env, owner.headers)).toBe("Asia/Tokyo");
    for (const role of ["dispatcher", "driver"] as const) {
      const person = await join(organizationId, `${role}@tzroles.example`, role);
      await expect(ops.timeZonePage(env, person.headers), role).rejects.toThrow(ForbiddenError);
      await expect(ops.saveTimeZoneOp(env, person.headers, { zone: "Europe/Paris" }), role).rejects.toThrow(ForbiddenError);
    }
    expect(await ops.timeZonePage(env, owner.headers)).toBe("Asia/Tokyo");
  });

  it("refuses a write from another origin", async () => {
    const { owner } = await org("tzcsrf");
    const foreign = new Headers(owner.headers);
    foreign.set("origin", "https://evil.example");
    await expect(ops.saveTimeZoneOp(env, foreign, { zone: "Europe/Paris" })).rejects.toThrow(ForbiddenError);
    expect(await ops.timeZonePage(env, owner.headers)).toBeNull();
  });

  it("rejects an unknown name, stores nothing, and clears with null", async () => {
    const { owner } = await org("tzbad");
    const bad = ops.saveTimeZoneOp(env, owner.headers, { zone: "Mars/Olympus" });
    await expect(bad).rejects.toThrow(ValidationError);
    await expect(bad).rejects.toThrow("Choose a time zone from the list.");
    expect(await ops.timeZonePage(env, owner.headers)).toBeNull();
    await ops.saveTimeZoneOp(env, owner.headers, { zone: "Europe/Paris" });
    await ops.saveTimeZoneOp(env, owner.headers, { zone: null });
    expect(await ops.timeZonePage(env, owner.headers)).toBeNull();
  });

  it("a 500-character zone is refused for its length, not for its capitals", async () => {
    const { owner } = await org("tzlong");
    // Written the IANA way, so its length is the only thing wrong with the first; the second is wrong twice.
    for (const long of [`Area/X${"x".repeat(494)}`, "a".repeat(500)]) {
      const error = await saveTimeZone(env, owner.p, long).catch((e) => e);
      expect(error).toBeInstanceOf(ValidationError);
      expect(error.message).toBe("A time zone name has at most 64 characters.");
    }
    expect(await ops.timeZonePage(env, owner.headers)).toBeNull();
  });

  it("a non-string zone given to the service is refused with a plain sentence", async () => {
    const { owner } = await org("tznum");
    for (const bad of [5, true, {}, [], undefined]) {
      const error = await saveTimeZone(env, owner.p, bad).catch((e) => e);
      expect(error, String(bad)).toBeInstanceOf(ValidationError);
      expect(error.message, String(bad)).toBe("Choose a time zone from the list.");
    }
    expect(await ops.timeZonePage(env, owner.headers)).toBeNull();
  });

  it("a shell with no organization answers a plain sentence", async () => {
    const email = "nobody@tzshell.example";
    await insertUser(email, PASSWORD);
    const headers = await cookies(email);
    expect(await loadShell(env, headers)).toMatchObject({ organization: null, timeZone: null });
    for (const error of [await ops.timeZonePage(env, headers).catch((e) => e), await ops.saveTimeZoneOp(env, headers, { zone: "Europe/Paris" }).catch((e) => e)]) {
      expect(error).toBeInstanceOf(ForbiddenError);
      expect(error.message).toBe("Choose an organization first.");
    }
  });

  it("shows only that the time zone changed in the activity", async () => {
    const { owner } = await org("tzlog");
    await ops.saveTimeZoneOp(env, owner.headers, { zone: "Europe/Paris" });
    const lines = (await ops.dashboardPage(env, owner.headers)).activity ?? [];
    const texts = lines.map(activityText);
    expect(texts).toContain(`${owner.email} changed the time zone`);
    expect(texts.join("\n")).not.toContain("Paris");
  });
});
