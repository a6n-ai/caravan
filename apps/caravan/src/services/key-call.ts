import type { Result } from "@caravan/sdk";
import { AppError } from "@foundry/commons/errors";
import type { Env } from "../env";
import { resolveApiKey } from "./api-keys";
import type { KeyPrincipal } from "./principal";

const refuse = (status: number, error: string) => ({ ok: false as const, status, error });

/** One call made with an API key, over HTTP or the service binding. Returned, not thrown: an error crossing RPC keeps only its message. */
export async function asKey<T>(env: Env, secret: unknown, run: (key: KeyPrincipal) => Promise<T>): Promise<Result<T>> {
  try {
    const key = typeof secret === "string" && secret ? await resolveApiKey(env, secret) : null;
    if (!key) return refuse(401, "A valid API key is required");
    if (!(await env.API_LIMIT.limit({ key: key.keyId })).success) return refuse(429, "Too many requests");
    return { ok: true, data: await run(key) };
  } catch (error) {
    if (error instanceof AppError) return refuse(error.status, error.message);
    // The name only: a database error message carries the query parameters.
    console.error(`api request failed: ${error instanceof Error ? error.name : "unknown"}`);
    return refuse(500, "internal error");
  }
}
