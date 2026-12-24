import { AuthCard as Page, AuthText } from "@foundry/ui/admin/auth-card";
import { Link } from "@tanstack/react-router";
import type { ReactNode } from "react";

function CaravanMark() {
  return (
    <Link to="/" aria-label="Caravan home" className="flex items-center gap-2 text-base font-semibold tracking-tight">
      <span aria-hidden="true" className="size-4 rounded-full bg-foreground" />
      Caravan
    </Link>
  );
}

export function AuthCard({ title, description, footer, children }: { title: string; description?: string; footer?: string; children?: ReactNode }) {
  return (
    <Page brand={<CaravanMark />} title={title} footer={footer}>
      {description ? <AuthText>{description}</AuthText> : null}
      {children}
    </Page>
  );
}
