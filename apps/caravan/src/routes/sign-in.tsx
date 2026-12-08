import { FormError } from "@foundry/console/form-error";
import { Button } from "@foundry/ui/button";
import { createFileRoute, Link, redirect } from "@tanstack/react-router";
import { AuthCard, QUIET_LINK } from "../components/auth-card";
import { Field } from "../components/field";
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
    <AuthCard title="Sign in to Caravan" description={reset ? "Your password is set. Sign in with it." : undefined}>
      <form method="post" onSubmit={onSubmit} className="grid gap-3">
        <Field label="Email" name="email" type="email" autoComplete="email" required />
        <Field label="Password" name="password" type="password" autoComplete="current-password" required />
        <FormError error={error} />
        <Button type="submit" disabled={pending}>
          Sign in
        </Button>
      </form>
      <Link to="/forgot-password" className={QUIET_LINK}>
        Forgot your password, or signing in for the first time?
      </Link>
    </AuthCard>
  );
}
