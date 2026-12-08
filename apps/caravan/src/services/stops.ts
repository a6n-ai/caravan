import { MAX_BATCH, stopDateSchema, stopRemovalSchema, stopSchema, type StopResult, type StopView } from "@caravan/sdk";
import { ValidationError } from "@foundry/commons/errors";
import type { z } from "zod";
import { orgFor } from "../do/client";
import type { Env } from "../env";
import type { KeyPrincipal } from "./principal";

// A key has no role: holding one is the permission, and it reaches only its own organization's store.

/** Each item is checked on its own, so one bad stop never holds back the rest. */
async function each<S extends z.ZodType>(input: unknown, schema: S, apply: (valid: z.output<S>[]) => Promise<StopResult[]>): Promise<StopResult[]> {
  if (!Array.isArray(input)) throw new ValidationError("Send the stops as a list");
  if (input.length > MAX_BATCH) throw new ValidationError(`At most ${MAX_BATCH} stops at a time`);
  const results: StopResult[] = [];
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

export const putStops = (env: Env, key: KeyPrincipal, input: unknown): Promise<StopResult[]> =>
  each(input, stopSchema, (stops) => orgFor(env, key.organizationId).putStops(key.organizationId, stops));

export const removeStops = (env: Env, key: KeyPrincipal, input: unknown): Promise<StopResult[]> =>
  each(input, stopRemovalSchema, (removals) => orgFor(env, key.organizationId).removeStops(key.organizationId, removals));

export async function listStops(env: Env, key: KeyPrincipal, date: unknown): Promise<StopView[]> {
  const parsed = stopDateSchema.safeParse(date);
  if (!parsed.success) throw new ValidationError("Give the date as YYYY-MM-DD");
  return orgFor(env, key.organizationId).listStops(key.organizationId, parsed.data);
}
