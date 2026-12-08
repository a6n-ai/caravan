import { createFileRoute } from "@tanstack/react-router";
import { env } from "cloudflare:workers";

export const Route = createFileRoute("/api/health")({
  server: {
    handlers: {
      GET: async () => {
        const ok = await env.SECURITY_DB.prepare("SELECT 1")
          .first()
          .then(
            () => true,
            () => false,
          );
        return Response.json({ ok }, { status: ok ? 200 : 503 });
      },
    },
  },
});
