import { APIError, type createAuthMiddleware } from "better-auth/api";
import type { Env } from "../../env";
import { deviceFor, KNOWN_COOKIE } from "../known-device";
import { emailWithinCap } from "../rate-limit";

type HookCtx = Parameters<Parameters<typeof createAuthMiddleware>[0]>[0];

// The only auth routes the screens call, as better-auth names them. Everything else is closed to the web: people,
// organizations and keys change through services/, which apply the role rules. Server calls carry no request.
const OPEN_TO_THE_WEB = new Set(["/sign-in/email", "/sign-out", "/request-password-reset", "/reset-password", "/reset-password/:token"]);

export async function guardRequest(env: Env, ctx: HookCtx): Promise<void> {
  if (ctx.request && !OPEN_TO_THE_WEB.has(ctx.path)) throw new APIError("NOT_FOUND");

  const email = typeof ctx.body?.email === "string" ? ctx.body.email.trim().toLowerCase() : "";
  const pass = ctx.path === "/sign-in/email" && email ? await ctx.getSignedCookie(KNOWN_COOKIE, ctx.context.secret) : null;
  const device = pass ? await deviceFor(env, email, pass) : null;
  if (email && !(await emailWithinCap(env, ctx.path, email, device))) throw new APIError("TOO_MANY_REQUESTS");
  // The reset link always lands on our reset page, whatever the caller asked for.
  if (ctx.path === "/request-password-reset" && ctx.body) ctx.body.redirectTo = "/reset-password";
}
