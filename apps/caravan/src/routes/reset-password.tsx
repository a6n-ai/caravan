import { AuthButton, AuthField, AuthForm, authLink } from "@foundry/ui/admin/auth-card";
import { FormError } from "@foundry/ui/admin/form-error";
import { createFileRoute, Link } from "@tanstack/react-router";
import { AuthCard } from "../components/auth-card";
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
        <AuthForm method="post" onSubmit={onSubmit}>
          <AuthField label="New password" name="password" type="password" autoComplete="new-password" minLength={8} required />
          <FormError error={error} />
          <AuthButton type="submit" disabled={pending}>
            Save password
          </AuthButton>
        </AuthForm>
      ) : (
        <Link to="/forgot-password" className={authLink}>
          Send me a new link
        </Link>
      )}
    </AuthCard>
  );
}
