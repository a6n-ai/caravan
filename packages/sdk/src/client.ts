import { MAX_BATCH, type Result, type DeliveryInput, type DeliveryRemoval, type DeliveryResult, type DeliveryView } from "./deliveries";

/** Caravan's `CaravanRpc` entrypoint, for an app's bindings declaration. */
export type CaravanBinding = {
  putDeliveries(apiKey: string, deliveries: DeliveryInput[]): Promise<Result<DeliveryResult[]>>;
  removeDeliveries(apiKey: string, removals: DeliveryRemoval[]): Promise<Result<DeliveryResult[]>>;
  listDeliveries(apiKey: string, date: string): Promise<Result<DeliveryView[]>>;
};

/** No call throws. Until a result is `ok`, the change has not been accepted and must be sent again. */
export type CaravanClient = {
  putDeliveries(deliveries: DeliveryInput[]): Promise<Result<DeliveryResult[]>>;
  removeDeliveries(removals: DeliveryRemoval[]): Promise<Result<DeliveryResult[]>>;
  listDeliveries(date: string): Promise<Result<DeliveryView[]>>;
};

export type CaravanOptions = { apiKey: string } & ({ binding: CaravanBinding } | { url: string; fetch?: typeof fetch });

const unreachable = { ok: false as const, status: 0, error: "Could not reach Caravan" };

function overHttp(url: string, fetcher: typeof fetch): CaravanBinding {
  async function call<T>(apiKey: string, method: string, path: string, field: "results" | "deliveries", deliveries?: unknown): Promise<Result<T>> {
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
    if (res.ok && Array.isArray(body?.[field])) return { ok: true, data: body[field] as T };
    return { ok: false, status: res.status, error: typeof body?.error === "string" ? body.error : "Unexpected answer from Caravan" };
  }
  return {
    putDeliveries: (apiKey, deliveries) => call(apiKey, "PUT", "deliveries", "results", deliveries),
    removeDeliveries: (apiKey, removals) => call(apiKey, "POST", "deliveries/remove", "results", removals),
    listDeliveries: (apiKey, date) => call(apiKey, "GET", `deliveries?date=${encodeURIComponent(date)}`, "deliveries"),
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
  };
}
