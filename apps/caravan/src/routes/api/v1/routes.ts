import { createFileRoute } from "@tanstack/react-router";
import { env } from "cloudflare:workers";
import { apiRoute } from "../../../api/route";
import { listRoutes } from "../../../services/routes-api";

export const Route = createFileRoute("/api/v1/routes")({
  server: {
    handlers: {
      GET: apiRoute(async (key, request) => Response.json(await listRoutes(env, key, new URL(request.url).searchParams.get("date")))),
    },
  },
});
