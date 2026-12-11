import { afterEach, describe, expect, it, vi } from "vitest";
import worker, { PlannerContainer } from "../src/index.ts";

afterEach(() => vi.useRealTimers());

function fakeNamespace(answer: () => Response) {
  const calls: { name: string; request: Request }[] = [];
  const namespace = {
    getByName: (name: string) => ({
      fetch: async (request: Request) => {
        calls.push({ name, request });
        return answer();
      },
    }),
  };
  return { namespace: namespace as unknown as DurableObjectNamespace<PlannerContainer>, calls };
}

describe("the planner Worker", () => {
  it("sends method, path, query and body unchanged to the ontario instance", async () => {
    const { namespace, calls } = fakeNamespace(() => new Response("engine answer", { status: 200 }));
    const request = new Request("https://planner/plan?x=1", { method: "POST", body: '{"jobs":[]}' });

    const response = await worker.fetch(request as never, { PLANNER_CONTAINER: namespace });

    expect(await response.text()).toBe("engine answer");
    expect(calls).toHaveLength(1);
    expect(calls[0]!.name).toBe("ontario");
    expect(calls[0]!.request).toBe(request);
  });

  it("uses PLANNER_REGION when set", async () => {
    const { namespace, calls } = fakeNamespace(() => new Response("ok"));
    await worker.fetch(new Request("https://planner/health"), { PLANNER_CONTAINER: namespace, PLANNER_REGION: "bc" });
    expect(calls[0]!.name).toBe("bc");
  });

  it("passes a 503 through and forwards an unknown path instead of answering it", async () => {
    const { namespace, calls } = fakeNamespace(() => new Response('{"error":"starting"}', { status: 503 }));
    const response = await worker.fetch(new Request("https://planner/anything/else"), { PLANNER_CONTAINER: namespace });
    expect(response.status).toBe(503);
    expect(new URL(calls[0]!.request.url).pathname).toBe("/anything/else");
  });
});

type Port = { fetch: (input: RequestInfo, init?: RequestInit) => Promise<Response> };

function fakeContainer(port: Port, running = false, monitor: () => Promise<void> = () => new Promise<void>(() => {})) {
  const container = {
    running,
    images: { base: "registry/planner@sha256:abc" },
    start: vi.fn(() => {
      container.running = true;
    }),
    setInactivityTimeout: vi.fn(async () => {}),
    monitor: vi.fn(monitor),
    getTcpPort: vi.fn(() => port),
  };
  const ctx = { container, waitUntil: vi.fn(), blockConcurrencyWhile: vi.fn(async (fn: () => Promise<void>) => fn()) };
  return { container, instance: new PlannerContainer(ctx as unknown as DurableObjectState, {} as Cloudflare.Env) };
}

describe("PlannerContainer", () => {
  it("starts once with the image, a standard-2 instance and no internet, waits for /health, then forwards to 8080", async () => {
    let healthCalls = 0;
    const seen: Request[] = [];
    const port: Port = {
      fetch: async (input) => {
        if (typeof input === "string") {
          expect(input).toBe("http://container/health");
          return ++healthCalls < 3 ? Promise.reject(new Error("refused")) : new Response("ok");
        }
        seen.push(input as Request);
        return new Response("planned", { status: 200 });
      },
    };
    const { container, instance } = fakeContainer(port);

    const response = await instance.fetch(new Request("https://planner/plan?a=b", { method: "POST", body: "{}", headers: { host: "planner" } }));

    expect(response.status).toBe(200);
    expect(await response.text()).toBe("planned");
    expect(container.start).toHaveBeenCalledTimes(1);
    expect(container.start).toHaveBeenCalledWith({ image: "registry/planner@sha256:abc", instance: "standard-2", enableInternet: false });
    expect(container.setInactivityTimeout).toHaveBeenCalledWith(600_000);
    expect(container.getTcpPort).toHaveBeenCalledWith(8080);
    expect(healthCalls).toBe(3);
    expect(seen).toHaveLength(1);
    expect(seen[0]!.url).toBe("http://container/plan?a=b");
    expect(seen[0]!.method).toBe("POST");
    expect(seen[0]!.headers.has("host")).toBe(false);
    expect(await seen[0]!.text()).toBe("{}");
  });

  it("answers 503 starting and forwards nothing when the engine is never healthy", async () => {
    vi.useFakeTimers();
    const forwarded = vi.fn();
    const port: Port = {
      fetch: async (input) => {
        if (typeof input === "string") throw new Error("refused");
        forwarded();
        return new Response("no");
      },
    };
    const { instance } = fakeContainer(port);

    const pending = instance.fetch(new Request("https://planner/plan", { method: "POST", body: "{}" }));
    await vi.advanceTimersByTimeAsync(101_000);
    const response = await pending;

    expect(response.status).toBe(503);
    expect(await response.json()).toEqual({ error: "starting" });
    expect(forwarded).not.toHaveBeenCalled();
  });

  it("starts the container once for concurrent requests", async () => {
    const port: Port = { fetch: async (input) => (typeof input === "string" ? new Response("ok") : new Response("planned")) };
    const { container, instance } = fakeContainer(port);

    const answers = await Promise.all([1, 2, 3].map(() => instance.fetch(new Request("https://planner/health"))));

    expect(answers.map((a) => a.status)).toEqual([200, 200, 200]);
    expect(container.start).toHaveBeenCalledTimes(1);
  });

  it("does not start a running container and restores the inactivity timeout after a restart", async () => {
    const port: Port = { fetch: async () => new Response("ok") };
    const { container, instance } = fakeContainer(port, true);

    expect(container.setInactivityTimeout).toHaveBeenCalledWith(600_000);
    expect((await instance.fetch(new Request("https://planner/health"))).status).toBe(200);
    expect(container.start).not.toHaveBeenCalled();
  });

  it("answers 502 when the engine drops a request that was already forwarded", async () => {
    const port: Port = {
      fetch: async (input) => {
        if (typeof input === "string") return new Response("ok");
        throw new Error("connection lost");
      },
    };
    const { instance } = fakeContainer(port);
    const response = await instance.fetch(new Request("https://planner/plan", { method: "POST", body: "{}" }));
    expect(response.status).toBe(502);
  });

  const countingPort = (counts: { health: number; forwarded: number }, failForward = () => false): Port => ({
    fetch: async (input) => {
      if (typeof input === "string") {
        counts.health++;
        return new Response("ok");
      }
      counts.forwarded++;
      if (failForward()) throw new Error("connection lost");
      return new Response("planned");
    },
  });
  const plan = (instance: PlannerContainer) => instance.fetch(new Request("https://planner/plan", { method: "POST", body: "{}" }));

  it("probes /health once across three requests to a ready container", async () => {
    const counts = { health: 0, forwarded: 0 };
    const { container, instance } = fakeContainer(countingPort(counts));

    for (let i = 0; i < 3; i++) expect((await plan(instance)).status).toBe(200);

    expect(counts).toEqual({ health: 1, forwarded: 3 });
    expect(container.start).toHaveBeenCalledTimes(1);
  });

  it("probes again after the container exits", async () => {
    const counts = { health: 0, forwarded: 0 };
    let exit!: () => void;
    const { container, instance } = fakeContainer(countingPort(counts), false, () => new Promise<void>((resolve) => (exit = resolve)));

    await plan(instance);
    container.running = false;
    exit();
    await Promise.resolve();
    await Promise.resolve();
    await plan(instance);

    expect(counts.health).toBe(2);
    expect(container.start).toHaveBeenCalledTimes(2);
  });

  it("probes again after a forward error", async () => {
    const counts = { health: 0, forwarded: 0 };
    let fail = true;
    const { instance } = fakeContainer(countingPort(counts, () => fail));

    expect((await plan(instance)).status).toBe(502);
    fail = false;
    expect((await plan(instance)).status).toBe(200);

    expect(counts.health).toBe(2);
  });

  it("answers 404 without starting anything for a path or method the engine does not serve", async () => {
    const counts = { health: 0, forwarded: 0 };
    const { container, instance } = fakeContainer(countingPort(counts));

    for (const [method, path] of [["GET", "/plan"], ["POST", "/health"], ["POST", "/route/v1/driving/1,2;3,4"], ["GET", "/"], ["GET", "/nearest/v1/driving/1,2"], ["DELETE", "/plan"]] as const) {
      const response = await instance.fetch(new Request(`https://planner${path}`, { method, body: method === "POST" ? "{}" : undefined }));
      expect(response.status, `${method} ${path}`).toBe(404);
    }

    expect(container.start).not.toHaveBeenCalled();
    expect(counts).toEqual({ health: 0, forwarded: 0 });
  });

  it("forwards the engine's own paths: POST /plan, GET /route/..., GET /health", async () => {
    const counts = { health: 0, forwarded: 0 };
    const { instance } = fakeContainer(countingPort(counts));

    expect((await plan(instance)).status).toBe(200);
    expect((await instance.fetch(new Request("https://planner/route/v1/driving/1,2;3,4?overview=false"))).status).toBe(200);
    expect((await instance.fetch(new Request("https://planner/health"))).status).toBe(200);
    expect(counts.forwarded).toBe(3);
  });
});
