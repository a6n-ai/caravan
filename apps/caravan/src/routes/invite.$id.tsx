import { AuthButton, AuthForm, authLink } from "@foundry/ui/admin/auth-card";
import { FormError } from "@foundry/ui/admin/form-error";
import { buttonVariants } from "@foundry/ui/button";
import { createFileRoute, Link } from "@tanstack/react-router";
import { AuthCard } from "../components/auth-card";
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
        <Link to="/sign-in" search={{ redirect: `/invite/${id}` }} className={buttonVariants({ size: "lg", className: "h-11 w-full text-base" })}>
          Sign in
        </Link>
        <Link to="/forgot-password" className={authLink}>
          First time here? Set your password
        </Link>
      </AuthCard>
    );

  if (!invite)
    return (
      <AuthCard title="This invite cannot be used" description={`It is not for ${email}, or it is no longer open.`}>
        <AuthButton onClick={() => void signOut()}>Sign in with another address</AuthButton>
        <Link to="/" className={authLink}>
          Continue as {email}
        </Link>
      </AuthCard>
    );

  return (
    <AuthCard title={`Join ${invite.organizationName}`} description={invite.role ? `You are invited as ${ROLE_LABEL[invite.role].toLowerCase()}.` : undefined}>
      <AuthForm method="post" onSubmit={onSubmit}>
        <FormError error={error} />
        <AuthButton type="submit" disabled={pending}>
          Accept invite
        </AuthButton>
      </AuthForm>
    </AuthCard>
  );
}
