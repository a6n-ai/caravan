import { env } from "cloudflare:workers";
import { EtagMismatch, PMTiles, ResolvedValueCache, type Source } from "pmtiles";

// One file for now; a per-region file comes with the first organization outside Canada.
export const TILESET = "ontario-south.pmtiles";

export const MAP_FONTS = ["Noto Sans Regular", "Noto Sans Medium", "Noto Sans Italic", "Noto Sans Devanagari Regular v1"];

// No access-control-allow-origin: the map is only loaded by this app's own pages.
export const MAP_HEADERS = { "cache-control": "public, max-age=86400, stale-while-revalidate=604800" };

type Bucket = Pick<R2Bucket, "get">;

/** The optional MAPS binding; absent until the bucket is bound, and the map then falls back to OpenStreetMap. */
export function mapsBucket(): Bucket | null {
  return env.MAPS ?? null;
}

export function r2Source(key: string, bucket: () => Bucket | null = mapsBucket): Source {
  return {
    getKey: () => key,
    getBytes: async (offset, length, _signal, etag) => {
      const object = await bucket()?.get(key, { range: { offset, length } });
      if (!object) throw new Error(`map file missing: ${key}`);
      // A replaced file makes cached directory offsets wrong; this makes pmtiles reload them.
      if (etag && object.etag !== etag) throw new EtagMismatch();
      return { data: await object.arrayBuffer(), etag: object.etag };
    },
  };
}

// ResolvedValueCache, never the default SharedPromiseCache: on Workers a promise started by one
// request and awaited by another can hang forever.
const tileset = new PMTiles(r2Source(TILESET), new ResolvedValueCache());

export async function tile(z: number, x: number, y: number): Promise<ArrayBuffer | null> {
  if (!mapsBucket()) return null;
  return (await tileset.getZxy(z, x, y))?.data ?? null;
}

export async function hasTiles(): Promise<boolean> {
  if (!mapsBucket()) return false;
  try {
    await tileset.getHeader();
    return true;
  } catch (e) {
    console.error(`map file unreadable: ${(e as Error).message}`);
    return false;
  }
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
