import { createServerFn } from "@tanstack/react-start";
import { getRequestHeaders } from "@tanstack/react-start/server";
import { env } from "cloudflare:workers";
import { z } from "zod";
import { fieldSettingsSchema } from "../shared/delivery-fields";
import { run } from "./boundary";
import * as ops from "./ops";

export const getFieldSettings = createServerFn({ method: "GET" }).handler(() => run(() => ops.fieldSettingsPage(env, getRequestHeaders())));

export const saveFieldSettingsFn = createServerFn({ method: "POST" })
  .validator(fieldSettingsSchema)
  .handler(({ data }) => run(() => ops.saveFields(env, getRequestHeaders(), data)));

// Range checked in the store, which answers in plain words; here only that it is a number.
const daysInput = z.object({ days: z.number() });

export const getRetention = createServerFn({ method: "GET" }).handler(() => run(() => ops.retentionPage(env, getRequestHeaders())));

export const saveRetentionFn = createServerFn({ method: "POST" })
  .validator(daysInput)
  .handler(({ data }) => run(() => ops.saveRetentionDays(env, getRequestHeaders(), data)));

export const countExpiredFn = createServerFn({ method: "POST" })
  .validator(daysInput)
  .handler(({ data }) => run(() => ops.countExpiredPage(env, getRequestHeaders(), data)));
