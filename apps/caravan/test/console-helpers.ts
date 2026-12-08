import { env, SELF } from "cloudflare:test";
import { expect } from "vitest";
import { createAuth } from "../src/auth";
import { memoryMail } from "../src/auth/mailers";
import { securityDb } from "../src/db/security/client";
import { account, user } from "../src/db/security/schema";
import { inviteMember } from "../src/services/members";
import type { Principal } from "../src/services/principal";
import { seed } from "../src/services/seed";
import { newId } from "../src/shared/ids";
import type { OrgRole } from "../src/shared/roles";

export const ORIGIN = "http://localhost";
export const BASE = `${ORIGIN}/api/auth`;

// A new client IP per call, so the per-IP limits never trip across tests.
let ipSeq = 0;
export function freshIp(): Record<string, string> {
  ipSeq += 1;
  return { "cf-connecting-ip": `10.0.${Math.floor(ipSeq / 250)}.${(ipSeq % 250) + 1}` };
}

export const post = (path: string, body: unknown, extra: Record<string, string> = {}) =>
  SELF.fetch(`${BASE}${path}`, {
    method: "POST",
    headers: { "content-type": "application/json", origin: ORIGIN, ...freshIp(), ...extra },
    body: JSON.stringify(body),
  });

export async function insertUser(email: string, password?: string): Promise<string> {
  const db = securityDb(env);
  const id = newId("usr");
  await db.insert(user).values({ id, name: email, email });
  if (password) {
    const hash = await (await createAuth(env).$context).password.hash(password);
    await db.insert(account).values({ userId: id, accountId: id, providerId: "credential", password: hash });
  }
  return id;
}

export async function signIn(email: string, password: string): Promise<Headers> {
  const res = await post("/sign-in/email", { email, password });
  expect(res.status).toBe(200);
  const cookie = res.headers
    .getSetCookie()
    .map((c) => c.split(";")[0])
    .join("; ");
  return new Headers({ cookie });
}

export const PASSWORD = ["correct", "horse", "battery", "1"].join("-");
export const mails = (to: string, kind: "invite" | "reset") => memoryMail.filter((m) => m.to === to && m.kind === kind);

export type Person = { p: Principal; headers: Headers; memberId: string; email: string };

export async function cookies(email: string): Promise<Headers> {
  const headers = await signIn(email, PASSWORD);
  headers.set("origin", ORIGIN);
  return headers;
}

export async function join(organizationId: string, email: string, role: OrgRole): Promise<Person> {
  const userId = await insertUser(email, PASSWORD);
  const added = await createAuth(env).api.addMember({ body: { userId, organizationId, role } });
  return { p: { organizationId, userId, roles: [role] }, headers: await cookies(email), memberId: added!.id, email };
}

// An organization with its seeded owner replaced by one who has a password.
export async function org(slug: string) {
  const { organizationId } = await seed(env, { orgName: `Org ${slug}`, slug, ownerEmail: `first@${slug}.example`, ownerName: "First", region: "enam" });
  const owner = await join(organizationId, `owner@${slug}.example`, "owner");
  return { organizationId, owner };
}

// A new person: gets the invite mail, sets a password from a second mail, signs in.
export async function invitee(by: Person, email: string, role: OrgRole) {
  const { id } = await inviteMember(env, by.p, by.headers, { email, role });
  await expect.poll(() => mails(email, "invite")).toHaveLength(1);
  expect(mails(email, "invite")[0].url).toBe(`http://localhost/invite/${id}`);
  await post("/request-password-reset", { email });
  await expect.poll(() => mails(email, "reset")).toHaveLength(1);
  const token = new URL(mails(email, "reset")[0].url).pathname.split("/").pop()!;
  expect((await post("/reset-password", { token, newPassword: PASSWORD })).status).toBe(200);
  return { id, headers: await cookies(email) };
}
