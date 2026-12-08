import { env, SELF } from "cloudflare:test";
import { expect } from "vitest";
import { createAuth } from "../src/auth";
import { securityDb } from "../src/db/security/client";
import { account, user } from "../src/db/security/schema";
import { newId } from "../src/shared/ids";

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
