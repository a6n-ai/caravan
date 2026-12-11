import type { RouteView } from "./routes";
import { MAX_BATCH, type Result, type DeliveryInput, type DeliveryRemoval, type DeliveryResult, type DeliveryView } from "./deliveries";

/** Caravan's `CaravanRpc` entrypoint, for an app's bindings declaration. */
export type CaravanBinding = {
  putDeliveries(apiKey: string, deliveries: DeliveryInput[]): Promise<Result<DeliveryResult[]>>;
  removeDeliveries(apiKey: string, removals: DeliveryRemoval[]): Promise<Result<DeliveryResult[]>>;
  listDeliveries(apiKey: string, date: string): Promise<Result<DeliveryView[]>>;
  listRoutes(apiKey: string, date: string): Promise<Result<RouteView>>;
  getSchema(apiKey: string): Promise<Result<DeliveryJsonSchema>>;
};

/** No call throws. Until a result is `ok`, the change has not been accepted and must be sent again. */
export type CaravanClient = {
  putDeliveries(deliveries: DeliveryInput[]): Promise<Result<DeliveryResult[]>>;
  removeDeliveries(removals: DeliveryRemoval[]): Promise<Result<DeliveryResult[]>>;
  listDeliveries(date: string): Promise<Result<DeliveryView[]>>;
  /** The day's routes once published; an unpublished or unplanned day answers `published: false` and no routes. */
  listRoutes(date: string): Promise<Result<RouteView>>;
  /** The JSON Schema of a delivery for this organization, and the version of its fields it describes. */
  getSchema(): Promise<Result<DeliveryJsonSchema>>;
};

export type DeliveryJsonSchema = { version: number; schema: object };

export type CaravanOptions = { apiKey: string } & ({ binding: CaravanBinding } | { url: string; fetch?: typeof fetch });

const unreachable = { ok: false as const, status: 0, error: "Could not reach Caravan" };

function overHttp(url: string, fetcher: typeof fetch): CaravanBinding {
  async function call<T>(apiKey: string, method: string, path: string, accept: (body: Record<string, unknown>) => T | undefined, deliveries?: unknown): Promise<Result<T>> {
    let res: Response;
    try {
      res = await fetcher(`${url.replace(/\/+$/, "")}/api/v1/${path}`, {
        method,
        headers: { authorization: `Bearer ${apiKey}`, "content-type": "application/json" },
        body: deliveries === undefined ? undefined : JSON.stringify({ deliveries }),
      });
    } catch {
      return unreachable;
    }
    const body = (await res.json().catch(() => null)) as Record<string, unknown> | null;
    // A 200 from something else on the way (a block page, a wrong address) is not an acceptance.
    const data = res.ok && body ? accept(body) : undefined;
    if (data !== undefined) return { ok: true, data };
    return { ok: false, status: res.status, error: typeof body?.error === "string" ? body.error : "Unexpected answer from Caravan" };
  }
  const listed = <T>(field: string) => (body: Record<string, unknown>) => (Array.isArray(body[field]) ? (body[field] as T) : undefined);
  const schema = (body: Record<string, unknown>) =>
    typeof body.version === "number" && typeof body.schema === "object" && body.schema !== null ? { version: body.version, schema: body.schema } : undefined;
  const routes = (body: Record<string, unknown>) =>
    typeof body.date === "string" && typeof body.published === "boolean" && Array.isArray(body.routes) ? (body as RouteView) : undefined;
  return {
    putDeliveries: (apiKey, deliveries) => call(apiKey, "PUT", "deliveries", listed<DeliveryResult[]>("results"), deliveries),
    removeDeliveries: (apiKey, removals) => call(apiKey, "POST", "deliveries/remove", listed<DeliveryResult[]>("results"), removals),
    listDeliveries: (apiKey, date) => call(apiKey, "GET", `deliveries?date=${encodeURIComponent(date)}`, listed<DeliveryView[]>("deliveries")),
    listRoutes: (apiKey, date) => call(apiKey, "GET", `routes?date=${encodeURIComponent(date)}`, routes),
    getSchema: (apiKey) => call(apiKey, "GET", "schema", schema),
  };
}

export function createCaravanClient(opts: CaravanOptions): CaravanClient {
  const transport = "binding" in opts ? opts.binding : overHttp(opts.url, opts.fetch ?? ((input, init) => fetch(input, init)));

  const safely = <T>(call: () => Promise<Result<T>>): Promise<Result<T>> => call().catch(() => unreachable);

  // A part that fails ends the call; sending the whole list again is safe, as repeats change nothing.
  async function inParts<I>(items: I[], send: (part: I[]) => Promise<Result<DeliveryResult[]>>): Promise<Result<DeliveryResult[]>> {
    const data: DeliveryResult[] = [];
    for (let i = 0; i < items.length; i += MAX_BATCH) {
      const res = await safely(() => send(items.slice(i, i + MAX_BATCH)));
      if (!res.ok) return res;
      data.push(...res.data);
    }
    return { ok: true, data };
  }

  return {
    putDeliveries: (deliveries) => inParts(deliveries, (part) => transport.putDeliveries(opts.apiKey, part)),
    removeDeliveries: (removals) => inParts(removals, (part) => transport.removeDeliveries(opts.apiKey, part)),
    listDeliveries: (date) => safely(() => transport.listDeliveries(opts.apiKey, date)),
    listRoutes: (date) => safely(() => transport.listRoutes(opts.apiKey, date)),
    getSchema: () => safely(() => transport.getSchema(opts.apiKey)),
  };
}
