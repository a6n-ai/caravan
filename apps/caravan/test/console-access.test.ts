import { deliverySchema } from "@caravan/sdk";
import { env, runInDurableObject, SELF } from "cloudflare:test";
import { AuthError, ForbiddenError, NotFoundError } from "@foundry/commons/errors";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { eq } from "drizzle-orm";
import { createAuth } from "../src/auth";
import { addressKey } from "../src/core/address-key";
import { orgFor } from "../src/do/client";
import * as ops from "../src/console/ops";
import { acceptInviteFor, invitePage, loadShell, switchOrganization } from "../src/console/session-ops";
import { securityDb } from "../src/db/security/client";
import { session } from "../src/db/security/schema";
import { createApiKey } from "../src/services/api-keys";
import { formatDay, todayIn } from "../src/shared/time-zone";
import { DEFAULT_FIELD_SETTINGS } from "../src/shared/delivery-fields";
import { menuFor, pagesFor } from "../src/shared/pages";
import { safeRedirect } from "../src/shared/redirect";
import { invitee, join, ORIGIN, org } from "./console-helpers";
import { applyMigrations } from "./migrate";

beforeAll(applyMigrations);
afterEach(() => vi.useRealTimers());

const visit = (path: string, headers?: Headers) =>
  SELF.fetch(`${ORIGIN}${path}`, { redirect: "manual", headers: { accept: "text/html", cookie: headers?.get("cookie") ?? "" } });
const goesTo = (res: Response) => {
  expect(res.status).toBeGreaterThanOrEqual(300);
  expect(res.status).toBeLessThan(400);
  return res.headers.get("location");
};

// Every console operation, with input that would be accepted from someone allowed to run it.
const everyOp: Record<keyof typeof ops, (h: Headers) => Promise<unknown>> = {
  dropWorkspace: (h) => ops.dropWorkspace(env, h, { slug: "x" }),
  membersPage: (h) => ops.membersPage(env, h),
  invite: (h) => ops.invite(env, h, { email: "x@y.example", role: "driver" }),
  cancelInvitation: (h) => ops.cancelInvitation(env, h, { invitationId: "inv_nothing" }),
  setRole: (h) => ops.setRole(env, h, { memberId: "mbr_nothing", role: "driver" }),
  remove: (h) => ops.remove(env, h, { memberId: "mbr_nothing" }),
  teamsPage: (h) => ops.teamsPage(env, h),
  addTeam: (h) => ops.addTeam(env, h, { name: "n" }),
  editTeam: (h) => ops.editTeam(env, h, { teamId: "tea_nothing", name: "n" }),
  dropTeam: (h) => ops.dropTeam(env, h, { teamId: "tea_nothing" }),
  joinTeam: (h) => ops.joinTeam(env, h, { teamId: "tea_nothing", userId: "usr_nothing" }),
  leaveTeam: (h) => ops.leaveTeam(env, h, { teamId: "tea_nothing", userId: "usr_nothing" }),
  rolesPage: (h) => ops.rolesPage(env, h),
  workspacePage: (h) => ops.workspacePage(env, h),
  renameWorkspace: (h) => ops.renameWorkspace(env, h, { name: "n" }),
  driversPage: (h) => ops.driversPage(env, h),
  addDriversByStaff: (h) => ops.addDriversByStaff(env, h, { text: "Nobody Here" }),
  linkDriverByStaff: (h) => ops.linkDriverByStaff(env, h, { pendingId: "pen_nothing", userId: "usr_nothing" }),
  saveProfile: (h) => ops.saveProfile(env, h, { userId: "usr_nothing", profile: { code: null, shiftStart: "09:00", shiftEnd: "17:00", maxStops: 10, active: true } }),
  dashboardPage: (h) => ops.dashboardPage(env, h),
  apiKeysPage: (h) => ops.apiKeysPage(env, h),
  createKey: (h) => ops.createKey(env, h, { name: "k" }),
  revokeKey: (h) => ops.revokeKey(env, h, { id: "key_nothing" }),
  fieldSettingsPage: (h) => ops.fieldSettingsPage(env, h),
  saveFields: (h) => ops.saveFields(env, h, DEFAULT_FIELD_SETTINGS),
  retentionPage: (h) => ops.retentionPage(env, h),
  saveRetentionDays: (h) => ops.saveRetentionDays(env, h, { days: 90 }),
  countExpiredPage: (h) => ops.countExpiredPage(env, h, { days: 90 }),
  timeZonePage: (h) => ops.timeZonePage(env, h),
  saveTimeZoneOp: (h) => ops.saveTimeZoneOp(env, h, { zone: "Europe/Paris" }),
  startPointPage: (h) => ops.startPointPage(env, h),
  saveStartPointOp: (h) => ops.saveStartPointOp(env, h, { value: null }),
  deliveriesPage: (h) => ops.deliveriesPage(env, h, { date: todayIn(null) }),
  deliveryFormPage: (h) => ops.deliveryFormPage(env, h),
  fixAddressOp: (h) => ops.fixAddressOp(env, h, { externalId: "d_nothing", lat: 43.6, lng: -79.4 }),
  addDeliveryOp: (h) => ops.addDeliveryOp(env, h, { date: todayIn(null), address: { line: "1 Main St" } }),
  editableDeliveryPage: (h) => ops.editableDeliveryPage(env, h, { externalId: "hand_nothing" }),
  editDeliveryOp: (h) => ops.editDeliveryOp(env, h, { externalId: "hand_nothing", date: todayIn(null), address: { line: "1 Main St" } }),
  removeDeliveryOp: (h) => ops.removeDeliveryOp(env, h, { externalId: "hand_nothing" }),
  checkImportOp: (h) => ops.checkImportOp(env, h, { rows: [] }),
  importOp: (h) => ops.importOp(env, h, { rows: [] }),
  planPage: (h) => ops.planPage(env, h, { date: todayIn(null) }),
  planOp: (h) => ops.planOp(env, h, { date: todayIn(null), driverIds: ["usr_nothing"], even: false }),
  moveStopOp: (h) => ops.moveStopOp(env, h, { date: todayIn(null), externalId: "d_nothing", toDriverId: "usr_nothing", position: 0 }),
  publishOp: (h) => ops.publishOp(env, h, { date: todayIn(null), anyway: false }),
  placeOp: (h) => ops.placeOp(env, h, { date: todayIn(null), externalId: "d_nothing", toDriverId: "usr_nothing" }),
};

describe("who sees what", () => {
  it("sends a signed-out visitor to sign-in, remembering the page", async () => {
    expect(goesTo(await visit("/members"))).toBe("/sign-in?redirect=%2Fmembers");
    expect(goesTo(await visit("/drivers"))).toBe("/sign-in?redirect=%2Fdrivers");
    expect(goesTo(await visit("/deliveries"))).toBe("/sign-in?redirect=%2Fdeliveries");
  });

  it("refuses every console operation when signed out", async () => {
    const stranger = new Headers({ origin: ORIGIN });
    for (const [name, run] of Object.entries(everyOp)) await expect(run(stranger), name).rejects.toThrow(AuthError);
    expect(await loadShell(env, stranger)).toBeNull();
  });

  it("lands a driver on no-access and refuses every console operation", async () => {
    const { organizationId } = await org("drv");
    const driver = await join(organizationId, "rider@drv.example", "driver");
    for (const [name, run] of Object.entries(everyOp)) await expect(run(driver.headers), name).rejects.toThrow(ForbiddenError);
    expect(goesTo(await visit("/drivers", driver.headers))).toBe("/");
    expect(goesTo(await visit("/", driver.headers))).toBe("/no-access");
    const page = await visit("/no-access", driver.headers);
    expect(page.status).toBe(200);
    expect(await page.text()).toContain("Your route page is coming soon.");
  });

  it("lists Plan for owner, admin and dispatcher, and lets each of them through every plan door", async () => {
    for (const role of ["owner", "admin", "dispatcher"] as const) expect(pagesFor([role]).map((p) => p.to)).toContain("/plan");
    expect(pagesFor(["driver"]).map((p) => p.to)).not.toContain("/plan");
    const { organizationId, owner } = await org("planacc");
    const who = [owner, await join(organizationId, "admin@planacc.example", "admin"), await join(organizationId, "plan@planacc.example", "dispatcher")];
    for (const person of who) {
      const page = await ops.planPage(env, person.headers, { date: todayIn(null) });
      expect(page).toMatchObject({ plan: null, configured: true });
      for (const run of [everyOp.planOp, everyOp.moveStopOp, everyOp.publishOp, everyOp.placeOp]) await expect(run(person.headers)).rejects.not.toThrow(ForbiddenError);
    }
  });

  it("lists Settings for owner and admin only", () => {
    for (const role of ["owner", "admin"] as const) expect(pagesFor([role]).map((p) => p.to)).toContain("/settings");
    for (const role of ["dispatcher", "driver"] as const) expect(pagesFor([role]).map((p) => p.to)).not.toContain("/settings");
  });

  it("shows a dispatcher Drivers but not Members or API keys", async () => {
    const { organizationId } = await org("disp");
    const dispatcher = await join(organizationId, "plan@disp.example", "dispatcher");
    expect(pagesFor(["dispatcher"]).map((p) => p.to)).toEqual(["/dashboard", "/deliveries", "/plan", "/drivers"]);
    expect(goesTo(await visit("/", dispatcher.headers))).toBe("/dashboard");
    expect(goesTo(await visit("/settings", dispatcher.headers))).toBe("/");
    expect(goesTo(await visit("/settings/members", dispatcher.headers))).toBe("/");
    expect(goesTo(await visit("/api-keys", dispatcher.headers))).toBe("/");
    const page = await visit("/drivers", dispatcher.headers);
    expect(page.status).toBe(200);
    const html = await page.text();
    expect(html).toContain('href="/drivers"');
    expect(html).not.toContain('href="/settings/members"');
    expect(html).not.toContain('href="/api-keys"');
    expect(html).not.toContain(">Add driver<");
    expect(html).toContain(">Add drivers without a login<");
    await expect(ops.membersPage(env, dispatcher.headers)).rejects.toThrow(ForbiddenError);
    await expect(ops.apiKeysPage(env, dispatcher.headers)).rejects.toThrow(ForbiddenError);
    await expect(ops.fieldSettingsPage(env, dispatcher.headers)).rejects.toThrow(ForbiddenError);
    await expect(ops.saveFields(env, dispatcher.headers, DEFAULT_FIELD_SETTINGS)).rejects.toThrow(ForbiddenError);
    await expect(ops.retentionPage(env, dispatcher.headers)).rejects.toThrow(ForbiddenError);
    await expect(ops.saveRetentionDays(env, dispatcher.headers, { days: 90 })).rejects.toThrow(ForbiddenError);
    await expect(ops.countExpiredPage(env, dispatcher.headers, { days: 90 })).rejects.toThrow(ForbiddenError);
  });

  it("lands an owner on the dashboard", async () => {
    const { owner } = await org("dash");
    expect(goesTo(await visit("/", owner.headers))).toBe("/dashboard");
    const page = await visit("/dashboard", owner.headers);
    expect(page.status).toBe(200);
    const html = await page.text();
    for (const text of ["Today", "Getting started", "Recent activity"]) expect(html).toContain(text);
    const { organizationId } = await org("dashd");
    const dispatcher = await join(organizationId, "plan@dashd.example", "dispatcher");
    const dispatcherHtml = await (await visit("/dashboard", dispatcher.headers)).text();
    expect(dispatcherHtml).toContain("Today");
    expect(dispatcherHtml).not.toContain("Recent activity");
  });

  it("keeps app names and people out of a dispatcher's dashboard", async () => {
    const { organizationId, owner } = await org("leak");
    await ops.createKey(env, owner.headers, { name: "Secret app" });
    // A person's action is the only audit line that names a person; the test user's name is their email.
    await ops.saveFields(env, owner.headers, { ...DEFAULT_FIELD_SETTINGS, builtIn: { ...DEFAULT_FIELD_SETTINGS.builtIn, phone: "required" } });
    const dispatcher = await join(organizationId, "plan@leak.example", "dispatcher");
    const html = await (await visit("/dashboard", dispatcher.headers)).text();
    for (const [to, label] of [["/deliveries", "Deliveries today"], ["/drivers", "Drivers on shift"], ["/deliveries\\?pin=pending", "Addresses being looked up"]])
      expect(html).toMatch(new RegExp(`<a [^>]*href="${to}"[^>]*>${label}</a>`));
    expect(html).toContain("Today");
    for (const hidden of ["Secret app", "owner@leak.example"]) expect(html).not.toContain(hidden);
    const ownerHtml = await (await visit("/dashboard", owner.headers)).text();
    expect(ownerHtml).toContain("Secret app");
    expect(ownerHtml).toContain("owner@leak.example changed the delivery fields");
  });

  it("sends a driver who opens the dashboard to no-access", async () => {
    const { organizationId } = await org("drvdash");
    const driver = await join(organizationId, "rider@drvdash.example", "driver");
    expect(goesTo(await visit("/dashboard", driver.headers))).toBe("/");
    expect(goesTo(await visit("/", driver.headers))).toBe("/no-access");
  });

  it("shows an owner recent activity and addresses that could not be found", async () => {
    const { organizationId, owner } = await org("dashfull");
    const key = await ops.createKey(env, owner.headers, { name: "Shop app" });
    const address = { line: "77 Hidden Lane", city: "Toronto" };
    // Freeze the clock so "today" cannot roll over between the write and the page.
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(Date.now());
    const sent = deliverySchema.parse({ externalId: "d1", date: todayIn(null), revision: 1, name: "Zelda Quill", address, serviceMinutes: 3 });
    const stub = orgFor(env, organizationId);
    await stub.putDeliveries(organizationId, [sent], { kind: "key", id: key.id }, "api");
    const quiet = await (await visit("/dashboard", owner.headers)).text();
    expect(quiet).toContain("Shop app received 1 delivery");
    expect(quiet).not.toContain("could not be found");
    expect(quiet).not.toContain('href="/deliveries?pin=not_found"');
    await runInDurableObject(stub, (_o, state) => {
      state.storage.sql.exec("UPDATE address_point SET status = 'not_found' WHERE key = ?", addressKey(sent.address));
    });
    // The server render splits "1 address" into text pieces with comment markers between them.
    expect((await (await visit("/dashboard", owner.headers)).text()).replaceAll("<!-- -->", "")).toContain("1 address could not be found");
    expect(await (await visit("/dashboard", owner.headers)).text()).toContain('href="/deliveries?pin=not_found"');
  });

  it("lists a day's deliveries for an owner and a dispatcher", async () => {
    const { organizationId, owner } = await org("dlist");
    const key = await ops.createKey(env, owner.headers, { name: "Shop app" });
    // Freeze the clock so "today" cannot roll over between the write and the page.
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(Date.now());
    const sent = deliverySchema.parse({ externalId: "d1", date: todayIn(null), revision: 1, name: "Ana Test", address: { line: "9 Fair Rd" }, serviceMinutes: 3 });
    await orgFor(env, organizationId).putDeliveries(organizationId, [sent], { kind: "key", id: key.id }, "api");
    const page = await visit("/deliveries", owner.headers);
    expect(page.status).toBe(200);
    expect(await page.text()).toContain("Ana Test");
    const dispatcher = await join(organizationId, "plan@dlist.example", "dispatcher");
    expect(await (await visit("/deliveries", dispatcher.headers)).text()).toContain("Ana Test");
    const driver = await join(organizationId, "rider@dlist.example", "driver");
    expect(goesTo(await visit("/deliveries", driver.headers))).toBe("/");
  });

  it("offers Add delivery to staff and lists a delivery added by hand as By hand", async () => {
    const { organizationId, owner } = await org("dhand");
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(Date.now());
    const dispatcher = await join(organizationId, "plan@dhand.example", "dispatcher");
    await ops.addDeliveryOp(env, dispatcher.headers, { date: todayIn(null), name: "Hand Hana", address: { line: "4 Walk Way" } });
    for (const who of [owner, dispatcher]) {
      const page = await (await visit("/deliveries", who.headers)).text();
      expect(page).toContain("Add delivery");
      const shown = page.replace(/<script[\s\S]*?<\/script>/g, "");
      expect(shown).toContain("Hand Hana");
      expect(shown).toContain("By hand");
    }
    expect(await ops.deliveriesPage(env, owner.headers, { date: todayIn(null) })).toEqual([expect.objectContaining({ name: "Hand Hana", from: "hand" })]);
  });

  it("describes the Not found only filter and keeps the full day otherwise", async () => {
    const { organizationId, owner } = await org("dfilter");
    const key = await ops.createKey(env, owner.headers, { name: "Shop app" });
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(Date.now());
    const send = (externalId: string, name: string, line: string) => deliverySchema.parse({ externalId, date: todayIn(null), revision: 1, name, address: { line }, serviceMinutes: 3 });
    const lost = send("d1", "Lost Larry", "1 Gone Way");
    const stub = orgFor(env, organizationId);
    await stub.putDeliveries(organizationId, [lost, send("d2", "Found Fiona", "2 Easy St")], { kind: "key", id: key.id }, "api");
    await runInDurableObject(stub, (_o, state) => {
      state.storage.sql.exec("UPDATE address_point SET status = 'not_found' WHERE key = ?", addressKey(lost.address));
    });
    // The router's data script also holds every loaded row; only the rendered page shows what the filter hides.
    const shown = async (path: string) => (await (await visit(path, owner.headers)).text()).replace(/<script[\s\S]*?<\/script>/g, "");
    const all = await shown("/deliveries");
    for (const text of ["Lost Larry", "Found Fiona", "2 deliveries"]) expect(all).toContain(text);
    const only = await shown("/deliveries?pin=not_found");
    expect(only).toContain("Lost Larry");
    expect(only).not.toContain("Found Fiona");
    expect(only).toContain("1 of 2 deliveries");
  });

  it("lists another day's deliveries and falls back to today for an impossible date", async () => {
    const { organizationId, owner } = await org("dday");
    const key = await ops.createKey(env, owner.headers, { name: "Shop app" });
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(Date.now());
    const send = (externalId: string, name: string, date: string) => deliverySchema.parse({ externalId, date, revision: 1, name, address: { line: `${name} Rd` }, serviceMinutes: 3 });
    const other = "2020-01-15";
    await orgFor(env, organizationId).putDeliveries(organizationId, [send("d1", "Today Tess", todayIn(null)), send("d2", "Old Olga", other)], { kind: "key", id: key.id }, "api");
    const shown = async (path: string) => (await (await visit(path, owner.headers)).text()).replace(/<script[\s\S]*?<\/script>/g, "");
    const old = await shown(`/deliveries?date=${other}`);
    expect(old).toContain("Old Olga");
    expect(old).not.toContain("Today Tess");
    const bad = await visit("/deliveries?date=2026-02-31", owner.headers);
    expect(bad.status).toBe(200);
    const page = await bad.text();
    expect(page).toContain("Today Tess");
    expect(page).toContain(`on ${formatDay(todayIn(null))} (UTC)`);
  });

  it("refuses a write from another origin", async () => {
    const { owner } = await org("csrf");
    const foreign = new Headers(owner.headers);
    foreign.set("origin", "https://evil.example");
    await expect(ops.createKey(env, foreign, { name: "k" })).rejects.toThrow(ForbiddenError);
    await expect(acceptInviteFor(env, foreign, { invitationId: "inv_x" })).rejects.toThrow(ForbiddenError);
    await expect(switchOrganization(env, foreign, { organizationId: owner.p.organizationId })).rejects.toThrow(ForbiddenError);
  });

  it("keeps someone who uses the console signed in", async () => {
    const { owner } = await org("stay");
    // Two days into a thirty day session, which is due for renewal.
    await securityDb(env)
      .update(session)
      .set({ expiresAt: new Date(Date.now() + 28 * 24 * 60 * 60 * 1000) })
      .where(eq(session.userId, owner.p.userId));
    const res = await visit("/drivers", owner.headers);
    expect(res.status).toBe(200);
    expect(res.headers.getSetCookie().join("\n")).toMatch(/session_token=[^;]+;.*Max-Age=2592000/i);
  });

  it("shows an owner the Add driver button", async () => {
    const { owner } = await org("adddrv");
    expect(await (await visit("/drivers", owner.headers)).text()).toContain(">Add driver<");
  });

  it("ignores a redirect that leaves the site", () => {
    for (const bad of ["https://evil.example", "//evil.example", "/\\evil.example", "/\t/evil.example", "javascript:alert(1)", "%2F%2Fevil.example", "", undefined, 7]) {
      expect(safeRedirect(bad), String(bad)).toBe("/");
    }
    expect(safeRedirect("/invite/inv_1")).toBe("/invite/inv_1");
    expect(safeRedirect("/drivers?x=1")).toBe("/drivers?x=1");
  });
});

describe("what the pages carry", () => {
  it("takes an invited person from sign-in to their invite, then into the organization", async () => {
    const { organizationId, owner } = await org("inv");
    const { id, headers } = await invitee(owner, "new@inv.example", "dispatcher");
    expect(goesTo(await visit("/", headers))).toBe(`/invite/${id}`);
    expect(await invitePage(env, headers, id)).toEqual({ organizationName: "Org inv", role: "dispatcher" });
    await acceptInviteFor(env, headers, { invitationId: id });
    expect((await loadShell(env, headers))?.organization?.id).toBe(organizationId);
    expect(goesTo(await visit("/", headers))).toBe("/dashboard");
  });

  it("shows an invite only to the person it was sent to", async () => {
    const { owner } = await org("other");
    const { id } = await invitee(owner, "mine@other.example", "admin");
    expect(await invitePage(env, owner.headers, id)).toBeNull();
    const signedOut = await visit(`/invite/${id}`);
    expect(signedOut.status).toBe(200);
    expect(await signedOut.text()).not.toContain("Org other");
  });

  it("lists only its own organization's people, drivers and keys, and no key secret", async () => {
    const a = await org("mine-a");
    const b = await org("mine-b");
    await join(a.organizationId, "d@mine-a.example", "driver");
    await join(b.organizationId, "d@mine-b.example", "driver");
    const made = await ops.createKey(env, a.owner.headers, { name: "Shop" });
    await createApiKey(env, b.owner.p, { name: "Other shop" });

    const members = await ops.membersPage(env, a.owner.headers);
    expect(members.members.map((m) => m.email).filter((e) => e.endsWith("mine-b.example"))).toEqual([]);
    expect(members.assignable).toEqual(["owner", "admin", "dispatcher", "driver"]);

    // A driver nobody has set up yet still shows, with no profile.
    const roster = await ops.driversPage(env, a.owner.headers);
    expect(roster.drivers).toEqual([expect.objectContaining({ email: "d@mine-a.example", profile: null })]);

    const keys = await ops.apiKeysPage(env, a.owner.headers);
    expect(keys.map((k) => k.name)).toEqual(["Shop"]);
    expect(JSON.stringify(keys)).not.toContain(made.secret);
    expect(Object.keys(keys[0]).sort()).toEqual(["createdAt", "deliveries", "id", "kind", "lastAt", "name", "start"]);
    await ops.revokeKey(env, a.owner.headers, { id: made.id });
    expect(await ops.apiKeysPage(env, a.owner.headers)).toEqual([]);
  });

  it("calls the keys page Connected apps", async () => {
    const { owner } = await org("apps-page");
    await ops.createKey(env, owner.headers, { name: "Shop" });
    const html = await (await visit("/api-keys", owner.headers)).text();
    expect(html).toContain("Connected apps");
    expect(html).toContain("Last delivery received");
  });

  it("offers an admin no way to touch an owner", async () => {
    const { organizationId, owner } = await org("ceil");
    const admin = await join(organizationId, "admin@ceil.example", "admin");
    const page = await ops.membersPage(env, admin.headers);
    expect(page.assignable).toEqual(["admin", "dispatcher", "driver"]);
    expect(page.members.find((m) => m.email === owner.email)?.manageable).toBe(false);
  });

  it("switches only between the person's own organizations", async () => {
    const a = await org("sw-a");
    const b = await org("sw-b");
    await expect(switchOrganization(env, a.owner.headers, { organizationId: b.organizationId })).rejects.toThrow(NotFoundError);
    const both = await join(a.organizationId, "two@sw.example", "driver");
    await createAuth(env).api.addMember({ body: { userId: both.p.userId, organizationId: b.organizationId, role: "admin" } });
    expect((await loadShell(env, both.headers))?.organizations).toHaveLength(2);
    await switchOrganization(env, both.headers, { organizationId: b.organizationId });
    expect((await loadShell(env, both.headers))?.organization?.id).toBe(b.organizationId);
    expect(goesTo(await visit("/", both.headers))).toBe("/dashboard");
  });
});

describe("the sidebar", () => {
  const flat = (groups: ReturnType<typeof menuFor>) => groups.flat().flatMap((i) => i.children ?? [i]);

  it("lists every page once, with Settings as one section", () => {
    const menu = menuFor(["owner"]);
    expect(flat(menu).map((i) => i.to).sort()).toEqual(["/api-keys", "/dashboard", "/deliveries", "/drivers", "/plan", "/settings", "/settings/delivery", "/settings/members", "/settings/roles", "/settings/teams"]);
    expect(menu.flat().filter((i) => i.to === "/settings")).toHaveLength(1);
    const inside = menu.flat().find((i) => i.to === "/settings")!.children!;
    expect(inside.map((i) => i.label)).toEqual(["General", "Members", "Teams", "Roles", "Delivery"]);
    // A team has its own page under Teams; an exact item would drop the sidebar back to the main menu there.
    expect(inside.find((i) => i.to === "/settings/teams")!.exact).toBeFalsy();
  });

  it("has no setup group for a dispatcher", () => {
    expect(menuFor(["dispatcher"])).toHaveLength(1);
  });
});

describe("a driver's one page", () => {
  it("opens the account page and nothing else", async () => {
    const { organizationId } = await org("driver-account");
    const driver = await join(organizationId, "d@driver-account.example", "driver");
    expect((await visit("/account", driver.headers)).status).toBe(200);
    for (const path of ["/dashboard", "/settings", "/settings/members", "/settings/roles"]) expect(goesTo(await visit(path, driver.headers)), path).toBe("/");
  });
});

describe("a team's page", () => {
  it("opens for an owner and not for a dispatcher", async () => {
    const { organizationId, owner } = await org("team-page");
    const dispatcher = await join(organizationId, "x@team-page.example", "dispatcher");
    expect((await visit("/settings/teams/any-id", owner.headers)).status).toBe(200);
    expect(goesTo(await visit("/settings/teams/any-id", dispatcher.headers))).toBe("/");
  });
});
