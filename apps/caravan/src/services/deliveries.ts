import { MAX_BATCH, deliveryDateSchema, deliveryRemovalSchema, deliverySchema, type DeliveryResult, type DeliveryView } from "@caravan/sdk";
import { ValidationError } from "@foundry/commons/errors";
import type { z } from "zod";
import { checkDelivery, issueText, type DeliveryCheck } from "../core/check-delivery";
import { orgFor } from "../do/client";
import type { Env } from "../env";
import { DEFAULT_FIELD_SETTINGS } from "../shared/delivery-fields";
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

// Until the organization's own fields are saved, every organization has the default ones.
const checkSent = (item: unknown): Checked<Extract<DeliveryCheck, { ok: true }>> => {
  const parsed = deliverySchema.safeParse(item);
  if (!parsed.success) return { ok: false, error: issueText(parsed.error.issues[0]) };
  const checked = checkDelivery(parsed.data, DEFAULT_FIELD_SETTINGS);
  return checked.ok ? { ok: true, value: checked } : checked;
};

export const putDeliveries = (env: Env, key: KeyPrincipal, input: unknown): Promise<DeliveryResult[]> =>
  each(input, checkSent, async (checked) => {
    const results = await orgFor(env, key.organizationId).putDeliveries(
      key.organizationId,
      checked.map((c) => c.delivery),
    );
    return results.map((r, i) => (checked[i].ignored.length ? { ...r, ignored: checked[i].ignored } : r));
  });

export const removeDeliveries = (env: Env, key: KeyPrincipal, input: unknown): Promise<DeliveryResult[]> =>
  each(input, bySchema(deliveryRemovalSchema), (removals) => orgFor(env, key.organizationId).removeDeliveries(key.organizationId, removals));

export async function listDeliveries(env: Env, key: KeyPrincipal, date: unknown): Promise<DeliveryView[]> {
  const parsed = deliveryDateSchema.safeParse(date);
  if (!parsed.success) throw new ValidationError("Give the date as YYYY-MM-DD");
  return orgFor(env, key.organizationId).listDeliveries(key.organizationId, parsed.data);
}
