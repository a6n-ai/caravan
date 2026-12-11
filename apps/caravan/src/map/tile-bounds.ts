/** Checks the real tile-pyramid bounds, not a digit count, which rejects valid tiles above zoom 9. */
export const MAX_TILE_ZOOM = 22;

export function isValidTile(z: string, x: string, y: string): boolean {
  if (!/^\d{1,2}$/.test(z) || !/^\d{1,7}$/.test(x) || !/^\d{1,7}$/.test(y)) return false;
  const zoom = Number(z);
  if (zoom > MAX_TILE_ZOOM) return false;
  const limit = 2 ** zoom;
  return Number(x) < limit && Number(y) < limit;
}

export type Box = { west: number; south: number; east: number; north: number };

/** The longitude/latitude rectangle a tile covers (Web Mercator). */
export function tileBox(z: number, x: number, y: number): Box {
  const n = 2 ** z;
  const lat = (row: number) => (Math.atan(Math.sinh(Math.PI * (1 - (2 * row) / n))) * 180) / Math.PI;
  return { west: (x / n) * 360 - 180, east: ((x + 1) / n) * 360 - 180, north: lat(y), south: lat(y + 1) };
}

/** Whether a file's bounds (pmtiles header) touch the tile; edges count, so a tile on a seam is tried in both files. */
export function overlaps(box: Box, bounds: { minLon: number; minLat: number; maxLon: number; maxLat: number }): boolean {
  return box.west <= bounds.maxLon && box.east >= bounds.minLon && box.south <= bounds.maxLat && box.north >= bounds.minLat;
}
