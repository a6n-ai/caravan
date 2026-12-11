import { createFileRoute } from "@tanstack/react-router";
import { otherMethods } from "../../../../../map/other-methods";
import { asset, MAP_FONTS } from "../../../../../map/protomaps";

/** MapLibre requests ranges as `0-255.pbf`. */
const RANGE = /^\d{1,6}-\d{1,6}\.pbf$/;

export const Route = createFileRoute("/api/map/glyphs/$fontstack/$range")({
  server: {
    handlers: {
      ANY: otherMethods,
      GET: ({ params: { fontstack, range } }) => {
        if (!RANGE.test(range)) return new Response("Bad glyph range", { status: 400 });
        // The stack arrives percent-encoded and comma-joined; only the fonts we uploaded ever reach the bucket.
        let font: string | undefined;
        try {
          font = decodeURIComponent(fontstack).split(",")[0];
        } catch {
          font = undefined;
        }
        if (!font || !MAP_FONTS.includes(font)) return new Response("Unknown font", { status: 404 });
        return asset(`fonts/${font}/${range}`, "application/x-protobuf");
      },
    },
  },
});
