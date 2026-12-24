import { createFileRoute, redirect } from "@tanstack/react-router";
import { requirePage } from "../../components/lib/require-page";

export const Route = createFileRoute("/_app/settings/")({
  beforeLoad: ({ context }) => {
    requirePage(context.shell, "/settings");
    throw redirect({ to: "/settings/delivery" });
  },
});
