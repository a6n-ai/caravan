import { createFileRoute } from "@tanstack/react-router";
import { env } from "cloudflare:workers";
import { apiRoute } from "../../../api/route";
import { readSchema } from "../../../services/field-settings";

export const Route = createFileRoute("/api/v1/schema")({
  server: {
    handlers: {
      GET: apiRoute(async (key) => Response.json(await readSchema(env, key))),
    },
  },
});
