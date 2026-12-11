import { env, SELF } from "cloudflare:test";
import { afterEach, describe, expect, it } from "vitest";
import { ORIGIN } from "./console-helpers";

type Bounds = { west: number; south: number; east: number; north: number };
const WORLD: Bounds = { west: -180, south: -85, east: 180, north: 85 };

// A PMTiles v3 file holding one 4-byte tile, uncompressed (default: 0/0/0, tile id 0; 1/0/0 is id 1 and 1/1/0 is id 4).
function tinyTileset(bounds: Bounds = WORLD, tileId = 0, payload = [1, 2, 3, 4], maxZoom = 1): Uint8Array {
  const dir = Uint8Array.of(1, tileId, 1, 4, 1); // one entry: the tile id, run 1, length 4, offset 0
  const file = new Uint8Array(127 + dir.length + 4);
  const view = new DataView(file.buffer);
  file.set(new TextEncoder().encode("PMTiles"));
  file[7] = 3;
  const u64 = (at: number, value: number) => view.setBigUint64(at, BigInt(value), true);
  u64(8, 127); // root directory offset
  u64(16, dir.length);
  u64(56, 127 + dir.length); // tile data offset
  u64(64, 4);
  u64(72, 1); // addressed tiles
  u64(80, 1); // entries
  u64(88, 1); // contents
  file[96] = 1; // clustered
  file[97] = 1; // internal compression: none
  file[98] = 1; // tile compression: none
  file[99] = 1; // tile type: mvt
  file[100] = 0; // min zoom
  file[101] = maxZoom;
  [bounds.west, bounds.south, bounds.east, bounds.north].forEach((deg, i) => view.setInt32(102 + i * 4, Math.round(deg * 1e7), true));
  file.set(dir, 127);
  file.set(payload, 127 + dir.length);
  return file;
}

type FakeBucket = {
  get(key: string, options?: { range?: { offset: number; length: number } }): Promise<unknown>;
  list(options?: { delimiter?: string }): Promise<{ objects: { key: string }[] }>;
};

function bucketOf(files: Record<string, Uint8Array>): FakeBucket {
  return {
    // Like R2 with a "/" delimiter: only the objects at the top of the bucket.
    async list() {
      return { objects: Object.keys(files).filter((k) => !k.includes("/")).map((key) => ({ key })) };
    },
    async get(key, options) {
      const file = files[key];
      if (!file) return null;
      const part = options?.range ? file.slice(options.range.offset, options.range.offset + options.range.length) : file;
      return { etag: "v1", arrayBuffer: async () => part.buffer.slice(part.byteOffset, part.byteOffset + part.byteLength) };
    },
  };
}

const setBucket = (bucket: FakeBucket | undefined) => {
  (env as { MAPS?: FakeBucket }).MAPS = bucket;
};
afterEach(() => setBucket(undefined));

const get = (path: string, init?: RequestInit) => SELF.fetch(`${ORIGIN}/api/map/${path}`, init);

describe("style", () => {
  it("is the OpenStreetMap raster style, with its credit, when there is no MAPS binding", async () => {
    const res = await get("style");
    expect(res.status).toBe(200);
    const style = (await res.json()) as { sources: Record<string, { type: string; attribution: string; tiles: string[] }>; glyphs?: string };
    expect(Object.keys(style.sources)).toEqual(["osm"]);
    expect(style.sources.osm?.type).toBe("raster");
    expect(style.sources.osm?.attribution).toContain("OpenStreetMap");
    expect(style.glyphs).toBeUndefined();
    expect(res.headers.get("cache-control")).toBe("no-store");
  });

  it("is the same fallback when the bucket throws", async () => {
    const down = async () => {
      throw new Error("R2 down");
    };
    setBucket({ get: down, list: down });
    const res = await get("style");
    expect(res.status).toBe(200);
    expect(Object.keys(((await res.json()) as { sources: object }).sources)).toEqual(["osm"]);
  });

  it("is the Protomaps style, with absolute URLs on this app, when the file is readable", async () => {
    setBucket(bucketOf({ "ontario-south.pmtiles": tinyTileset() }));
    const res = await get("style");
    expect(res.status).toBe(200);
    expect(res.headers.get("cache-control")).toContain("max-age=300");
    expect(res.headers.get("access-control-allow-origin")).toBeNull();
    const style = (await res.json()) as { glyphs: string; sprite: string; sources: Record<string, { type: string; tiles: string[] }>; layers: unknown[] };
    expect(style.glyphs).toBe(`${env.BETTER_AUTH_URL}/api/map/glyphs/{fontstack}/{range}.pbf`);
    expect(style.sprite).toBe(`${env.BETTER_AUTH_URL}/api/map/sprites/sprites`);
    expect(style.sources.protomaps?.type).toBe("vector");
    expect(style.sources.protomaps?.tiles).toEqual([`${env.BETTER_AUTH_URL}/api/map/tiles/{z}/{x}/{y}`]);
    expect(style.layers.length).toBeGreaterThan(10);
  });
});

describe("tiles", () => {
  it("serves a tile the file holds, from this origin only", async () => {
    setBucket(bucketOf({ "ontario-south.pmtiles": tinyTileset() }));
    const res = await get("tiles/0/0/0");
    expect(res.status).toBe(200);
    expect(res.headers.get("content-type")).toBe("application/x-protobuf");
    expect(res.headers.get("cache-control")).toContain("max-age=86400");
    expect(res.headers.get("access-control-allow-origin")).toBeNull();
    expect(new Uint8Array(await res.arrayBuffer())).toEqual(Uint8Array.of(1, 2, 3, 4));
  });

  it("answers 404 for a tile the file lacks", async () => {
    setBucket(bucketOf({ "ontario-south.pmtiles": tinyTileset() }));
    expect((await get("tiles/5/3/3")).status).toBe(404);
  });

  it("answers 404 when there is no binding", async () => {
    expect((await get("tiles/0/0/0")).status).toBe(404);
  });

  it.each([["23/0/0"], ["-1/0/0"], ["abc/0/0"], ["3/-1/0"], ["3/99999999/0"], ["3/8/0"]])("refuses %s with 400", async (path) => {
    setBucket(bucketOf({ "ontario-south.pmtiles": tinyTileset() }));
    expect((await get(`tiles/${path}`)).status).toBe(400);
  });
});

describe("regions", () => {
  const west: Bounds = { west: -180, south: -85, east: 0, north: 85 };
  const east: Bounds = { west: 0, south: -85, east: 180, north: 85 };
  const both = () => ({ "a-west.pmtiles": tinyTileset(west, 1, [1, 1, 1, 1]), "b-east.pmtiles": tinyTileset(east, 4, [2, 2, 2, 2]) });

  it("serves each tile from the region file that holds it", async () => {
    setBucket(bucketOf(both()));
    expect(new Uint8Array(await (await get("tiles/1/0/0")).arrayBuffer())).toEqual(Uint8Array.of(1, 1, 1, 1));
    expect(new Uint8Array(await (await get("tiles/1/1/0")).arrayBuffer())).toEqual(Uint8Array.of(2, 2, 2, 2));
    expect((await get("tiles/1/0/1")).status).toBe(404);
  });

  it("answers 404 for a tile outside every file's bounds, even if the file happens to hold that tile id", async () => {
    setBucket(bucketOf({ "a-west.pmtiles": tinyTileset({ ...west, east: -1 }, 4, [9, 9, 9, 9]) }));
    expect((await get("tiles/1/1/0")).status).toBe(404);
  });

  it("answers 502, not a cacheable 404, when the bucket is bound but holds no region file", async () => {
    setBucket(bucketOf({}));
    const res = await get("tiles/0/0/0");
    expect(res.status).toBe(502);
    expect(res.headers.get("cache-control") ?? "").not.toContain("max-age");
  });

  it("uses a file added to the bucket later", async () => {
    const files: Record<string, Uint8Array> = {};
    setBucket(bucketOf(files));
    expect(Object.keys(((await (await get("style")).json()) as { sources: object }).sources)).toEqual(["osm"]);
    files["a-west.pmtiles"] = tinyTileset(west, 1, [1, 1, 1, 1]);
    expect(Object.keys(((await (await get("style")).json()) as { sources: object }).sources)).toEqual(["protomaps"]);
  });

  it("ignores objects that are not region files at the top of the bucket", async () => {
    setBucket(bucketOf({ "fonts/x.pmtiles": tinyTileset(), "notes.txt": Uint8Array.of(1) }));
    expect(Object.keys(((await (await get("style")).json()) as { sources: object }).sources)).toEqual(["osm"]);
  });

  it("keeps serving the other regions when one file is unreadable, and says error, not empty, for a tile only it could hold", async () => {
    setBucket(bucketOf({ "a-broken.pmtiles": new TextEncoder().encode("not a pmtiles file at all, long enough to read a header from.........................................................................................................................."), "b-east.pmtiles": tinyTileset(east, 4, [2, 2, 2, 2]) }));
    expect((await get("style")).headers.get("cache-control")).toContain("max-age=300");
    expect(new Uint8Array(await (await get("tiles/1/1/0")).arrayBuffer())).toEqual(Uint8Array.of(2, 2, 2, 2));
    expect((await get("tiles/1/0/1")).status).toBe(502);
  });
});

describe("glyphs and sprites", () => {
  it("serves a font range and the sprite sheet from the bucket", async () => {
    setBucket(
      bucketOf({
        "fonts/Noto Sans Regular/0-255.pbf": Uint8Array.of(7),
        "sprites/v4/light.json": new TextEncoder().encode("{}"),
        "sprites/v4/light@2x.png": Uint8Array.of(9),
      }),
    );
    const glyph = await get("glyphs/Noto%20Sans%20Regular/0-255.pbf");
    expect(glyph.status).toBe(200);
    expect(glyph.headers.get("content-type")).toBe("application/x-protobuf");
    expect(glyph.headers.get("cache-control")).toContain("max-age=86400");
    expect(glyph.headers.get("access-control-allow-origin")).toBeNull();
    const json = await get("sprites/sprites.json");
    expect(json.headers.get("content-type")).toBe("application/json");
    expect(await json.text()).toBe("{}");
    expect((await get("sprites/sprites@2x.png")).headers.get("content-type")).toBe("image/png");
  });

  it("answers 404 for an asset when there is no binding", async () => {
    expect((await get("glyphs/Noto%20Sans%20Regular/0-255.pbf")).status).toBe(404);
    expect((await get("sprites/sprites.png")).status).toBe(404);
  });

  it.each([["..%2F..%2Fsecret"], ["Noto%20Sans%20Regular%2F..%2F..%2Fx"], ["Arial"], ["%E0%A4%A"]])("refuses font stack %s", async (stack) => {
    setBucket(bucketOf({ "secret/0-255.pbf": Uint8Array.of(1) }));
    expect([400, 404]).toContain((await get(`glyphs/${stack}/0-255.pbf`)).status);
  });

  it.each([["x.pbf"], ["0-255"], ["..%2F0-255.pbf"], ["0-255.pbf%2F.."]])("refuses glyph range %s", async (range) => {
    setBucket(bucketOf({ "fonts/Noto Sans Regular/0-255.pbf": Uint8Array.of(1) }));
    expect([400, 404]).toContain((await get(`glyphs/Noto%20Sans%20Regular/${range}`)).status);
  });

  it.each([["..%2Fx.json"], ["../x.json"], ["sprites.json%2F..%2F..%2Fx"], ["x.png"], ["sprites.svg"]])("refuses sprite file %s", async (file) => {
    setBucket(bucketOf({ "x.json": Uint8Array.of(1) }));
    expect([400, 404]).toContain((await get(`sprites/${file}`)).status);
  });
});

describe("every map route", () => {
  it.each([["style"], ["tiles/0/0/0"], ["glyphs/Noto%20Sans%20Regular/0-255.pbf"], ["sprites/sprites.png"]])("answers GET without a session and 405 to other methods: %s", async (path) => {
    expect((await get(path)).status).not.toBe(401);
    expect((await get(path)).status).not.toBe(403);
    for (const method of ["POST", "PUT", "DELETE", "PATCH"]) expect((await get(path, { method })).status).toBe(405);
  });
});

describe("method rules", () => {
  it("answers OPTIONS with what is allowed, and HEAD like GET", async () => {
    const options = await get("style", { method: "OPTIONS" });
    expect(options.status).toBe(204);
    expect(options.headers.get("allow")).toBe("GET, HEAD, OPTIONS");
    expect((await get("style", { method: "HEAD" })).status).toBe(200);
  });
  it("does not let a browser keep a missing-binding tile 404 for a day", async () => {
    expect((await get("tiles/0/0/0")).headers.get("cache-control")).toBe("no-store");
  });
});
