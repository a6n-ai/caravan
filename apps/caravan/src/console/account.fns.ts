import { createServerFn } from "@tanstack/react-start";
import { getRequestHeaders } from "@tanstack/react-start/server";
import { env } from "cloudflare:workers";
import { z } from "zod";
import { changeOwnPassword, readAccount, renameSelf, signOutDevice } from "../services/account";
import { run } from "./boundary";

export const getAccount = createServerFn({ method: "GET" }).handler(() => run(() => readAccount(env, getRequestHeaders())));

export const renameSelfFn = createServerFn({ method: "POST" })
  .validator(z.object({ name: z.string().trim().min(1).max(64) }))
  .handler(({ data }) => run(() => renameSelf(env, getRequestHeaders(), data.name)));

export const changePasswordFn = createServerFn({ method: "POST" })
  .validator(z.object({ current: z.string().min(1).max(128), next: z.string().min(8).max(128) }))
  // The returned headers hold the new cookie, so nothing of them goes back to the page.
  .handler(async ({ data }) => {
    await run(() => changeOwnPassword(env, getRequestHeaders(), data));
  });

export const signOutDeviceFn = createServerFn({ method: "POST" })
  .validator(z.object({ sessionId: z.string().min(1).max(64) }))
  .handler(({ data }) => run(() => signOutDevice(env, getRequestHeaders(), data.sessionId)));
