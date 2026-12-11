import { DurableObject } from "cloudflare:workers";

const PORT = 8080;
const INACTIVITY_MS = 10 * 60_000;
const READY_WITHIN_MS = 100_000;
const PROBE_EVERY_MS = 200;

const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));
const json = (status: number, body: unknown) => Response.json(body, { status });

export class PlannerContainer extends DurableObject {
  private starting: Promise<boolean> | undefined;

  constructor(ctx: DurableObjectState, env: Cloudflare.Env) {
    super(ctx, env);
    const container = ctx.container;
    // The inactivity timeout and the exit watch do not survive a restart of this object.
    if (container?.running) {
      void ctx.blockConcurrencyWhile(() => container.setInactivityTimeout(INACTIVITY_MS));
      this.watch(container);
    }
  }

  async fetch(request: Request): Promise<Response> {
    const container = this.ctx.container;
    if (!container) return json(500, { error: "no container" });

    // Concurrent cold requests share one start.
    this.starting ??= this.startAndWait(container).finally(() => (this.starting = undefined));
    if (!(await this.starting)) return json(503, { error: "starting" });

    const url = new URL(request.url);
    url.protocol = "http:";
    url.host = "container";
    const forwarded = new Request(url, request);
    forwarded.headers.delete("host");
    try {
      return await container.getTcpPort(PORT).fetch(forwarded);
    } catch (error) {
      console.error("planner engine unreachable", error instanceof Error ? error.message : "unknown");
      return json(502, { error: "unavailable" });
    }
  }

  // start() returns before the engine listens: poll /health, but never hold a request longer than READY_WITHIN_MS.
  private async startAndWait(container: Container): Promise<boolean> {
    if (!container.running) {
      container.start({ image: container.images.base, instance: "basic", enableInternet: false });
      this.watch(container);
    }
    await container.setInactivityTimeout(INACTIVITY_MS);

    const port = container.getTcpPort(PORT);
    const deadline = Date.now() + READY_WITHIN_MS;
    while (Date.now() < deadline) {
      try {
        const response = await port.fetch("http://container/health", { signal: AbortSignal.timeout(1000) });
        await response.body?.cancel();
        if (response.ok) return true;
      } catch {
        // Not listening yet.
      }
      await sleep(PROBE_EVERY_MS);
    }
    return false;
  }

  private watch(container: Container) {
    this.ctx.waitUntil(container.monitor().catch((error: unknown) => console.error("planner container stopped", error)));
  }
}
