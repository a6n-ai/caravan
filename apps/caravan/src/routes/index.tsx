import { createFileRoute, redirect } from "@tanstack/react-router";
import { getShell } from "../console/shell.fns";
import { pagesFor } from "../shared/pages";

// Where a person belongs. An open invite is looked up here because the password link cannot carry it.
export const Route = createFileRoute("/")({
  beforeLoad: async () => {
    const shell = await getShell();
    if (!shell) throw redirect({ to: "/sign-in" });
    const [first] = pagesFor(shell.roles);
    if (first) throw redirect({ to: first.to });
    if (shell.pendingInviteId) throw redirect({ to: "/invite/$id", params: { id: shell.pendingInviteId } });
    throw redirect({ to: "/no-access" });
  },
});
