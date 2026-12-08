import { createFileRoute } from "@tanstack/react-router";
import { env } from "cloudflare:workers";
import { apiRoute, stopsOf } from "../../../api/route";
import { removeStops } from "../../../services/stops";

export const Route = createFileRoute("/api/v1/stops/remove")({
  server: {
    handlers: {
      POST: apiRoute(async (key, request) => Response.json({ results: await removeStops(env, key, await stopsOf(request)) })),
    },
  },
});
