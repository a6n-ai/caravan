import { NotFoundError } from "@foundry/commons/errors";
import { createFileRoute } from "@tanstack/react-router";
import { env } from "cloudflare:workers";
import { eq } from "drizzle-orm";
import { apiRoute } from "../../../api/route";
import { securityDb } from "../../../db/security/client";
import { organization } from "../../../db/security/schema";

export const Route = createFileRoute("/api/v1/me")({
  server: {
    handlers: {
      GET: apiRoute(async ({ organizationId }) => {
        const [row] = await securityDb(env).select({ name: organization.name }).from(organization).where(eq(organization.id, organizationId));
        if (!row) throw new NotFoundError();
        return Response.json({ organizationId, name: row.name });
      }),
    },
  },
});
