import { MAX_BATCH, type Result, type StopInput, type StopRemoval, type StopResult, type StopView } from "./stops";

/** Caravan's `CaravanRpc` entrypoint, for an app's bindings declaration. */
export type CaravanBinding = {
  putStops(apiKey: string, stops: StopInput[]): Promise<Result<StopResult[]>>;
  removeStops(apiKey: string, removals: StopRemoval[]): Promise<Result<StopResult[]>>;
  listStops(apiKey: string, date: string): Promise<Result<StopView[]>>;
};

/** No call throws. Until a result is `ok`, the change has not been accepted and must be sent again. */
export type CaravanClient = {
  putStops(stops: StopInput[]): Promise<Result<StopResult[]>>;
  removeStops(removals: StopRemoval[]): Promise<Result<StopResult[]>>;
  listStops(date: string): Promise<Result<StopView[]>>;
};

export type CaravanOptions = { apiKey: string } & ({ binding: CaravanBinding } | { url: string; fetch?: typeof fetch });

const unreachable = { ok: false as const, status: 0, error: "Could not reach Caravan" };

function overHttp(url: string, fetcher: typeof fetch): CaravanBinding {
  async function call<T>(apiKey: string, method: string, path: string, field: "results" | "stops", stops?: unknown): Promise<Result<T>> {
    let res: Response;
    try {
      res = await fetcher(`${url.replace(/\/+$/, "")}/api/v1/${path}`, {
        method,
        headers: { authorization: `Bearer ${apiKey}`, "content-type": "application/json" },
        body: stops === undefined ? undefined : JSON.stringify({ stops }),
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
    putStops: (apiKey, stops) => call(apiKey, "PUT", "stops", "results", stops),
    removeStops: (apiKey, removals) => call(apiKey, "POST", "stops/remove", "results", removals),
    listStops: (apiKey, date) => call(apiKey, "GET", `stops?date=${encodeURIComponent(date)}`, "stops"),
  };
}

export function createCaravanClient(opts: CaravanOptions): CaravanClient {
  const transport = "binding" in opts ? opts.binding : overHttp(opts.url, opts.fetch ?? ((input, init) => fetch(input, init)));

  const safely = <T>(call: () => Promise<Result<T>>): Promise<Result<T>> => call().catch(() => unreachable);

  // A part that fails ends the call; sending the whole list again is safe, as repeats change nothing.
  async function inParts<I>(items: I[], send: (part: I[]) => Promise<Result<StopResult[]>>): Promise<Result<StopResult[]>> {
    const data: StopResult[] = [];
    for (let i = 0; i < items.length; i += MAX_BATCH) {
      const res = await safely(() => send(items.slice(i, i + MAX_BATCH)));
      if (!res.ok) return res;
      data.push(...res.data);
    }
    return { ok: true, data };
  }

  return {
    putStops: (stops) => inParts(stops, (part) => transport.putStops(opts.apiKey, part)),
    removeStops: (removals) => inParts(removals, (part) => transport.removeStops(opts.apiKey, part)),
    listStops: (date) => safely(() => transport.listStops(opts.apiKey, date)),
  };
}
