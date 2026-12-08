// A browser that has proved who it is (signed in, or set the password from the mail) counts its sign-in attempts
// on its own, so a stranger who fills the shared per-email limit cannot lock its owner out. It is still limited.
import { and, eq } from "drizzle-orm";
import { securityDb } from "../db/security/client";
import { account, user } from "../db/security/schema";
import type { Env } from "../env";
import { sha256Hex } from "../shared/hash";
import { newId } from "../shared/ids";

export const KNOWN_COOKIE = "dispatch.known";

const MAX_AGE_S = 90 * 24 * 60 * 60;

export const knownCookieOptions = (secure: boolean) => ({ httpOnly: true, secure, sameSite: "lax" as const, path: "/api/auth", maxAge: MAX_AGE_S });

// Built from the stored password hash, so changing the password ends every earlier pass.
async function credentialMark(env: Env, email: string): Promise<string | null> {
  const [row] = await securityDb(env)
    .select({ password: account.password })
    .from(account)
    .innerJoin(user, eq(user.id, account.userId))
    .where(and(eq(user.email, email), eq(account.providerId, "credential")));
  return row?.password ? sha256Hex(`${email} ${row.password}`) : null;
}

/** The cookie value. The caller signs it. */
export async function issuePass(env: Env, email: string, now = Date.now()): Promise<string | null> {
  const mark = await credentialMark(env, email);
  return mark && `${mark}.${now}.${newId("dev")}`;
}

/** The device named by an already signature-checked pass, or null if it is not this person's current one. */
export async function deviceFor(env: Env, email: string, pass: string, now = Date.now()): Promise<string | null> {
  const [mark, issued, device] = pass.split(".");
  if (!device || !(now - Number(issued) < MAX_AGE_S * 1000)) return null;
  return mark === (await credentialMark(env, email)) ? device : null;
}
