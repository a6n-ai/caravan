import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@foundry/ui/card";
import type { ReactNode } from "react";

export const QUIET_LINK = "text-sm text-muted-foreground underline-offset-4 hover:underline";

export function AuthCard({ title, description, children }: { title: string; description?: string; children?: ReactNode }) {
  return (
    <main className="flex min-h-svh items-center justify-center p-4">
      <Card className="w-full max-w-sm">
        <CardHeader>
          <CardTitle>
            <h1>{title}</h1>
          </CardTitle>
          {description ? <CardDescription>{description}</CardDescription> : null}
        </CardHeader>
        <CardContent className="grid gap-3">{children}</CardContent>
      </Card>
    </main>
  );
}
