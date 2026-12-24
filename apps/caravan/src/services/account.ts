import { AppError, AuthError, NotFoundError } from "@foundry/commons/errors";
import { and, desc, eq, gt } from "drizzle-orm";
import { createAuth } from "../auth";
import { passwordChangeWithinCap } from "../auth/rate-limit";
import { assertSameOrigin } from "../auth/session";
import { securityDb } from "../db/security/client";
import { session } from "../db/security/schema";
import type { Env } from "../env";
import type { Account } from "../shared/console";
import { authCall } from "./members";

async function current(env: Env, headers: Headers) {
  const found = await createAuth(env).api.getSession({ headers, query: { disableCookieCache: true } });
  if (!found) throw new AuthError();
  return found;
}

export async function readAccount(env: Env, headers: Headers): Promise<Account> {
  const me = await current(env, headers);
  // Columns are named so that the token, which is the sign-in itself, never leaves the server.
  const devices = await securityDb(env)
    .select({ id: session.id, agent: session.userAgent, lastSeen: session.updatedAt })
    .from(session)
    .where(and(eq(session.userId, me.user.id), gt(session.expiresAt, new Date())))
    .orderBy(desc(session.updatedAt));
  return {
    name: me.user.name,
    email: me.user.email,
    devices: devices.map((d) => ({ id: d.id, agent: d.agent ?? "", lastSeen: d.lastSeen.getTime(), current: d.id === me.session.id })),
  };
}

export async function renameSelf(env: Env, headers: Headers, name: string): Promise<void> {
  assertSameOrigin(env, headers);
  await current(env, headers);
  const trimmed = name.trim();
  if (!trimmed || trimmed.length > 64) throw new AppError("Give a name of up to 64 characters", 400);
  await authCall(() => createAuth(env).api.updateUser({ headers, body: { name: trimmed } }));
}

/** Returns the headers carrying this device's new sign-in cookie; on the web the auth plugin has already set it. */
export async function changeOwnPassword(env: Env, headers: Headers, input: { current: string; next: string }): Promise<Headers> {
  assertSameOrigin(env, headers);
  const me = await current(env, headers);
  if (!(await passwordChangeWithinCap(env, me.user.id))) throw new AppError("Too many tries. Wait ten minutes and try again.", 429);
  // The flag ends every session, this one too, and starts a new one: a copy of the old cookie stops working.
  const changed = await authCall(() =>
    createAuth(env).api.changePassword({ headers, returnHeaders: true, body: { currentPassword: input.current, newPassword: input.next, revokeOtherSessions: true } }),
  );
  // A new session starts in the oldest organization; keep the one this person was working in.
  const { token } = changed.response;
  if (token) await securityDb(env).update(session).set({ activeOrganizationId: me.session.activeOrganizationId }).where(eq(session.token, token));
  return changed.headers;
}

export async function signOutDevice(env: Env, headers: Headers, sessionId: string): Promise<void> {
  assertSameOrigin(env, headers);
  const me = await current(env, headers);
  // Looked up with the person, so one person's id cannot end another's session.
  const [row] = await securityDb(env)
    .select({ token: session.token })
    .from(session)
    .where(and(eq(session.id, sessionId), eq(session.userId, me.user.id)));
  if (!row) throw new NotFoundError();
  await authCall(() => createAuth(env).api.revokeSession({ headers, body: { token: row.token } }));
}
