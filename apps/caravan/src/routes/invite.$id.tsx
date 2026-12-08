import { FormError } from "@foundry/console/form-error";
import { Button, buttonVariants } from "@foundry/ui/button";
import { createFileRoute, Link } from "@tanstack/react-router";
import { AuthCard, QUIET_LINK } from "../components/auth-card";
import { signOut } from "../components/lib/auth-fetch";
import { useSubmit } from "../components/lib/use-submit";
import { ROLE_LABEL } from "../components/role-select";
import { acceptInviteFn, getInvite, getShell } from "../console/shell.fns";

export const Route = createFileRoute("/invite/$id")({
  loader: async ({ params }) => {
    const shell = await getShell();
    return { email: shell?.user.email ?? null, invite: shell ? await getInvite({ data: { invitationId: params.id } }) : null };
  },
  component: Invite,
});

function Invite() {
  const { id } = Route.useParams();
  const { email, invite } = Route.useLoaderData();
  const { pending, error, onSubmit } = useSubmit(async () => {
    await acceptInviteFn({ data: { invitationId: id } });
    window.location.assign("/");
  });

  // Signed out, the page names no organization: the link alone proves nothing.
  if (!email)
    return (
      <AuthCard title="You are invited" description="Sign in with the address this invite was sent to.">
        <Link to="/sign-in" search={{ redirect: `/invite/${id}` }} className={buttonVariants()}>
          Sign in
        </Link>
        <Link to="/forgot-password" className={QUIET_LINK}>
          First time here? Set your password
        </Link>
      </AuthCard>
    );

  if (!invite)
    return (
      <AuthCard title="This invite cannot be used" description={`It is not for ${email}, or it is no longer open.`}>
        <Button onClick={() => void signOut()}>Sign in with another address</Button>
        <Link to="/" className={QUIET_LINK}>
          Continue as {email}
        </Link>
      </AuthCard>
    );

  return (
    <AuthCard title={`Join ${invite.organizationName}`} description={invite.role ? `You are invited as ${ROLE_LABEL[invite.role].toLowerCase()}.` : undefined}>
      <form method="post" onSubmit={onSubmit} className="grid gap-3">
        <FormError error={error} />
        <Button type="submit" disabled={pending}>
          Accept invite
        </Button>
      </form>
    </AuthCard>
  );
}
