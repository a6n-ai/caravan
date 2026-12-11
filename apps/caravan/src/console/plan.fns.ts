import { deliveryDateSchema } from "@caravan/sdk";
import { createServerFn } from "@tanstack/react-start";
import { getRequestHeaders } from "@tanstack/react-start/server";
import { env } from "cloudflare:workers";
import { z } from "zod";
import { run } from "./boundary";
import * as ops from "./ops";

const date = deliveryDateSchema;
const id = z.string().min(1).max(64);

export const getPlan = createServerFn({ method: "GET" })
  .validator(z.object({ date }))
  .handler(({ data }) => run(() => ops.planPage(env, getRequestHeaders(), data)));

export const planFn = createServerFn({ method: "POST" })
  .validator(z.object({ date, driverIds: z.array(id).max(50), even: z.boolean() }))
  .handler(({ data }) => run(() => ops.planOp(env, getRequestHeaders(), data)));

export const moveStopFn = createServerFn({ method: "POST" })
  .validator(z.object({ date, externalId: id, toDriverId: id, position: z.number().int().min(0).max(1000) }))
  .handler(({ data }) => run(() => ops.moveStopOp(env, getRequestHeaders(), data)));

export const publishFn = createServerFn({ method: "POST" })
  .validator(z.object({ date, anyway: z.boolean() }))
  .handler(({ data }) => run(() => ops.publishOp(env, getRequestHeaders(), data)));

export const placeFn = createServerFn({ method: "POST" })
  .validator(z.object({ date, externalId: id, toDriverId: id }))
  .handler(({ data }) => run(() => ops.placeOp(env, getRequestHeaders(), data)));
