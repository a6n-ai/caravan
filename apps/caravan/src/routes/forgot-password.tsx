import { FormError } from "@foundry/console/form-error";
import { Button } from "@foundry/ui/button";
import { createFileRoute, Link } from "@tanstack/react-router";
import { useState } from "react";
import { AuthCard, QUIET_LINK } from "../components/auth-card";
import { Field } from "../components/field";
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
        <form method="post" onSubmit={onSubmit} className="grid gap-3">
          <Field label="Email" name="email" type="email" autoComplete="email" required />
          <FormError error={error} />
          <Button type="submit" disabled={pending}>
            Email me a link
          </Button>
        </form>
      )}
      <Link to="/sign-in" className={QUIET_LINK}>
        Back to sign in
      </Link>
    </AuthCard>
  );
}
