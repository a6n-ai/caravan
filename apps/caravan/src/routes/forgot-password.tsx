import { AuthButton, AuthField, AuthForm, authLink } from "@foundry/ui/admin/auth-card";
import { FormError } from "@foundry/ui/admin/form-error";
import { createFileRoute, Link } from "@tanstack/react-router";
import { useState } from "react";
import { AuthCard } from "../components/auth-card";
import { authPost } from "../components/lib/auth-fetch";
import { useSubmit } from "../components/lib/use-submit";

export const Route = createFileRoute("/forgot-password")({ component: ForgotPassword });

function ForgotPassword() {
  const [sent, setSent] = useState(false);
  const { pending, error, onSubmit } = useSubmit(async (form) => {
    const refused = await authPost("/request-password-reset", { email: form.get("email") });
    if (!refused) setSent(true);
    return refused;
  });
  return (
    <AuthCard title="Set your password" description={sent ? "If that address has an account, a link is on its way. It works for one hour." : "We will email you a link."}>
      {sent ? null : (
        <AuthForm method="post" onSubmit={onSubmit}>
          <AuthField label="Email" name="email" type="email" autoComplete="email" required />
          <FormError error={error} />
          <AuthButton type="submit" disabled={pending}>
            Email me a link
          </AuthButton>
        </AuthForm>
      )}
      <Link to="/sign-in" className={authLink}>
        Back to sign in
      </Link>
    </AuthCard>
  );
}
