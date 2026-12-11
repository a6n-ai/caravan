// Run: node --test apps/planner/front.test.mjs  (fake OSRM and VROOM, no Docker, no engine)
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { createServer } from "node:http";
import { after, before, describe, it } from "node:test";

const here = new URL("./front.mjs", import.meta.url).pathname;
const ports = { front: 18080, osrm: 15000, vroom: 13000 };
const nearest = { seen: 0, inFlight: 0, max: 0 };
let vroomBodies = [];
let vroomAnswer = (body) => ({ code: 0, routes: [], unassigned: [], summary: { unassigned: 0 }, echo: body });
let fakeOsrm, fakeVroom, front, log = "";

// lng 0 is far from any road, lng 999 never gets an answer, anything else is on a road
const osrmHandler = (req, res) => {
  const m = req.url.match(/nearest\/v1\/driving\/(-?[\d.]+),/);
  if (!m) return res.writeHead(200).end("{}");
  nearest.seen++;
  nearest.max = Math.max(nearest.max, ++nearest.inFlight);
  const lng = Number(m[1]);
  if (lng === 999) return void setTimeout(() => nearest.inFlight--, 2500);
  setTimeout(() => {
    nearest.inFlight--;
    res.writeHead(200).end(JSON.stringify({ waypoints: [{ distance: lng === 0 ? 9e6 : 5 }] }));
  }, 30);
};

const post = (body) =>
  fetch(`http://127.0.0.1:${ports.front}/plan`, { method: "POST", body: typeof body === "string" ? body : JSON.stringify(body) }).then(async (r) => ({ status: r.status, text: await r.text() }));
const good = (i) => ({ id: i, location: [-79.4 + i / 1e5, 43.7] });
const veh = (id) => ({ id, start: [-79.4, 43.7], end: [-79.4, 43.7] });

before(async () => {
  fakeOsrm = createServer(osrmHandler).listen(ports.osrm);
  fakeVroom = createServer((req, res) => {
    let b = "";
    req.on("data", (c) => (b += c)).on("end", () => {
      vroomBodies.push(b);
      res.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify(vroomAnswer(b)));
    });
  }).listen(ports.vroom);
  front = spawn("node", [here], { env: { ...process.env, PORT: ports.front, OSRM_PORT: ports.osrm, VROOM_PORT: ports.vroom } });
  front.stdout.on("data", (c) => (log += c));
  front.stderr.on("data", (c) => (log += c));
  for (let i = 0; i < 50; i++) {
    if (await fetch(`http://127.0.0.1:${ports.front}/nothing`).then(() => true, () => false)) return;
    await new Promise((r) => setTimeout(r, 100));
  }
  throw new Error("front did not start");
});
after(() => {
  front.kill();
  fakeOsrm.close();
  fakeVroom.close();
});

describe("input validation", () => {
  for (const [name, body] of [
    ["vehicles not an array", { vehicles: "x", jobs: [] }],
    ["jobs an object", { vehicles: [], jobs: {} }],
    ["shipments a number", { vehicles: [], shipments: 3 }],
    ["a job that is a string", { vehicles: [veh(1)], jobs: ["a"] }],
    ["a vehicle that is null", { vehicles: [null], jobs: [] }],
    ["a job that is an array", { vehicles: [], jobs: [[1, 2]] }],
    ["body null", null],
    ["body an array", []],
    ["body not JSON", "{nope"],
  ]) {
    it(`400 Invalid request: ${name}`, async () => {
      nearest.seen = 0;
      const r = await post(body);
      assert.equal(r.status, 400);
      assert.equal(JSON.parse(r.text).error, "Invalid request");
      assert.equal(nearest.seen, 0);
    });
  }

  it("absent arrays count as empty and are forwarded", async () => {
    vroomBodies = [];
    const r = await post({ options: {} });
    assert.equal(r.status, 200);
    assert.equal(vroomBodies.length, 1);
  });
});

describe("caps before any probe", () => {
  it("1001 locations: 400 Too many locations, no probe", async () => {
    nearest.seen = 0;
    const r = await post({ vehicles: [veh(1)], jobs: Array.from({ length: 999 }, (_, i) => good(i)) });
    assert.equal(r.status, 400);
    assert.equal(JSON.parse(r.text).error, "Too many locations");
    assert.equal(nearest.seen, 0);
  });
  it("51 vehicles: 400, no probe", async () => {
    nearest.seen = 0;
    const r = await post({ vehicles: Array.from({ length: 51 }, (_, i) => ({ id: i, start: [-79.4, 43.7] })), jobs: [good(1)] });
    assert.equal(r.status, 400);
    assert.equal(JSON.parse(r.text).error, "Too many locations");
    assert.equal(nearest.seen, 0);
  });
  it("exactly 1000 locations and 50 vehicles pass; at most 16 probes in flight", async () => {
    nearest.seen = 0;
    nearest.max = 0;
    const vehicles = Array.from({ length: 50 }, (_, i) => veh(i)); // 100 locations
    const r = await post({ vehicles, jobs: Array.from({ length: 900 }, (_, i) => good(i)) });
    assert.equal(r.status, 200);
    assert.equal(nearest.seen, 1000);
    assert.ok(nearest.max <= 16 && nearest.max > 1, `max in flight ${nearest.max}`);
  });
});

describe("probe timeout", () => {
  it("a probe OSRM never answers keeps the stop in the plan after about 2 s", async () => {
    vroomBodies = [];
    const t = Date.now();
    const r = await post({ vehicles: [veh(1)], jobs: [good(1), { id: 2, location: [999, 43.7] }, { id: 3, location: [0, 43.7] }] });
    const took = Date.now() - t;
    assert.equal(r.status, 200);
    assert.ok(took >= 1900 && took < 4000, `took ${took}`);
    const sent = JSON.parse(vroomBodies.at(-1));
    assert.deepEqual(sent.jobs.map((j) => j.id), [1, 2]); // 3 is far (removed), 2 timed out (kept)
  });
});

describe("internal errors", () => {
  it("an exception answers 500 internal and the process lives on", async () => {
    vroomAnswer = () => ({ unassigned: 5 }); // spreading a number throws after the far job was removed
    const r = await post({ vehicles: [veh(1)], jobs: [good(1), { id: 2, location: [0, 43.7] }] });
    assert.equal(r.status, 500);
    assert.deepEqual(JSON.parse(r.text), { error: "internal" });
    vroomAnswer = (b) => ({ code: 0, unassigned: [], echo: b });
    assert.equal((await post({ vehicles: [veh(1)], jobs: [good(1)] })).status, 200);
  });

  it("an unhandled rejection logs only the error name and exits non-zero", async () => {
    const secret = "43.65,-79.38";
    const child = spawn("node", ["--import", `data:text/javascript,setTimeout(()=>Promise.reject(new TypeError('${secret}')),300)`, here], {
      env: { ...process.env, PORT: "18081", OSRM_PORT: "15001", VROOM_PORT: "13001" },
    });
    let out = "";
    child.stdout.on("data", (c) => (out += c));
    child.stderr.on("data", (c) => (out += c));
    const code = await new Promise((r) => child.on("exit", r));
    assert.equal(code, 1);
    assert.match(out, /fatal TypeError/);
    assert.ok(!out.includes(secret) && !out.includes("at "), out);
  });
});

describe("logging", () => {
  it("logs only validated route segments, no coordinates, no control characters", async () => {
    log = "";
    const get = (p) => fetch(`http://127.0.0.1:${ports.front}${p}`).then((r) => r.status);
    await get("/route/v1/driving/-79.38,43.65;-79.40,43.70?overview=false");
    await get("/route/v1/dri%0Aving/-79.38,43.65;-79.40,43.70");
    await get("/route/v1/driving%20x/-79.38,43.65;-79.40,43.70");
    await get("/route/v%31.5/driving/-79.38,43.65;-79.40,43.70");
    await get("/secret-43.65,-79.38%0AGET%20/forged%20200");
    await post({ vehicles: [veh(1)], jobs: [good(1)] });
    await new Promise((r) => setTimeout(r, 200));
    const lines = log.trim().split("\n");
    assert.ok(lines.includes("GET /route/v1/driving/- 200") || lines.includes("GET /route/v1/driving/- 502"), log);
    assert.ok(lines.includes("GET /route/- 400"), log);
    assert.ok(lines.includes("GET (other) 404"), log);
    assert.ok(!/\d\.\d/.test(log.replace("/route/v1.5/driving/-", "")), log);
    assert.ok(lines.every((l) => /^(GET|POST) (\/route\/[\w.]+\/[\w.]+\/-|\/route\/-|\(other\)|\/plan|\/health) \d{3}$/.test(l)), log);
  });
});
