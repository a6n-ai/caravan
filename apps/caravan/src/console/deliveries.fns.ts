import { MAX_BATCH } from "@caravan/sdk";
import { createServerFn } from "@tanstack/react-start";
import { getRequestHeaders } from "@tanstack/react-start/server";
import { env } from "cloudflare:workers";
import { z } from "zod";
import { EXTERNAL_ID_MAX } from "../shared/delivery-fields";
import { run } from "./boundary";
import * as ops from "./ops";

// The date, the pin and the typed delivery are judged in the service, which answers in plain words; here only the shape.
const externalId = z.string().max(EXTERNAL_ID_MAX);
const fixInput = z.union([z.object({ externalId, lat: z.number(), lng: z.number() }), z.object({ externalId, retry: z.literal(true) })]);

export const getDeliveries = createServerFn({ method: "GET" })
  .validator(z.object({ date: z.string().max(32) }))
  .handler(({ data }) => run(() => ops.deliveriesPage(env, getRequestHeaders(), data)));

export const getDeliveryForm = createServerFn({ method: "GET" }).handler(() => run(() => ops.deliveryFormPage(env, getRequestHeaders())));

export const fixAddressFn = createServerFn({ method: "POST" })
  .validator(fixInput)
  .handler(({ data }) => run(() => ops.fixAddressOp(env, getRequestHeaders(), data)));

export const getEditableDeliveryFn = createServerFn({ method: "GET" })
  .validator(z.object({ externalId }))
  .handler(({ data }) => run(() => ops.editableDeliveryPage(env, getRequestHeaders(), data)));

// The id is cut here as well, so one longer than the SDK takes stops before the service.
export const editDeliveryFn = createServerFn({ method: "POST" })
  .validator(z.record(z.string(), z.unknown()).refine((d) => typeof d.externalId !== "string" || d.externalId.length <= EXTERNAL_ID_MAX))
  .handler(({ data }) => run(() => ops.editDeliveryOp(env, getRequestHeaders(), data)));

export const removeDeliveryFn = createServerFn({ method: "POST" })
  .validator(z.object({ externalId }))
  .handler(({ data }) => run(() => ops.removeDeliveryOp(env, getRequestHeaders(), data)));

export const addDeliveryFn = createServerFn({ method: "POST" })
  .validator(z.record(z.string(), z.unknown()))
  .handler(({ data }) => run(() => ops.addDeliveryOp(env, getRequestHeaders(), data)));

// Each row is judged in the service, which answers in plain words; here only the shape.
const importInput = z.object({ rows: z.array(z.object({ row: z.number(), delivery: z.record(z.string(), z.unknown()) })).max(MAX_BATCH) });

export const checkImportFn = createServerFn({ method: "POST" })
  .validator(importInput)
  .handler(({ data }) => run(() => ops.checkImportOp(env, getRequestHeaders(), data)));

export const importDeliveriesFn = createServerFn({ method: "POST" })
  .validator(importInput)
  .handler(({ data }) => run(() => ops.importOp(env, getRequestHeaders(), data)));
