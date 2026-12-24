import { sql } from "drizzle-orm";
import { securityDb } from "../db/security/client";
import { rateLimit } from "../db/security/schema";
import type { Env } from "../env";
import { sha256Hex } from "../shared/hash";
import { newId } from "../shared/ids";

const WINDOW_S = 600;

// Per network address, for better-auth's own limiter. High, because a whole team often shares one address: an office,
// a depot, a mobile carrier. The per-email limits below are what protect one person.
const PER_ADDRESS = { "/sign-in/email": 100, "/request-password-reset": 50, "/reset-password": 50 } as const;

export const customRules = Object.fromEntries(Object.entries(PER_ADDRESS).map(([path, max]) => [path, { window: WINDOW_S, max }]));

// Per email address, so changing network address cannot mail-bomb or guess against one person.
// A known browser counts under its own device id instead, with the same limit.
const PER_EMAIL: Partial<Record<string, { scope: string; max: number }>> = {
  "/sign-in/email": { scope: "pw-email", max: 10 },
  "/request-password-reset": { scope: "reset-email", max: 5 },
};

// All known browsers of one person together may try this many times the shared limit, so collecting passes buys nothing.
const KNOWN_CEILING = 3;

// One upsert keeps the count race-free.
async function count(env: Env, key: string): Promise<number> {
  const now = Date.now();
  const expired = sql`${rateLimit.lastRequest} < ${now - WINDOW_S * 1000}`;
  const [row] = await securityDb(env)
    .insert(rateLimit)
    .values({ id: newId("rtl"), key, count: 1, lastRequest: now })
    .onConflictDoUpdate({
      target: rateLimit.key,
      set: {
        count: sql`CASE WHEN ${expired} THEN 1 ELSE ${rateLimit.count} + 1 END`,
        lastRequest: sql`CASE WHEN ${expired} THEN ${now} ELSE ${rateLimit.lastRequest} END`,
      },
    })
    .returning({ count: rateLimit.count });
  return row.count;
}

// Resolves true for paths with no per-email cap.
export async function emailWithinCap(env: Env, path: string, email: string, device: string | null = null): Promise<boolean> {
  const limit = PER_EMAIL[path];
  if (!limit) return true;
  const { scope, max } = limit;
  const who = await sha256Hex(email);
  if (!device) return (await count(env, `${scope}:${who}`)) <= max;
  // The device count first: a device over its own limit does not spend any of the shared ceiling.
  return (await count(env, `${scope}-device:${device}`)) <= max && (await count(env, `${scope}-known:${who}`)) <= max * KNOWN_CEILING;
}

// A password change from our own server code skips better-auth's limiter, so someone holding an open session
// is capped here.
export const passwordChangeWithinCap = async (env: Env, userId: string) => (await count(env, `pw-change:${userId}`)) <= 5;
