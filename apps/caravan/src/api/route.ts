import { AppError } from "@foundry/commons/errors";
import { env as workerEnv } from "cloudflare:workers";
import type { Env } from "../env";
import { resolveApiKey } from "../services/api-keys";
import type { KeyPrincipal } from "../services/principal";

type KeyHandler = (key: KeyPrincipal, request: Request) => Promise<Response>;

const refuse = (status: number, error: string) => Response.json({ error }, { status });

export async function withKey(env: Env, request: Request, handler: KeyHandler): Promise<Response> {
  try {
    const secret = /^Bearer\s+(\S+)$/i.exec(request.headers.get("authorization") ?? "")?.[1];
    const key = secret ? await resolveApiKey(env, secret) : null;
    if (!key) return refuse(401, "A valid API key is required");
    if (!(await env.API_LIMIT.limit({ key: key.keyId })).success) return refuse(429, "Too many requests");
    return await handler(key, request);
  } catch (error) {
    if (error instanceof AppError) return refuse(error.status, error.message);
    // The name only: a database error message carries the query parameters.
    console.error(`api request failed: ${error instanceof Error ? error.name : "unknown"}`);
    return refuse(500, "internal error");
  }
}

export const apiRoute =
  (handler: KeyHandler) =>
  ({ request }: { request: Request }) =>
    withKey(workerEnv, request, handler);
