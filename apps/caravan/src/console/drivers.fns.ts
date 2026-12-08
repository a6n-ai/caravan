import { createServerFn } from "@tanstack/react-start";
import { getRequestHeaders } from "@tanstack/react-start/server";
import { env } from "cloudflare:workers";
import { z } from "zod";
import { driverInput } from "../shared/driver";
import { run } from "./boundary";
import * as ops from "./ops";

export const getDrivers = createServerFn({ method: "GET" }).handler(() => run(() => ops.driversPage(env, getRequestHeaders())));

export const saveDriverFn = createServerFn({ method: "POST" })
  .validator(z.object({ userId: z.string().min(1).max(64), profile: driverInput }))
  .handler(({ data }) => run(() => ops.saveProfile(env, getRequestHeaders(), data)));
