import { MAX_BATCH, deliveryDateSchema, deliveryRemovalSchema, deliverySchema, type DeliveryResult, type DeliveryView } from "@caravan/sdk";
import { ValidationError } from "@foundry/commons/errors";
import type { z } from "zod";
import { orgFor } from "../do/client";
import type { Env } from "../env";
import type { KeyPrincipal } from "./principal";

// A key has no role: holding one is the permission, and it reaches only its own organization's store.

/** Each item is checked on its own, so one bad delivery never holds back the rest. */
async function each<S extends z.ZodType>(input: unknown, schema: S, apply: (valid: z.output<S>[]) => Promise<DeliveryResult[]>): Promise<DeliveryResult[]> {
  if (!Array.isArray(input)) throw new ValidationError("Send the deliveries as a list");
  if (input.length > MAX_BATCH) throw new ValidationError(`At most ${MAX_BATCH} deliveries at a time`);
  const results: DeliveryResult[] = [];
  const valid: z.output<S>[] = [];
  const at: number[] = [];
  input.forEach((item, i) => {
    const parsed = schema.safeParse(item);
    if (parsed.success) {
      valid.push(parsed.data);
      at.push(i);
    } else {
      const issue = parsed.error.issues[0];
      const id = (item as { externalId?: unknown } | null)?.externalId;
      results[i] = { externalId: typeof id === "string" ? id : "", result: "invalid", error: `${issue.path.join(".")}: ${issue.message}` };
    }
  });
  if (valid.length) (await apply(valid)).forEach((result, j) => (results[at[j]] = result));
  return results;
}

export const putDeliveries = (env: Env, key: KeyPrincipal, input: unknown): Promise<DeliveryResult[]> =>
  each(input, deliverySchema, (deliveries) => orgFor(env, key.organizationId).putDeliveries(key.organizationId, deliveries));

export const removeDeliveries = (env: Env, key: KeyPrincipal, input: unknown): Promise<DeliveryResult[]> =>
  each(input, deliveryRemovalSchema, (removals) => orgFor(env, key.organizationId).removeDeliveries(key.organizationId, removals));

export async function listDeliveries(env: Env, key: KeyPrincipal, date: unknown): Promise<DeliveryView[]> {
  const parsed = deliveryDateSchema.safeParse(date);
  if (!parsed.success) throw new ValidationError("Give the date as YYYY-MM-DD");
  return orgFor(env, key.organizationId).listDeliveries(key.organizationId, parsed.data);
}
