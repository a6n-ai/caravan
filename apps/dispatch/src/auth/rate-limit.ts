import { sql } from "drizzle-orm";
import { securityDb } from "../db/security/client";
import { rateLimit } from "../db/security/schema";
import type { Env } from "../env";
import { sha256Hex } from "../shared/hash";
import { newId } from "../shared/ids";

const WINDOW_S = 600;

// Per-network-address limits for better-auth's own limiter. Paths absent here use better-auth's default.
const PATH_MAX = { "/sign-in/email": 10, "/request-password-reset": 5, "/reset-password": 10, "/change-password": 5 } as const;

export const customRules = {
  "/get-session": false as const,
  ...Object.fromEntries(Object.entries(PATH_MAX).map(([path, max]) => [path, { window: WINDOW_S, max }])),
};

// These also count per email address, so changing network address cannot mail-bomb or guess against one person.
// A known browser counts under its own device id instead, with the same limit.
const EMAIL_SCOPE: Partial<Record<string, string>> = { "/sign-in/email": "pw-email", "/request-password-reset": "reset-email" };

// One upsert keeps the count race-free. Resolves true for paths with no per-email cap.
export async function emailWithinCap(env: Env, path: string, email: string, device: string | null = null): Promise<boolean> {
  const scope = EMAIL_SCOPE[path];
  if (!scope) return true;
  const now = Date.now();
  const key = device ? `pw-device:${device}` : `${scope}:${await sha256Hex(email)}`;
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
  return row.count <= PATH_MAX[path as keyof typeof PATH_MAX];
}
