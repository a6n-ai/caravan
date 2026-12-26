import { createServerFn } from "@tanstack/react-start";
import { getRequestHeaders } from "@tanstack/react-start/server";
import { env } from "cloudflare:workers";
import { z } from "zod";
import { run } from "./boundary";
import * as ops from "./ops";

const id = z.string().min(1).max(64);
const name = z.string().trim().min(1).max(64);

export const getTeams = createServerFn({ method: "GET" }).handler(() => run(() => ops.teamsPage(env, getRequestHeaders())));

export const createTeamFn = createServerFn({ method: "POST" })
  .validator(z.object({ name }))
  .handler(({ data }) => run(() => ops.addTeam(env, getRequestHeaders(), data)));

export const renameTeamFn = createServerFn({ method: "POST" })
  .validator(z.object({ teamId: id, name }))
  .handler(({ data }) => run(() => ops.editTeam(env, getRequestHeaders(), data)));

export const removeTeamFn = createServerFn({ method: "POST" })
  .validator(z.object({ teamId: id }))
  .handler(({ data }) => run(() => ops.dropTeam(env, getRequestHeaders(), data)));

export const addTeamMemberFn = createServerFn({ method: "POST" })
  .validator(z.object({ teamId: id, userId: id }))
  .handler(({ data }) => run(() => ops.joinTeam(env, getRequestHeaders(), data)));

export const removeTeamMemberFn = createServerFn({ method: "POST" })
  .validator(z.object({ teamId: id, userId: id }))
  .handler(({ data }) => run(() => ops.leaveTeam(env, getRequestHeaders(), data)));
