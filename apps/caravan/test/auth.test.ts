import { env, SELF } from "cloudflare:test";
import { eq } from "drizzle-orm";
import { beforeAll, describe, expect, it, vi } from "vitest";
import { memoryMail, pickMailer } from "../src/auth/mailers";
import { deviceFor, issuePass } from "../src/auth/known-device";
import { requireSession } from "../src/auth/session";
import { securityDb } from "../src/db/security/client";
import { user } from "../src/db/security/schema";
import type { Env } from "../src/env";
import { applyMigrations } from "./migrate";
import { BASE, insertUser, post, signIn } from "./console-helpers";

beforeAll(applyMigrations);

const byEmail = (email: string) => securityDb(env).select().from(user).where(eq(user.email, email));
const mailTo = (email: string) => memoryMail.filter((m) => m.to === email);
// Test-only values, assembled so no scanner reads them as real credentials.
const PASSWORD = ["correct", "horse", "battery", "1"].join("-");

describe("invite-only password sign-in", () => {
  it("refuses sign-up and creates no user", async () => {
    const res = await post("/sign-up/email", { email: "newbie@example.com", password: PASSWORD, name: "New" });
    expect(res.status).toBeGreaterThanOrEqual(400);
    expect(await byEmail("newbie@example.com")).toHaveLength(0);
  });

  it("signs in with a password and gives a session", async () => {
    const id = await insertUser("pw@example.com", PASSWORD);
    const headers = await signIn("pw@example.com", PASSWORD);
    expect((await requireSession(env, headers)).userId).toBe(id);
  });

  it("refuses a request with no session", async () => {
    await expect(requireSession(env, new Headers())).rejects.toMatchObject({ status: 401 });
  });

  it("lets a person with no password set one by mail, and marks the address verified", async () => {
    await insertUser("invitee@example.com");
    const asked = await post("/request-password-reset", { email: "invitee@example.com", redirectTo: "/somewhere-else" });
    expect(asked.status).toBe(200);
    await expect.poll(() => mailTo("invitee@example.com")).toHaveLength(1);

    const url = new URL(mailTo("invitee@example.com")[0].url);
    // The link lands on our reset page, whatever the caller asked for.
    expect(url.searchParams.get("callbackURL")).toBe("/reset-password");
    const token = url.pathname.split("/").pop()!;
    expect((await post("/reset-password", { token, newPassword: PASSWORD })).status).toBe(200);

    expect((await byEmail("invitee@example.com"))[0].emailVerified).toBe(true);
    await signIn("invitee@example.com", PASSWORD);
  });

  it("answers an unknown address like a known one and mails nothing", async () => {
    const res = await post("/request-password-reset", { email: "nobody@example.com" });
    expect(res.status).toBe(200);
    expect(mailTo("nobody@example.com")).toHaveLength(0);
  });

  it("lets a whole team behind one network address set passwords and sign in", async () => {
    const depot = { "cf-connecting-ip": "203.0.113.7" };
    for (let i = 0; i < 12; i++) {
      const email = `depot${i}@example.com`;
      await insertUser(email, PASSWORD);
      expect((await post("/request-password-reset", { email }, depot)).status, `reset mail ${i}`).toBe(200);
      expect((await post("/reset-password", { token: "no-such-token", newPassword: PASSWORD }, depot)).status, `reset ${i}`).not.toBe(429);
      expect((await post("/sign-in/email", { email, password: PASSWORD }, depot)).status, `sign in ${i}`).toBe(200);
    }
  });

  it("still limits what one network address can try", async () => {
    // Empty bodies: the limit counts the request before anything is checked.
    for (const [path, max, ip] of [["/sign-in/email", 100, "203.0.113.8"], ["/request-password-reset", 50, "203.0.113.9"], ["/reset-password", 50, "203.0.113.10"]] as const) {
      const statuses: number[] = [];
      for (let i = 0; i <= max; i++) statuses.push((await post(path, {}, { "cf-connecting-ip": ip })).status);
      expect(statuses.slice(0, max), path).not.toContain(429);
      expect(statuses[max], path).toBe(429);
    }
  });

  it("opens to the web only the routes the screens use", async () => {
    await insertUser("closed@example.com", PASSWORD);
    const signedIn = await post("/sign-in/email", { email: "closed@example.com", password: PASSWORD });
    // No cached copy of the session in the browser, so a revoked one stops at once.
    expect(signedIn.headers.getSetCookie().join()).not.toContain("session_data");
    const cookie = (await signIn("closed@example.com", PASSWORD)).get("cookie")!;
    for (const [path, body] of [["/update-user", { name: "Owner" }], ["/change-password", { currentPassword: PASSWORD, newPassword: `${PASSWORD}2` }], ["/revoke-sessions", {}], ["/update-session", {}]] as const) {
      expect((await post(path, body, { cookie })).status, path).toBe(404);
    }
    for (const path of ["/get-session", "/list-sessions", "/list-accounts"]) {
      expect((await SELF.fetch(`${BASE}${path}`, { headers: { cookie } })).status, path).toBe(404);
    }
    expect((await byEmail("closed@example.com"))[0].name).toBe("closed@example.com");
    expect((await post("/sign-out", {}, { cookie })).status).toBe(200);

    // The link in the mail still opens.
    await post("/request-password-reset", { email: "closed@example.com" });
    await expect.poll(() => mailTo("closed@example.com")).toHaveLength(1);
    const followed = await SELF.fetch(mailTo("closed@example.com")[0].url, { redirect: "manual" });
    expect(followed.headers.get("location")).toContain("/reset-password?token=");
  });

  it("caps reset mail to one person even when the sender keeps changing network address", async () => {
    await insertUser("bombed@example.com");
    const statuses: number[] = [];
    for (let i = 0; i < 6; i++) statuses.push((await post("/request-password-reset", { email: " Bombed@Example.com " })).status);
    expect(statuses.slice(0, 5)).not.toContain(429);
    expect(statuses[5]).toBe(429);
  });
});

describe("a stranger cannot lock someone out", () => {
  const wrong = ["not", "the", "password", "1"].join("-");
  const attempt = (email: string, password: string, cookie = "") => post("/sign-in/email", { email, password }, cookie ? { cookie } : {});
  const cookiesOf = (res: Response) => res.headers.getSetCookie().map((c) => c.split(";")[0]);
  const knownCookie = (res: Response) => cookiesOf(res).find((c) => c.startsWith("caravan.known="))!;
  // Each call comes from a new network address, as an attacker rotating addresses would.
  const fill = async (email: string) => {
    for (let i = 0; i < 11; i++) await attempt(email, wrong);
  };

  it("lets a browser that has signed in before keep signing in", async () => {
    await insertUser("owner@example.com", PASSWORD);
    const known = knownCookie(await attempt("owner@example.com", PASSWORD));
    await fill("owner@example.com");
    expect((await attempt("owner@example.com", PASSWORD)).status).toBe(429);
    expect((await attempt("owner@example.com", PASSWORD, known)).status).toBe(200);
  });

  it("gives that pass only for the same person, and not to a made-up cookie", async () => {
    await insertUser("first@example.com", PASSWORD);
    await insertUser("second@example.com", PASSWORD);
    const known = knownCookie(await attempt("first@example.com", PASSWORD));
    await fill("second@example.com");
    expect((await attempt("second@example.com", PASSWORD, known)).status).toBe(429);
    expect((await attempt("second@example.com", PASSWORD, "caravan.known=forged.signature")).status).toBe(429);
  });

  it("gives the pass to a browser that has just set the password from the mail", async () => {
    await insertUser("fresh@example.com");
    await post("/request-password-reset", { email: "fresh@example.com" });
    await expect.poll(() => mailTo("fresh@example.com")).toHaveLength(1);
    const token = new URL(mailTo("fresh@example.com")[0].url).pathname.split("/").pop()!;
    const known = knownCookie(await post("/reset-password", { token, newPassword: PASSWORD }));
    await fill("fresh@example.com");
    expect((await attempt("fresh@example.com", PASSWORD, known)).status).toBe(200);
  });

  const resetPassword = async (email: string, newPassword: string) => {
    const before = mailTo(email).length;
    await post("/request-password-reset", { email });
    await expect.poll(() => mailTo(email)).toHaveLength(before + 1);
    const token = new URL(mailTo(email)[before].url).pathname.split("/").pop()!;
    expect((await post("/reset-password", { token, newPassword })).status).toBe(200);
  };

  it("still limits a known browser, on its own count", async () => {
    await insertUser("leaked@example.com", PASSWORD);
    const first = knownCookie(await attempt("leaked@example.com", PASSWORD));
    const second = knownCookie(await attempt("leaked@example.com", PASSWORD));
    const statuses: number[] = [];
    for (let i = 0; i < 11; i++) statuses.push((await attempt("leaked@example.com", wrong, first)).status);
    expect(statuses[10]).toBe(429);
    expect((await attempt("leaked@example.com", PASSWORD, second)).status).toBe(200);
  });

  it("gives no extra tries for collecting many passes", async () => {
    await insertUser("many@example.com", PASSWORD);
    const passes: string[] = [];
    for (let i = 0; i < 4; i++) passes.push(knownCookie(await attempt("many@example.com", PASSWORD)));
    for (const pass of passes.slice(0, 3)) {
      for (let i = 0; i < 10; i++) expect((await attempt("many@example.com", wrong, pass)).status).toBe(401);
    }
    expect((await attempt("many@example.com", wrong, passes[3])).status).toBe(429);
  }, 60_000);

  it("ends the pass when the password changes", async () => {
    await insertUser("changed@example.com", PASSWORD);
    const old = knownCookie(await attempt("changed@example.com", PASSWORD));
    const next = `${PASSWORD}-next`;
    await resetPassword("changed@example.com", next);
    await fill("changed@example.com");
    expect((await attempt("changed@example.com", next, old)).status).toBe(429);
  });

  it("ends the pass after ninety days", async () => {
    await insertUser("aged@example.com", PASSWORD);
    const issued = Date.now();
    const pass = (await issuePass(env, "aged@example.com", issued))!;
    const day = 24 * 60 * 60 * 1000;
    expect(await deviceFor(env, "aged@example.com", pass, issued + 89 * day)).toEqual(expect.any(String));
    expect(await deviceFor(env, "aged@example.com", pass, issued + 91 * day)).toBeNull();
  });

  it("gives no pass for a wrong password", async () => {
    await insertUser("careful@example.com", PASSWORD);
    expect(knownCookie(await attempt("careful@example.com", wrong))).toBeUndefined();
  });
});

describe("system mail", () => {
  const relayEnv = (send: Env["RELAY"]["send"]) => ({ ...env, MAILER: "relay", RELAY: { send }, RELAY_API_KEY: ["test", "key"].join("-") }) as Env;
  const url = "https://caravan.a6n.ai/api/auth/reset-password/TOKEN123?callbackURL=%2Freset-password";

  it("sends through Relay as transactional mail with a repeat-safe key", async () => {
    const send = vi.fn(async () => ({}));
    await pickMailer(relayEnv(send)).reset("a@example.com", { url });
    await pickMailer(relayEnv(send)).reset("a@example.com", { url });
    const [apiKey, input] = send.mock.calls[0] as unknown as Parameters<Env["RELAY"]["send"]>;
    expect(apiKey).toBe("test-key");
    expect(input).toMatchObject({ stream: "transactional", to: "a@example.com" });
    expect(input.subject.length).toBeGreaterThan(0);
    expect(input.text).toContain(url);
    expect(input.html).toContain("TOKEN123");
    // The key is stored by Relay, so it must not carry the link's secret.
    expect(input.idempotencyKey).not.toContain("TOKEN123");
    expect(send.mock.calls[1]).toEqual(send.mock.calls[0]);
  });

  it("keeps an organization name from adding markup or mail headers", async () => {
    const send = vi.fn(async () => ({}));
    await pickMailer(relayEnv(send)).invite("a@example.com", { url, orgName: 'Acme <a href="https://evil">x</a>\r\nBcc: b@c.d', role: "driver" });
    const [, input] = send.mock.calls[0] as unknown as Parameters<Env["RELAY"]["send"]>;
    expect(input.html).not.toContain('<a href="https://evil"');
    expect(input.subject).not.toMatch(/[\r\n]/);
  });

  it("never writes the link to the log", async () => {
    const lines: string[] = [];
    for (const level of ["log", "info", "warn", "error"] as const) vi.spyOn(console, level).mockImplementation((...a) => void lines.push(a.join(" ")));
    await pickMailer({ ...env, MAILER: "console" } as Env).reset("person@example.com", { url });
    vi.restoreAllMocks();
    expect(lines.join("\n")).not.toContain("TOKEN123");
    expect(lines.join("\n")).not.toContain("person@example.com");
  });

  it("refuses to start sending when no mailer is chosen", () => {
    expect(() => pickMailer({ ...env, MAILER: undefined } as unknown as Env)).toThrow("mailer");
    expect(() => pickMailer({ ...env, MAILER: "toString" } as unknown as Env)).toThrow("mailer");
  });
});
