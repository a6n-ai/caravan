import { env } from "cloudflare:workers";
import { EtagMismatch, PMTiles, ResolvedValueCache, type Source } from "pmtiles";
import { overlaps, tileBox } from "./tile-bounds";

export const MAP_FONTS = ["Noto Sans Regular", "Noto Sans Medium", "Noto Sans Italic", "Noto Sans Devanagari Regular v1"];

// No access-control-allow-origin: the map is only loaded by this app's own pages.
export const MAP_HEADERS = { "cache-control": "public, max-age=86400, stale-while-revalidate=604800" };

type Bucket = Pick<R2Bucket, "get" | "list">;

/** The optional MAPS binding; absent until the bucket is bound, and the map then falls back to OpenStreetMap. Region files, fonts/ and sprites/ live in it. */
export function mapsBucket(): Bucket | null {
  return env.MAPS ?? null;
}

export function r2Source(bucket: Bucket, key: string): Source {
  return {
    getKey: () => key,
    getBytes: async (offset, length, _signal, etag) => {
      const object = await bucket.get(key, { range: { offset, length } });
      if (!object) throw new Error(`map file missing: ${key}`);
      // A replaced file makes cached directory offsets wrong; this makes pmtiles reload them.
      if (etag && object.etag !== etag) throw new EtagMismatch();
      return { data: await object.arrayBuffer(), etag: object.etag };
    },
  };
}

// Every .pmtiles file at the top of the bucket is one region, so a new region is an upload, not a deploy.
// Kept per bucket object, not per module, so nothing outlives the binding it came from.
const LIST_TTL_MS = 5 * 60_000;
const listed = new WeakMap<Bucket, { at: number; keys: string[] }>();
const opened = new WeakMap<Bucket, Map<string, PMTiles>>();

async function regions(bucket: Bucket): Promise<PMTiles[]> {
  let seen = listed.get(bucket);
  if (!seen || Date.now() - seen.at > LIST_TTL_MS) {
    const { objects } = await bucket.list({ delimiter: "/" });
    const keys = objects.map((o) => o.key).filter((k) => k.endsWith(".pmtiles")).sort();
    // An empty bucket is not remembered, so the first upload shows at once.
    if (!keys.length) {
      listed.delete(bucket);
      return [];
    }
    seen = { at: Date.now(), keys };
    listed.set(bucket, seen);
  }
  const files = opened.get(bucket) ?? new Map<string, PMTiles>();
  for (const key of files.keys()) if (!seen.keys.includes(key)) files.delete(key);
  opened.set(bucket, files);
  return seen.keys.map((key) => {
    // ResolvedValueCache, never the default SharedPromiseCache: on Workers a promise started by one
    // request and awaited by another can hang forever.
    const file = files.get(key) ?? new PMTiles(r2Source(bucket, key), new ResolvedValueCache());
    files.set(key, file);
    return file;
  });
}

/** The first region (by file name) that covers the tile and holds it; null when none does. */
export async function tile(z: number, x: number, y: number): Promise<ArrayBuffer | null> {
  const bucket = mapsBucket();
  if (!bucket) return null;
  const box = tileBox(z, x, y);
  let failure: unknown;
  const files = await regions(bucket);
  // Nothing to read is an error, not "no tile": a 404 is remembered by browsers, and a file about to be uploaded must not be.
  if (!files.length) throw new Error("map bucket holds no .pmtiles file");
  for (const file of files) {
    // One unreadable file must not hide the others, but if nothing else has the tile this is an error, not "no tile".
    try {
      const header = await file.getHeader();
      if (z < header.minZoom || z > header.maxZoom || !overlaps(box, header)) continue;
      const found = await file.getZxy(z, x, y);
      if (found) return found.data;
    } catch (e) {
      failure = e;
    }
  }
  if (failure) throw failure;
  return null;
}

export async function hasTiles(): Promise<boolean> {
  const bucket = mapsBucket();
  if (!bucket) return false;
  try {
    for (const file of await regions(bucket)) {
      try {
        await file.getHeader();
        return true;
      } catch (e) {
        console.error(`map file unreadable: ${(e as Error).message}`);
      }
    }
    console.error("map bucket holds no readable .pmtiles file");
  } catch (e) {
    console.error(`map bucket unreadable: ${(e as Error).message}`);
  }
  return false;
}

export async function asset(key: string, contentType: string): Promise<Response> {
  try {
    const object = await mapsBucket()?.get(key);
    if (!object) return new Response("Not found", { status: 404 });
    return new Response(await object.arrayBuffer(), { headers: { ...MAP_HEADERS, "content-type": contentType } });
  } catch (e) {
    console.error(`map asset failed: ${(e as Error).message}`);
    return new Response("Map asset unavailable", { status: 502 });
  }
}
