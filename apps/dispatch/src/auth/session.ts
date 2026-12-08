import { AuthError } from "@foundry/commons/errors";
import type { Env } from "../env";
import { createAuth } from "./index";

// Read from the database, not the cookie cache, so a revoked session stops at once.
export async function requireSession(env: Env, headers: Headers) {
  const found = await createAuth(env).api.getSession({ headers, query: { disableCookieCache: true } });
  if (!found) throw new AuthError();
  return {
    userId: found.user.id,
    platformAdmin: found.user.role === "admin",
    activeOrganizationId: found.session.activeOrganizationId ?? null,
    sessionCreatedAt: new Date(found.session.createdAt),
  };
}
