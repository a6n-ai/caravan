import { betterAuth } from "better-auth";
import { drizzleAdapter } from "better-auth/adapters/drizzle";
import { APIError, createAuthMiddleware } from "better-auth/api";
import { admin } from "better-auth/plugins/admin";
import { organization as organizationPlugin } from "better-auth/plugins/organization";
import { waitUntil } from "cloudflare:workers";
import { eq } from "drizzle-orm";
import { securityDb } from "../db/security/client";
import * as schema from "../db/security/schema";
import type { Env } from "../env";
import { newId } from "../shared/ids";
import { organizationHooks } from "./hooks/org";
import { deviceFor, issuePass, KNOWN_COOKIE, knownCookieOptions } from "./known-device";
import { pickMailer } from "./mailers";
import { orgAc, orgRoles } from "./permissions";
import { customRules, emailWithinCap } from "./rate-limit";

const ID_PREFIX: Record<string, string> = {
  user: "usr",
  session: "ses",
  account: "acc",
  verification: "vrf",
  organization: "org",
  member: "mbr",
  invitation: "inv",
  team: "tea",
  teamMember: "tmm",
  rateLimit: "rtl",
  apikey: "key",
};

const DAY_S = 24 * 60 * 60;

export function createAuth(env: Env) {
  if (!env.BETTER_AUTH_SECRET || !env.BETTER_AUTH_URL) throw new Error("BETTER_AUTH_SECRET and BETTER_AUTH_URL are required");
  const { user, session, account, verification, organization, member, invitation, team, teamMember, rateLimit, apiKey } = schema;
  const secure = env.BETTER_AUTH_URL.startsWith("https://");
  // createAuth runs once per request, so this only ever names the person this request reset.
  let resetEmail = "";

  return betterAuth({
    secret: env.BETTER_AUTH_SECRET,
    baseURL: env.BETTER_AUTH_URL,
    trustedOrigins: [env.BETTER_AUTH_URL],
    database: drizzleAdapter(securityDb(env), {
      provider: "sqlite",
      schema: { user, session, account, verification, organization, member, invitation, team, teamMember, rateLimit, apikey: apiKey },
    }),
    emailAndPassword: {
      enabled: true,
      // Invite-only: a password never creates a person. The first one is set from a reset link.
      disableSignUp: true,
      revokeSessionsOnPasswordReset: true,
      resetPasswordTokenExpiresIn: 3600,
      // Swallowed, so a known address cannot be told apart from an unknown one by a 500.
      sendResetPassword: async ({ user: to, url }) => {
        try {
          await pickMailer(env).reset(to.email, { url });
        } catch (error) {
          console.error(`reset mail failed: ${error instanceof Error ? error.message : "unknown"}`);
        }
      },
      // The link reached the mailbox, which is what verification means; accepting an invitation requires it.
      onPasswordReset: async ({ user: done }) => {
        resetEmail = done.email;
        await securityDb(env).update(user).set({ emailVerified: true }).where(eq(user.id, done.id));
      },
    },
    // Reset links are stored hashed, so a database read does not yield a usable link.
    verification: { storeIdentifier: { default: "plain", overrides: { "reset-password:": "hashed" } } },
    advanced: {
      // Mail is sent after the response, so a known address costs the same time as an unknown one.
      backgroundTasks: { handler: (promise) => waitUntil(promise) },
      useSecureCookies: secure,
      ipAddress: { ipAddressHeaders: ["cf-connecting-ip"] },
      database: { generateId: ({ model }) => newId(ID_PREFIX[model] ?? model) },
    },
    // Workers Rate Limiting cannot express a 600 s window, so sign-in uses the database store.
    rateLimit: { enabled: true, storage: "database", window: 60, max: 100, customRules },
    hooks: {
      before: createAuthMiddleware(async (ctx) => {
        const email = typeof ctx.body?.email === "string" ? ctx.body.email.trim().toLowerCase() : "";
        const pass = ctx.path === "/sign-in/email" && email ? await ctx.getSignedCookie(KNOWN_COOKIE, ctx.context.secret) : null;
        const device = pass ? await deviceFor(env, email, pass) : null;
        if (email && !(await emailWithinCap(env, ctx.path, email, device))) throw new APIError("TOO_MANY_REQUESTS");
        // The reset link always lands on our reset page, whatever the caller asked for.
        if (ctx.path === "/request-password-reset" && ctx.body) ctx.body.redirectTo = "/reset-password";
      }),
      after: createAuthMiddleware(async (ctx) => {
        const proved = ctx.path === "/sign-in/email" ? ctx.context.newSession?.user.email : ctx.path === "/reset-password" ? resetEmail : "";
        const next = proved ? await issuePass(env, proved) : null;
        if (next) await ctx.setSignedCookie(KNOWN_COOKIE, next, ctx.context.secret, knownCookieOptions(secure));
      }),
    },
    session: { expiresIn: 30 * DAY_S, cookieCache: { enabled: true, maxAge: 5 * 60 } },
    plugins: [
      admin(),
      organizationPlugin({
        ac: orgAc,
        roles: orgRoles,
        organizationHooks: organizationHooks(env),
        // Organizations come from the seed only.
        allowUserToCreateOrganization: false,
        teams: { enabled: true, defaultTeam: { enabled: false } },
        // Drivers are members; the default of 100 is too small.
        membershipLimit: 500,
      }),
    ],
  });
}
