import { createFileRoute } from "@tanstack/react-router";
import { otherMethods } from "../../../../../../map/other-methods";
import { MAP_HEADERS, mapsBucket, tile } from "../../../../../../map/protomaps";
import { isValidTile } from "../../../../../../map/tile-bounds";

export const Route = createFileRoute("/api/map/tiles/$z/$x/$y")({
  server: {
    handlers: {
      ANY: otherMethods,
      GET: async ({ params: { z, x, y } }) => {
        if (!isValidTile(z, x, y)) return new Response("Bad tile coordinates", { status: 400 });
        try {
          const bytes = await tile(Number(z), Number(x), Number(y));
          // No binding is a state that ends at the next deploy, so a browser must not remember it for a day.
          if (!bytes) return new Response("No tile", { status: 404, headers: mapsBucket() ? MAP_HEADERS : { "cache-control": "no-store" } });
          // x-protobuf, not the vector-tile type: Cloudflare compresses only the former.
          return new Response(bytes, { headers: { ...MAP_HEADERS, "content-type": "application/x-protobuf" } });
        } catch (e) {
          console.error(`map tile failed: ${(e as Error).message}`);
          return new Response("Tile unavailable", { status: 502 });
        }
      },
    },
  },
});
