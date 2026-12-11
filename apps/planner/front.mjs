import { spawn } from "node:child_process";
import { createServer, request } from "node:http";

const OSRM = { host: "127.0.0.1", port: 5000 };
const VROOM = { host: "127.0.0.1", port: 3000 };
const MAX_BODY = 5 * 1024 * 1024;
const UPSTREAM_MS = 120_000;
// OSRM snaps any point to the nearest road in its data, however far: a pin in another country would
// route as if it stood at the map's edge. Anything further than this from a road is outside the map.
const SNAP_METRES = Number(process.env.SNAP_METRES ?? 1000);
const OUTSIDE = "A location is outside the map";

// Probed once: a missing or broken binary must fail /health, but not on every probe.
const vroomRuns = new Promise((resolve) => {
  const p = spawn("vroom", ["--help"], { stdio: "ignore" });
  p.on("error", () => resolve(false));
  p.on("exit", (code) => resolve(code === 0));
});

const send = (res, status, text = "") => res.writeHead(status, { "content-type": "text/plain" }).end(text);
const sendJson = (res, status, value) => res.writeHead(status, { "content-type": "application/json" }).end(JSON.stringify(value));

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

function call(target, method, path, headers, body) {
  return new Promise((resolve) => {
    const up = request({ ...target, method, path, headers, timeout: UPSTREAM_MS }, (r) => {
      const parts = [];
      r.on("data", (c) => parts.push(c)).on("end", () => resolve({ status: r.statusCode ?? 502, text: Buffer.concat(parts).toString() }));
    });
    up.on("timeout", () => up.destroy());
    up.on("error", () => resolve({ status: 502, text: "" }));
    up.end(body);
  });
}

async function onRoad([lng, lat]) {
  const { text } = await call(OSRM, "GET", `/nearest/v1/driving/${lng},${lat}`);
  try {
    return JSON.parse(text).waypoints?.[0]?.distance <= SNAP_METRES;
  } catch {
    return false;
  }
}

const isPoint = (p) => Array.isArray(p) && p.length === 2 && p.every(Number.isFinite);

// A VROOM answer for a request whose every job was outside the map: VROOM itself refuses a request with no task.
const emptyAnswer = (unassigned) => ({
  code: 0,
  summary: { cost: 0, routes: 0, unassigned: unassigned.length, setup: 0, service: 0, duration: 0, waiting_time: 0, priority: 0, distance: 0, violations: [], computing_times: { loading: 0, solving: 0, routing: 0 } },
  unassigned,
  routes: [],
});

// A job outside the map is taken out of the request and reported back as unassigned; a vehicle or a
// shipment outside the map refuses the whole request. Ids stay as sent (they need not be contiguous).
async function plan(text, res) {
  let body;
  try {
    body = JSON.parse(text);
  } catch {
    body = undefined; // VROOM answers the 400 for a body it cannot read
  }
  const headers = (b) => ({ "content-type": "application/json", "content-length": Buffer.byteLength(b) });
  if (body === null || typeof body !== "object") return forward(VROOM, "POST", "/", headers(text), text, res);

  const shipments = (body.shipments ?? []).flatMap((s) => [s.pickup?.location, s.delivery?.location]);
  const fixed = [...(body.vehicles ?? []).flatMap((v) => [v.start, v.end]), ...shipments].filter(isPoint);
  const jobs = Array.isArray(body.jobs) ? body.jobs : [];
  const [fixedOk, jobOk] = await Promise.all([Promise.all(fixed.map(onRoad)), Promise.all(jobs.map((j) => (isPoint(j?.location) ? onRoad(j.location) : true)))]);
  if (!fixedOk.every(Boolean)) return sendJson(res, 400, { code: 2, error: OUTSIDE });

  const removed = jobs.filter((_, i) => !jobOk[i]).map((j) => ({ id: j.id }));
  if (removed.length === 0) return forward(VROOM, "POST", "/", headers(text), text, res);
  const kept = jobs.filter((_, i) => jobOk[i]);
  if (kept.length === 0 && shipments.length === 0) return sendJson(res, 200, emptyAnswer(removed));

  const out = JSON.stringify({ ...body, jobs: kept });
  const answer = await call(VROOM, "POST", "/", headers(out), out);
  let parsed;
  try {
    parsed = JSON.parse(answer.text);
  } catch {
    parsed = undefined;
  }
  if (answer.status !== 200 || !parsed) return res.writeHead(answer.status, { "content-type": "application/json" }).end(answer.text);
  parsed.unassigned = [...(parsed.unassigned ?? []), ...removed];
  if (parsed.summary) parsed.summary.unassigned = parsed.unassigned.length;
  sendJson(res, 200, parsed);
}

// Never a coordinate in the log: the points of a route request and every unknown path are dropped.
const logged = (path) => (path.startsWith("/route/") ? `${path.split("/").slice(0, 4).join("/")}/-` : ["/plan", "/health"].includes(path) ? path : "(other)");

createServer(async (req, res) => {
  const [rawPath, query = ""] = (req.url ?? "/").split("?");
  let path;
  try {
    path = decodeURIComponent(rawPath);
  } catch {
    path = "";
  }
  res.on("finish", () => console.log(req.method, logged(path), res.statusCode));

  if (!path) return send(res, 400, "bad path");
  if (req.method === "GET" && path === "/health") {
    const ready = (await Promise.all([alive(OSRM, "/route/v1/driving/0,0;0,0"), alive(VROOM, "/health"), vroomRuns])).every(Boolean);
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
  if (toVroom) return plan(Buffer.concat(chunks).toString(), res);

  // The bound is ours: a caller's own radiuses are dropped, and only a plain `lng,lat;...` list (after
  // decoding and without a `.json` suffix) is forwarded, so what was checked is what OSRM receives.
  const [, route, version, profile, last, ...extra] = path.split("/");
  const coords = (last ?? "").replace(/\.(json|flatbuffers)$/, "");
  if (route !== "route" || extra.length > 0 || !/^[\w.]+$/.test(`${version}${profile}`) || !/^-?[\d.]+,-?[\d.]+(;-?[\d.]+,-?[\d.]+)*$/.test(coords)) return send(res, 400, "bad route request");
  const radiuses = `radiuses=${Array(coords.split(";").length).fill(SNAP_METRES).join(";")}`;
  const key = (p) => {
    try {
      return decodeURIComponent(p.split("=")[0]).toLowerCase();
    } catch {
      return "radiuses";
    }
  };
  const rest = query.split("&").filter((p) => p && key(p) !== "radiuses");
  forward(OSRM, "GET", `/route/${version}/${profile}/${coords}?${[...rest, radiuses].join("&")}`, {}, undefined, res);
}).listen(8080);
