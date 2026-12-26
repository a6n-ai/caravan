import { apiKey as apiKeyPlugin } from "@better-auth/api-key";
import { betterAuth } from "better-auth";
import { drizzleAdapter } from "better-auth/adapters/drizzle";
import { createAuthMiddleware } from "better-auth/api";
import { admin } from "better-auth/plugins/admin";
import { organization as organizationPlugin } from "better-auth/plugins/organization";
import { tanstackStartCookies } from "better-auth/tanstack-start";
import { waitUntil } from "cloudflare:workers";
import { eq } from "drizzle-orm";
import { securityDb } from "../db/security/client";
import * as schema from "../db/security/schema";
import type { Env } from "../env";
import { KEY_PREFIX } from "../shared/api-key";
import { newId } from "../shared/ids";
import { organizationHooks } from "./hooks/org";
import { guardRequest } from "./hooks/request-guards";
import { issuePass, KNOWN_COOKIE, knownCookieOptions } from "./known-device";
import { pickMailer } from "./mailers";
import { orgAc, orgRoles } from "./permissions";
import { customRules } from "./rate-limit";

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

export const inviteUrl = (env: Env, id: string) => `${env.BETTER_AUTH_URL}/invite/${id}`;

/** `onInviteMail` receives whether the invite mail went out; it is sent after the response, so nothing else can tell. */
export function createAuth(env: Env, onInviteMail?: (sent: Promise<boolean>) => void) {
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
          console.error(`reset mail failed: ${error instanceof Error ? error.name : "unknown"}`);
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
      before: createAuthMiddleware((ctx) => guardRequest(env, ctx)),
      after: createAuthMiddleware(async (ctx) => {
        const proved = ctx.path === "/sign-in/email" ? ctx.context.newSession?.user.email : ctx.path === "/reset-password" ? resetEmail : "";
        // Best effort: the person has already signed in, so a failure here must not turn that into an error.
        try {
          const next = proved ? await issuePass(env, proved) : null;
          if (next) await ctx.setSignedCookie(KNOWN_COOKIE, next, ctx.context.secret, knownCookieOptions(secure));
        } catch (error) {
          console.error(`remember browser failed: ${error instanceof Error ? error.name : "unknown"}`);
        }
      }),
    },
    // A new session starts in the person's oldest organization, so there is no "no organization chosen" state.
    databaseHooks: {
      session: {
        create: {
          before: async (created) => {
            const [first] = await securityDb(env)
              .select({ id: member.organizationId })
              .from(member)
              .where(eq(member.userId, created.userId))
              .orderBy(member.createdAt)
              .limit(1);
            return { data: { ...created, activeOrganizationId: first?.id ?? null } };
          },
        },
      },
    },
    session: { expiresIn: 30 * DAY_S },
    plugins: [
      admin(),
      // Organization-owned; checked against the database on every call, so revoking is immediate.
      apiKeyPlugin({ references: "organization", defaultPrefix: KEY_PREFIX, rateLimit: { enabled: false } }),
      organizationPlugin({
        ac: orgAc,
        roles: orgRoles,
        organizationHooks: organizationHooks(env),
        // Organizations come from the seed only.
        allowUserToCreateOrganization: false,
        teams: { enabled: true, defaultTeam: { enabled: false } },
        requireEmailVerificationOnInvitation: true,
        sendInvitationEmail: ({ id, email, role, organization: to }) => {
          const sent = (async () => {
            try {
              await pickMailer(env).invite(email, { url: inviteUrl(env, id), orgName: to.name, role });
              return true;
            } catch (error) {
              console.error(`invite mail failed: ${error instanceof Error ? error.name : "unknown"}`);
              return false;
            }
          })();
          onInviteMail?.(sent);
          return sent.then(() => undefined);
        },
        // Drivers are members; the default of 100 is too small.
        membershipLimit: 500,
      }),
      // Last. Passes cookies set during server calls to the browser, so a session in use is renewed.
      tanstackStartCookies(),
    ],
  });
}
