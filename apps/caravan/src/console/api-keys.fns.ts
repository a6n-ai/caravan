import { createServerFn } from "@tanstack/react-start";
import { getRequestHeaders } from "@tanstack/react-start/server";
import { env } from "cloudflare:workers";
import { z } from "zod";
import { run } from "./boundary";
import * as ops from "./ops";

export const getApiKeys = createServerFn({ method: "GET" }).handler(() => run(() => ops.apiKeysPage(env, getRequestHeaders())));

export const createKeyFn = createServerFn({ method: "POST" })
  .validator(z.object({ name: z.string().min(1).max(64) }))
  .handler(({ data }) => run(() => ops.createKey(env, getRequestHeaders(), data)));

export const revokeKeyFn = createServerFn({ method: "POST" })
  .validator(z.object({ id: z.string().min(1).max(64) }))
  .handler(({ data }) => run(() => ops.revokeKey(env, getRequestHeaders(), data)));
