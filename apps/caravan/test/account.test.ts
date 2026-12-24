import { env } from "cloudflare:test";
import { beforeAll, describe, expect, it } from "vitest";
import { createAuth } from "../src/auth";
import { changeOwnPassword, readAccount, renameSelf, signOutDevice } from "../src/services/account";
import { cookies, join, org, PASSWORD } from "./console-helpers";
import { applyMigrations } from "./migrate";

beforeAll(applyMigrations);

const alive = async (headers: Headers) => !!(await createAuth(env).api.getSession({ headers, query: { disableCookieCache: true } }));
const NEXT = "a-brand-new-password-9";

describe("account", () => {
  it("lets a driver read and rename themself, without any session token", async () => {
    const { organizationId } = await org("acct-driver");
    const driver = await join(organizationId, "d@acct-driver.example", "driver");
    await renameSelf(env, driver.headers, "  Sam ");
    const account = await readAccount(env, driver.headers);
    expect(account).toMatchObject({ name: "Sam", email: "d@acct-driver.example" });
    expect(account.devices.filter((d) => d.current)).toHaveLength(1);
    const token = (await createAuth(env).api.getSession({ headers: driver.headers }))!.session.token;
    expect(JSON.stringify(account)).not.toContain(token);
  });

  it("cannot sign out someone else's device", async () => {
    const a = await org("acct-a");
    const b = await org("acct-b");
    const theirs = (await readAccount(env, b.owner.headers)).devices[0].id;
    await expect(signOutDevice(env, a.owner.headers, theirs)).rejects.toMatchObject({ status: 404 });
    expect(await alive(b.owner.headers)).toBe(true);
  });

  it("signs out another of your own devices", async () => {
    const { owner } = await org("acct-own");
    const other = await cookies(owner.email);
    const id = (await readAccount(env, other)).devices.find((d) => d.current)!.id;
    await signOutDevice(env, owner.headers, id);
    expect(await alive(other)).toBe(false);
    expect(await alive(owner.headers)).toBe(true);
  });

  it("changes the password and replaces every session, this device's included", async () => {
    const { owner } = await org("acct-pw");
    // Working in the newer of two organizations, which a new session would not pick by itself.
    const { organizationId } = await org("acct-pw-second");
    await createAuth(env).api.addMember({ body: { userId: owner.p.userId, organizationId, role: "admin" } });
    await createAuth(env).api.setActiveOrganization({ headers: owner.headers, body: { organizationId } });
    const other = await cookies(owner.email);
    const sent = await changeOwnPassword(env, owner.headers, { current: PASSWORD, next: NEXT });
    // A copy of the old cookie must be worth nothing.
    expect(await alive(owner.headers)).toBe(false);
    expect(await alive(other)).toBe(false);
    const fresh = new Headers({ cookie: sent.getSetCookie().map((c) => c.split(";")[0]).join("; ") });
    const now = await createAuth(env).api.getSession({ headers: fresh, query: { disableCookieCache: true } });
    expect(now?.session.activeOrganizationId).toBe(organizationId);
  });

  it("refuses a wrong current password and stops after five tries", async () => {
    const { owner } = await org("acct-guess");
    const guess = () => changeOwnPassword(env, owner.headers, { current: "not-the-password", next: NEXT });
    for (let i = 0; i < 5; i++) await expect(guess()).rejects.toMatchObject({ status: 400 });
    await expect(guess()).rejects.toMatchObject({ status: 429 });
  });

  it("refuses a write from another site", async () => {
    const { owner } = await org("acct-origin");
    const foreign = new Headers(owner.headers);
    foreign.set("origin", "https://evil.example");
    await expect(renameSelf(env, foreign, "x")).rejects.toMatchObject({ status: 403 });
  });
});
