import { createFileRoute } from "@tanstack/react-router";
import { env } from "cloudflare:workers";
import { apiRoute, stopsOf } from "../../../api/route";
import { listStops, putStops } from "../../../services/stops";

export const Route = createFileRoute("/api/v1/stops")({
  server: {
    handlers: {
      GET: apiRoute(async (key, request) => Response.json({ stops: await listStops(env, key, new URL(request.url).searchParams.get("date")) })),
      PUT: apiRoute(async (key, request) => Response.json({ results: await putStops(env, key, await stopsOf(request)) })),
    },
  },
});
