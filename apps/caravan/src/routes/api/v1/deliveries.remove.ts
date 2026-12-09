import { createFileRoute } from "@tanstack/react-router";
import { env } from "cloudflare:workers";
import { apiRoute, deliveriesOf } from "../../../api/route";
import { removeDeliveries } from "../../../services/deliveries";

export const Route = createFileRoute("/api/v1/deliveries/remove")({
  server: {
    handlers: {
      POST: apiRoute(async (key, request) => Response.json({ results: await removeDeliveries(env, key, await deliveriesOf(request)) })),
    },
  },
});
