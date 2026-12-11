import { createFileRoute } from "@tanstack/react-router";
import { otherMethods } from "../../../../map/other-methods";
import { asset } from "../../../../map/protomaps";

// MapLibre appends .json / .png / @2x.png to the sprite base: nothing else is a real request, so the allowlist doubles as validation.
const ALLOWED = new Set(["sprites.json", "sprites.png", "sprites@2x.json", "sprites@2x.png"]);

export const Route = createFileRoute("/api/map/sprites/$file")({
  server: {
    handlers: {
      ANY: otherMethods,
      GET: ({ params: { file } }) => {
        if (!ALLOWED.has(file)) return new Response("Unknown sprite", { status: 404 });
        return asset(file.replace("sprites", "sprites/v4/light"), file.endsWith(".json") ? "application/json" : "image/png");
      },
    },
  },
});
