import { DurableObject } from "cloudflare:workers";

const PORT = 8080;
const INACTIVITY_MS = 10 * 60_000;
// A ceiling, not the expected time: the engine was healthy in 1 to 2 s on 1 vCPU (arm64 test) and in 8 s at a quarter vCPU.
const READY_WITHIN_MS = 45_000;
const PROBE_EVERY_MS = 1000;

const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));
const json = (status: number, body: unknown) => Response.json(body, { status });

// The only paths the engine serves; anything else is refused before it can start a container.
const allowed = (method: string, path: string) =>
  (method === "POST" && path === "/plan") || (method === "GET" && (path === "/health" || path.startsWith("/route/")));

export class PlannerContainer extends DurableObject {
  private starting: Promise<boolean> | undefined;
  // Set once /health answered; cleared when the container exits or a forward fails, so a healthy one is not probed per request.
  private ready = false;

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

    const url = new URL(request.url);
    if (!allowed(request.method, url.pathname)) return json(404, { error: "not found" });

    if (!(this.ready && container.running)) {
      // Concurrent cold requests share one start.
      this.starting ??= this.startAndWait(container).finally(() => (this.starting = undefined));
      if (!(await this.starting)) return json(503, { error: "starting" });
    }

    url.protocol = "http:";
    url.host = "container";
    const forwarded = new Request(url, request);
    forwarded.headers.delete("host");
    try {
      return await container.getTcpPort(PORT).fetch(forwarded);
    } catch (error) {
      this.ready = false;
      console.error("planner engine unreachable", error instanceof Error ? error.message : "unknown");
      return json(502, { error: "unavailable" });
    }
  }

  // start() returns before the engine listens: poll /health, but never hold a request longer than READY_WITHIN_MS.
  private async startAndWait(container: Container): Promise<boolean> {
    if (!container.running) {
      container.start({ image: container.images.base, instance: "standard-2", enableInternet: false });
      this.watch(container);
    }
    await container.setInactivityTimeout(INACTIVITY_MS);

    const port = container.getTcpPort(PORT);
    const deadline = Date.now() + READY_WITHIN_MS;
    while (Date.now() < deadline) {
      try {
        const response = await port.fetch("http://container/health", { signal: AbortSignal.timeout(1000) });
        await response.body?.cancel();
        if (response.ok) return (this.ready = true);
      } catch {
        // Not listening yet.
      }
      await sleep(PROBE_EVERY_MS);
    }
    return false;
  }

  private watch(container: Container) {
    this.ctx.waitUntil(
      container
        .monitor()
        .catch((error: unknown) => console.error("planner container stopped", error))
        .finally(() => (this.ready = false)),
    );
  }
}
