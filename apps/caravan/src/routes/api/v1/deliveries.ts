import { createFileRoute } from "@tanstack/react-router";
import { env } from "cloudflare:workers";
import { apiRoute, deliveriesOf } from "../../../api/route";
import { listDeliveries, putDeliveries } from "../../../services/deliveries";

export const Route = createFileRoute("/api/v1/deliveries")({
  server: {
    handlers: {
      GET: apiRoute(async (key, request) => Response.json({ deliveries: await listDeliveries(env, key, new URL(request.url).searchParams.get("date")) })),
      PUT: apiRoute(async (key, request) => Response.json({ results: await putDeliveries(env, key, await deliveriesOf(request)) })),
    },
  },
});
