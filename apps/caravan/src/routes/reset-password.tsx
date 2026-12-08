import { FormError } from "@foundry/console/form-error";
import { Button } from "@foundry/ui/button";
import { createFileRoute, Link } from "@tanstack/react-router";
import { AuthCard, QUIET_LINK } from "../components/auth-card";
import { Field } from "../components/field";
import { authPost } from "../components/lib/auth-fetch";
import { useSubmit } from "../components/lib/use-submit";

export const Route = createFileRoute("/reset-password")({
  validateSearch: (s: Record<string, unknown>): { token?: string } => ({ token: typeof s.token === "string" ? s.token : undefined }),
  component: ResetPassword,
});

function ResetPassword() {
  const { token } = Route.useSearch();
  const { pending, error, onSubmit } = useSubmit(async (form) => {
    const refused = await authPost("/reset-password", { token, newPassword: form.get("password") });
    if (!refused) window.location.assign("/sign-in?reset=true");
    return refused;
  });
  return (
    <AuthCard title="Choose a password" description={token ? "At least 8 characters." : "This link has expired or was already used."}>
      {token ? (
        <form method="post" onSubmit={onSubmit} className="grid gap-3">
          <Field label="New password" name="password" type="password" autoComplete="new-password" minLength={8} required />
          <FormError error={error} />
          <Button type="submit" disabled={pending}>
            Save password
          </Button>
        </form>
      ) : (
        <Link to="/forgot-password" className={QUIET_LINK}>
          Send me a new link
        </Link>
      )}
    </AuthCard>
  );
}
