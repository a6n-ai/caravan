import { createServerFn } from "@tanstack/react-start";
import { getRequestHeaders } from "@tanstack/react-start/server";
import { env } from "cloudflare:workers";
import { z } from "zod";
import { run } from "./boundary";
import { acceptInviteFor, invitePage, loadShell, switchOrganization } from "./session-ops";

const invitation = z.object({ invitationId: z.string().min(1).max(64) });

export const getShell = createServerFn({ method: "GET" }).handler(() => run(() => loadShell(env, getRequestHeaders())));

export const getInvite = createServerFn({ method: "GET" })
  .validator(invitation)
  .handler(({ data }) => run(() => invitePage(env, getRequestHeaders(), data.invitationId)));

export const acceptInviteFn = createServerFn({ method: "POST" })
  .validator(invitation)
  .handler(({ data }) => run(() => acceptInviteFor(env, getRequestHeaders(), data)));

export const switchOrganizationFn = createServerFn({ method: "POST" })
  .validator(z.object({ organizationId: z.string().min(1).max(64) }))
  .handler(({ data }) => run(() => switchOrganization(env, getRequestHeaders(), data)));
