import { createServer, request } from "node:http";

const OSRM = { host: "127.0.0.1", port: 5000 };
const VROOM = { host: "127.0.0.1", port: 3000 };
const MAX_BODY = 5 * 1024 * 1024;
const UPSTREAM_MS = 120_000;
// OSRM snaps any point to the nearest road in its data, however far: a pin in another country would
// route as if it stood at the map's edge. Anything further than this from a road is outside the map.
const SNAP_METRES = Number(process.env.SNAP_METRES ?? 1000);

const send = (res, status, text = "") => res.writeHead(status, { "content-type": "text/plain" }).end(text);

function forward(target, method, path, headers, body, res) {
  const up = request({ ...target, method, path, headers, timeout: UPSTREAM_MS }, (r) => {
    res.writeHead(r.statusCode ?? 502, { "content-type": r.headers["content-type"] ?? "application/json" });
    r.pipe(res);
  });
  up.on("timeout", () => up.destroy());
  up.on("error", () => (res.headersSent ? res.destroy() : send(res, 502, "engine unavailable")));
  up.end(body);
}

// Any answer under 500 proves the engine is up; the probe points at nothing real.
const alive = (target, path) =>
  new Promise((resolve) => {
    const up = request({ ...target, path, timeout: 3000 }, (r) => (r.resume(), resolve((r.statusCode ?? 500) < 500)));
    up.on("timeout", () => up.destroy());
    up.on("error", () => resolve(false));
    up.end();
  });

const get = (path) =>
  new Promise((resolve) => {
    const up = request({ ...OSRM, path, timeout: 5000 }, (r) => {
      let text = "";
      r.on("data", (c) => (text += c)).on("end", () => resolve(text));
    });
    up.on("timeout", () => up.destroy());
    up.on("error", () => resolve(""));
    up.end();
  });

async function onRoad([lng, lat]) {
  try {
    return JSON.parse(await get(`/nearest/v1/driving/${lng},${lat}`)).waypoints?.[0]?.distance <= SNAP_METRES;
  } catch {
    return false;
  }
}

const isPoint = (p) => Array.isArray(p) && p.length === 2 && p.every(Number.isFinite);

async function outsideMap(body) {
  let plan;
  try {
    plan = JSON.parse(body);
  } catch {
    return false; // VROOM answers the 400 for a body it cannot read
  }
  const steps = (plan.shipments ?? []).flatMap((s) => [s.pickup?.location, s.delivery?.location]);
  const points = [...(plan.vehicles ?? []).flatMap((v) => [v.start, v.end]), ...(plan.jobs ?? []).map((j) => j.location), ...steps].filter(isPoint);
  return !(await Promise.all(points.map(onRoad))).every(Boolean);
}

createServer(async (req, res) => {
  const path = (req.url ?? "/").split("?")[0];
  res.on("finish", () => console.log(req.method, path, res.statusCode));

  if (req.method === "GET" && path === "/health") {
    const ready = (await Promise.all([alive(OSRM, "/route/v1/driving/0,0;0,0"), alive(VROOM, "/health")])).every(Boolean);
    return send(res, ready ? 200 : 503, ready ? "ok" : "not ready");
  }
  const toVroom = req.method === "POST" && path === "/plan";
  const toOsrm = req.method === "GET" && path.startsWith("/route/");
  if (!toVroom && !toOsrm) return send(res, 404, "not found");

  const chunks = [];
  let size = 0;
  for await (const chunk of req) {
    size += chunk.length;
    if (size > MAX_BODY) {
      send(res, 413, "too large");
      return req.destroy();
    }
    chunks.push(chunk);
  }
  const body = Buffer.concat(chunks);
  if (toVroom && (await outsideMap(body.toString()))) return res.writeHead(400, { "content-type": "application/json" }).end(JSON.stringify({ code: 2, error: "A location is outside the map" }));
  if (toVroom) return forward(VROOM, "POST", "/", { "content-type": "application/json", "content-length": body.length }, body, res);
  // Unless the caller sets its own, bound the snap distance of every coordinate so a far point is refused (NoSegment).
  const [route, query = ""] = req.url.split("?");
  const coords = route.split("/")[4] ?? "";
  const bounded = /^[-\d.,;]+$/.test(coords) && !/(^|&)radiuses=/.test(query);
  const radiuses = `radiuses=${Array(coords.split(";").length).fill(SNAP_METRES).join(";")}`;
  forward(OSRM, "GET", bounded ? `${route}?${query}${query ? "&" : ""}${radiuses}` : req.url, {}, undefined, res);
}).listen(8080);
