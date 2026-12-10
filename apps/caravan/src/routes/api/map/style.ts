import { createFileRoute } from "@tanstack/react-router";
import { env } from "cloudflare:workers";
import { otherMethods } from "../../../map/other-methods";
import { hasTiles, MAP_HEADERS } from "../../../map/protomaps";
import { mapStyle } from "../../../map/style";

// Short, unlike the assets: the style embeds absolute URLs, and a bad one cached for a day could not be reached by any redeploy.
const STYLE_CACHE = "public, max-age=300, stale-while-revalidate=3600";

export const Route = createFileRoute("/api/map/style")({
  server: {
    handlers: {
      ANY: otherMethods,
      GET: async () => {
        const tiles = await hasTiles();
        // Never stored when it is the fallback: one failed read would otherwise serve it to everyone from the edge.
        return Response.json(mapStyle(env.BETTER_AUTH_URL, tiles), { headers: { ...MAP_HEADERS, "cache-control": tiles ? STYLE_CACHE : "no-store" } });
      },
    },
  },
});
