import { createServerFn } from "@tanstack/react-start";
import { getRequestHeaders } from "@tanstack/react-start/server";
import { env } from "cloudflare:workers";
import { z } from "zod";
import { ORG_ROLES } from "../shared/roles";
import { run } from "./boundary";
import * as ops from "./ops";

const id = z.string().min(1).max(64);
const role = z.enum(ORG_ROLES);

export const getMembers = createServerFn({ method: "GET" }).handler(() => run(() => ops.membersPage(env, getRequestHeaders())));

export const inviteFn = createServerFn({ method: "POST" })
  .validator(z.object({ email: z.email().max(254), role }))
  .handler(({ data }) => run(() => ops.invite(env, getRequestHeaders(), data)));

export const cancelInviteFn = createServerFn({ method: "POST" })
  .validator(z.object({ invitationId: id }))
  .handler(({ data }) => run(() => ops.cancelInvitation(env, getRequestHeaders(), data)));

export const setRoleFn = createServerFn({ method: "POST" })
  .validator(z.object({ memberId: id, role }))
  .handler(({ data }) => run(() => ops.setRole(env, getRequestHeaders(), data)));

export const removeMemberFn = createServerFn({ method: "POST" })
  .validator(z.object({ memberId: id }))
  .handler(({ data }) => run(() => ops.remove(env, getRequestHeaders(), data)));
