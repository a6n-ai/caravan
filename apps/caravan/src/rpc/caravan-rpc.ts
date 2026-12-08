import { WorkerEntrypoint } from "cloudflare:workers";
import type { Env } from "../env";
import { asKey } from "../services/key-call";
import { listStops, putStops, removeStops } from "../services/stops";

/** What an app on this Cloudflare account calls over a service binding. Every method here is public. */
export class CaravanRpc extends WorkerEntrypoint<Env> {
  putStops(apiKey: string, stops: unknown) {
    return asKey(this.env, apiKey, (key) => putStops(this.env, key, stops));
  }

  removeStops(apiKey: string, removals: unknown) {
    return asKey(this.env, apiKey, (key) => removeStops(this.env, key, removals));
  }

  listStops(apiKey: string, date: string) {
    return asKey(this.env, apiKey, (key) => listStops(this.env, key, date));
  }
}
