import { createServerFn } from "@tanstack/react-start";
import { getRequestHeaders } from "@tanstack/react-start/server";
import { env } from "cloudflare:workers";
import { z } from "zod";
import { run } from "./boundary";
import * as ops from "./ops";

export const getRoles = createServerFn({ method: "GET" }).handler(() => run(() => ops.rolesPage(env, getRequestHeaders())));

export const getWorkspace = createServerFn({ method: "GET" }).handler(() => run(() => ops.workspacePage(env, getRequestHeaders())));

export const renameWorkspaceFn = createServerFn({ method: "POST" })
  .validator(z.object({ name: z.string().trim().min(1).max(64) }))
  .handler(({ data }) => run(() => ops.renameWorkspace(env, getRequestHeaders(), data)));
