import { AuthButton } from "@foundry/ui/admin/auth-card";
import { createFileRoute, redirect, useNavigate } from "@tanstack/react-router";
import { AuthCard } from "../components/auth-card";
import { signOut } from "../components/lib/auth-fetch";
import { openOrganization } from "../components/org-switcher";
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
  const navigate = useNavigate();
  return (
    <AuthCard
      title={shell.organization?.name ?? "Caravan"}
      description={shell.organization ? "Your route page is coming soon." : "You are not part of a team yet. Ask whoever runs it for an invite."}
    >
      {shell.organizations
        .filter((o) => o.id !== shell.organization?.id)
        .map((o) => (
          <AuthButton key={o.id} variant="outline" onClick={() => void openOrganization(o.id)}>
            Open {o.name}
          </AuthButton>
        ))}
      {shell.organization ? (
        <AuthButton variant="outline" onClick={() => void navigate({ to: "/account" })}>
          Your account
        </AuthButton>
      ) : null}
      <AuthButton variant="outline" onClick={() => void signOut()}>
        Sign out
      </AuthButton>
    </AuthCard>
  );
}
