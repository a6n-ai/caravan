import { createServerFn } from "@tanstack/react-start";
import { getRequestHeaders } from "@tanstack/react-start/server";
import { env } from "cloudflare:workers";
import { fieldSettingsSchema } from "../shared/delivery-fields";
import { run } from "./boundary";
import * as ops from "./ops";

export const getFieldSettings = createServerFn({ method: "GET" }).handler(() => run(() => ops.fieldSettingsPage(env, getRequestHeaders())));

export const saveFieldSettingsFn = createServerFn({ method: "POST" })
  .validator(fieldSettingsSchema)
  .handler(({ data }) => run(() => ops.saveFields(env, getRequestHeaders(), data)));
