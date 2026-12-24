import { createFileRoute, redirect } from "@tanstack/react-router";

// Members moved under Settings; old links and bookmarks still work.
export const Route = createFileRoute("/_app/members")({
  beforeLoad: () => {
    throw redirect({ to: "/settings/members" });
  },
});
