import { createServerFn } from "@tanstack/react-start";
import { getRequestHeaders } from "@tanstack/react-start/server";
import { env } from "cloudflare:workers";
import { z } from "zod";
import { createWorkspace } from "../services/workspaces";
import { REGIONS, SLUG_PATTERN, type Region } from "../shared/workspace";
import { run } from "./boundary";
import * as ops from "./ops";

export const getRoles = createServerFn({ method: "GET" }).handler(() => run(() => ops.rolesPage(env, getRequestHeaders())));

export const getWorkspace = createServerFn({ method: "GET" }).handler(() => run(() => ops.workspacePage(env, getRequestHeaders())));

export const renameWorkspaceFn = createServerFn({ method: "POST" })
  .validator(z.object({ name: z.string().trim().min(1).max(64) }))
  .handler(({ data }) => run(() => ops.renameWorkspace(env, getRequestHeaders(), data)));

export const createWorkspaceFn = createServerFn({ method: "POST" })
  .validator(z.object({ name: z.string().trim().min(1).max(64), slug: z.string().max(48).regex(SLUG_PATTERN), region: z.enum(Object.keys(REGIONS) as [Region, ...Region[]]) }))
  .handler(({ data }) => run(() => createWorkspace(env, getRequestHeaders(), data)));

export const deleteWorkspaceFn = createServerFn({ method: "POST" })
  .validator(z.object({ slug: z.string().min(1).max(64) }))
  .handler(({ data }) => run(() => ops.dropWorkspace(env, getRequestHeaders(), data)));
