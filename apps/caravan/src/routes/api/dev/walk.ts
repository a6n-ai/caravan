import { createFileRoute } from "@tanstack/react-router";
import { env } from "cloudflare:workers";
import { memoryMail } from "../../../auth/mailers";

// Local walk-through only: reads the mail the memory mailer kept, which holds sign-in links.
// Two locks: the build replaces DEV with false, and the mailer must be the in-memory one.
const open = () => import.meta.env.DEV && env.MAILER === "memory";

export const Route = createFileRoute("/api/dev/walk")({
  server: { handlers: { GET: () => (open() ? Response.json(memoryMail) : new Response("Not found", { status: 404 })) } },
});
