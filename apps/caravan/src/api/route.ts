import { env as workerEnv } from "cloudflare:workers";
import type { Env } from "../env";
import { asKey } from "../services/key-call";
import type { KeyPrincipal } from "../services/principal";

type KeyHandler = (key: KeyPrincipal, request: Request) => Promise<Response>;

export async function withKey(env: Env, request: Request, handler: KeyHandler): Promise<Response> {
  const secret = /^Bearer\s+(\S+)$/i.exec(request.headers.get("authorization") ?? "")?.[1];
  const result = await asKey(env, secret, (key) => handler(key, request));
  return result.ok ? result.data : Response.json({ error: result.error }, { status: result.status });
}

export const apiRoute =
  (handler: KeyHandler) =>
  ({ request }: { request: Request }) =>
    withKey(workerEnv, request, handler);

/** The `deliveries` of a JSON body; anything unreadable is left for the service to refuse. */
export const deliveriesOf = async (request: Request): Promise<unknown> => ((await request.json().catch(() => null)) as { deliveries?: unknown } | null)?.deliveries;
