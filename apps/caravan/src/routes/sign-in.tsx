import { AuthButton, AuthField, AuthForm, authLink } from "@foundry/ui/admin/auth-card";
import { FormError } from "@foundry/ui/admin/form-error";
import { createFileRoute, Link, redirect } from "@tanstack/react-router";
import { AuthCard } from "../components/auth-card";
import { authPost } from "../components/lib/auth-fetch";
import { useSubmit } from "../components/lib/use-submit";
import { getShell } from "../console/shell.fns";
import { safeRedirect } from "../shared/redirect";

export const Route = createFileRoute("/sign-in")({
  validateSearch: (s: Record<string, unknown>): { redirect?: string; reset?: boolean } => ({
    redirect: typeof s.redirect === "string" ? s.redirect : undefined,
    reset: s.reset === true ? true : undefined,
  }),
  beforeLoad: async ({ search }) => {
    if (await getShell()) throw redirect({ to: safeRedirect(search.redirect) as never });
  },
  component: SignIn,
});

function SignIn() {
  const { redirect: back, reset } = Route.useSearch();
  const { pending, error, onSubmit } = useSubmit(async (form) => {
    const refused = await authPost("/sign-in/email", { email: form.get("email"), password: form.get("password") });
    // A full load, so nothing from before signing in is kept.
    if (!refused) window.location.assign(safeRedirect(back));
    return refused;
  });
  return (
    <AuthCard title="Sign in to Caravan" description={reset ? "Your password is set. Sign in with it." : undefined} footer="Access is by invite. Ask whoever runs your team.">
      <AuthForm method="post" onSubmit={onSubmit}>
        <AuthField label="Email" name="email" type="email" autoComplete="email" required />
        <AuthField label="Password" name="password" type="password" autoComplete="current-password" required />
        <FormError error={error} />
        <AuthButton type="submit" disabled={pending}>
          Sign in
        </AuthButton>
      </AuthForm>
      <Link to="/forgot-password" className={authLink}>
        Forgot your password, or signing in for the first time?
      </Link>
    </AuthCard>
  );
}
