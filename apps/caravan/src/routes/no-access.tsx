import { Button } from "@foundry/ui/button";
import { createFileRoute, redirect } from "@tanstack/react-router";
import { AuthCard } from "../components/auth-card";
import { signOut } from "../components/lib/auth-fetch";
import { OrgSwitcher } from "../components/org-switcher";
import { getShell } from "../console/shell.fns";
import { pagesFor } from "../shared/pages";

export const Route = createFileRoute("/no-access")({
  beforeLoad: async () => {
    const shell = await getShell();
    if (!shell) throw redirect({ to: "/sign-in" });
    if (pagesFor(shell.roles).length) throw redirect({ to: "/" });
    return { shell };
  },
  component: NoAccess,
});

function NoAccess() {
  const { shell } = Route.useRouteContext();
  return (
    <AuthCard
      title={shell.organization?.name ?? "Caravan"}
      description={shell.organization ? "Your route page is coming soon." : "You are not part of a team yet. Ask whoever runs it for an invite."}
    >
      {shell.organizations.length > 1 || (!shell.organization && shell.organizations.length) ? <OrgSwitcher shell={shell} /> : null}
      <Button variant="outline" onClick={() => void signOut()}>
        Sign out
      </Button>
    </AuthCard>
  );
}
