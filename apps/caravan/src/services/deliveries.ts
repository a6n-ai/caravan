import { MAX_BATCH, deliveryDateSchema, deliveryRemovalSchema, deliverySchema, type DeliveryResult, type DeliveryView } from "@caravan/sdk";
import { ValidationError } from "@foundry/commons/errors";
import type { z } from "zod";
import { issueText } from "../core/check-delivery";
import type { Actor } from "../do/audit";
import { orgFor } from "../do/client";
import type { Env } from "../env";
import type { KeyPrincipal } from "./principal";

// A key has no role: holding one is the permission, and it reaches only its own organization's store.

type Checked<T> = { ok: true; value: T } | { ok: false; error: string };

const bySchema =
  <S extends z.ZodType>(schema: S) =>
  (item: unknown): Checked<z.output<S>> => {
    const parsed = schema.safeParse(item);
    return parsed.success ? { ok: true, value: parsed.data } : { ok: false, error: issueText(parsed.error.issues[0]) };
  };

/** Each item is checked on its own, so one bad delivery never holds back the rest. */
async function each<T>(input: unknown, check: (item: unknown) => Checked<T>, apply: (valid: T[]) => Promise<DeliveryResult[]>): Promise<DeliveryResult[]> {
  if (!Array.isArray(input)) throw new ValidationError("Send the deliveries as a list");
  if (input.length > MAX_BATCH) throw new ValidationError(`At most ${MAX_BATCH} deliveries at a time`);
  const results: DeliveryResult[] = [];
  const valid: T[] = [];
  const at: number[] = [];
  input.forEach((item, i) => {
    const checked = check(item);
    if (checked.ok) {
      valid.push(checked.value);
      at.push(i);
    } else {
      const id = (item as { externalId?: unknown } | null)?.externalId;
      results[i] = { externalId: typeof id === "string" ? id : "", result: "invalid", error: checked.error };
    }
  });
  if (valid.length) (await apply(valid)).forEach((result, j) => (results[at[j]] = result));
  return results;
}

const actorOf = (key: KeyPrincipal): Actor => ({ kind: "key", id: key.keyId });

export const putDeliveries = (env: Env, key: KeyPrincipal, input: unknown): Promise<DeliveryResult[]> =>
  each(input, bySchema(deliverySchema), (items) => orgFor(env, key.organizationId).putDeliveries(key.organizationId, items, actorOf(key), "api"));

export const removeDeliveries = (env: Env, key: KeyPrincipal, input: unknown): Promise<DeliveryResult[]> =>
  each(input, bySchema(deliveryRemovalSchema), (removals) => orgFor(env, key.organizationId).removeDeliveries(key.organizationId, removals, actorOf(key), "api"));

export async function listDeliveries(env: Env, key: KeyPrincipal, date: unknown): Promise<DeliveryView[]> {
  const parsed = deliveryDateSchema.safeParse(date);
  if (!parsed.success) throw new ValidationError("Give the date as YYYY-MM-DD");
  return orgFor(env, key.organizationId).listDeliveries(key.organizationId, parsed.data);
}
