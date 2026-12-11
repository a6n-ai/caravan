import { WorkerEntrypoint } from "cloudflare:workers";
import type { Env } from "../env";
import { asKey } from "../services/key-call";
import { readSchema } from "../services/field-settings";
import { listDeliveries, putDeliveries, removeDeliveries } from "../services/deliveries";
import { listRoutes } from "../services/routes-api";

/** What an app on this Cloudflare account calls over a service binding. Every method here is public. */
export class CaravanRpc extends WorkerEntrypoint<Env> {
  putDeliveries(apiKey: string, deliveries: unknown) {
    return asKey(this.env, apiKey, (key) => putDeliveries(this.env, key, deliveries));
  }

  removeDeliveries(apiKey: string, removals: unknown) {
    return asKey(this.env, apiKey, (key) => removeDeliveries(this.env, key, removals));
  }

  listDeliveries(apiKey: string, date: string) {
    return asKey(this.env, apiKey, (key) => listDeliveries(this.env, key, date));
  }

  listRoutes(apiKey: string, date: string) {
    return asKey(this.env, apiKey, (key) => listRoutes(this.env, key, date));
  }

  getSchema(apiKey: string) {
    return asKey(this.env, apiKey, (key) => readSchema(this.env, key));
  }
}
