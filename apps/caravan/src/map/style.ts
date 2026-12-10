import { layers, namedFlavor } from "@protomaps/basemaps";

/** Used when our map file cannot be read: the basemap downgrades instead of the page showing an empty box. */
const OSM_FALLBACK = {
  version: 8,
  sources: {
    osm: {
      type: "raster",
      tiles: ["https://tile.openstreetmap.org/{z}/{x}/{y}.png"],
      tileSize: 256,
      maxzoom: 19,
      attribution: '© <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors',
    },
  },
  layers: [{ id: "osm", type: "raster", source: "osm" }],
};

// Absolute and not from request.url: MapLibre parses tile templates with `new URL()`, and behind
// a proxy request.url can be the internal bind address.
export function mapStyle(origin: string, hasTiles: boolean): object {
  if (!hasTiles) return OSM_FALLBACK;
  return {
    version: 8,
    glyphs: `${origin}/api/map/glyphs/{fontstack}/{range}.pbf`,
    // MapLibre appends .json/.png/@2x.png to the sprite base itself.
    sprite: `${origin}/api/map/sprites/sprites`,
    sources: {
      protomaps: {
        type: "vector",
        tiles: [`${origin}/api/map/tiles/{z}/{x}/{y}`],
        maxzoom: 15,
        attribution: '<a href="https://protomaps.com">Protomaps</a> © <a href="https://openstreetmap.org">OpenStreetMap</a>',
      },
    },
    layers: layers("protomaps", namedFlavor("light"), { lang: "en" }),
  };
}
