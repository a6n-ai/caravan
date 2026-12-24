import { FormError } from "@foundry/ui/admin/form-error";
import { PageHeader } from "@foundry/ui/admin/page-header";
import { SettingsCard } from "@foundry/ui/admin/settings-card";
import { Button } from "@foundry/ui/button";
import { Label } from "@foundry/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@foundry/ui/select";
import { createFileRoute, redirect } from "@tanstack/react-router";
import { useState } from "react";
import { Field } from "../../components/field";
import { useSubmit } from "../../components/lib/use-submit";
import { createWorkspaceFn } from "../../console/organization.fns";
import { REGIONS, type Region } from "../../shared/workspace";

export const Route = createFileRoute("/_app/workspaces_/new")({
  beforeLoad: ({ context }) => {
    if (!context.shell.canCreateWorkspace) throw redirect({ to: "/" });
  },
  component: NewWorkspace,
});

const shortName = (name: string) => name.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 48);

function NewWorkspace() {
  const [name, setName] = useState("");
  // Follows the name until the person types their own.
  const [slug, setSlug] = useState<string | null>(null);
  const [region, setRegion] = useState<Region | null>(null);
  const chosen = slug ?? shortName(name);
  const { pending, error, onSubmit } = useSubmit(async () => {
    await createWorkspaceFn({ data: { name: name.trim(), slug: chosen, region: region! } });
    window.location.assign("/");
  });
  return (
    <>
      <PageHeader crumbs={[{ label: "New workspace" }]} description="A separate space with its own people, drivers and deliveries." />
      <form method="post" onSubmit={onSubmit} className="max-w-xl px-4 pb-8">
        <SettingsCard
          title="Workspace"
          footer="Where the business is cannot be changed later."
          action={
            <Button type="submit" disabled={pending || !name.trim() || !chosen || !region}>
              Create workspace
            </Button>
          }
        >
          <div className="grid gap-4">
            <Field label="Name" name="name" required maxLength={64} value={name} onChange={(e) => setName(e.target.value)} />
            <Field label="Short name" name="slug" required maxLength={48} pattern="[a-z0-9]+(-[a-z0-9]+)*" value={chosen} onChange={(e) => setSlug(e.target.value)} />
            <div className="grid gap-1.5">
              <Label>Where is the business?</Label>
              <Select value={region} onValueChange={(next) => setRegion(next as Region)}>
                <SelectTrigger aria-label="Where is the business?">
                  <SelectValue>{region ? REGIONS[region] : "Choose a part of the world"}</SelectValue>
                </SelectTrigger>
                <SelectContent>
                  {Object.entries(REGIONS).map(([key, label]) => (
                    <SelectItem key={key} value={key}>
                      {label}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            <FormError error={error} />
          </div>
        </SettingsCard>
      </form>
    </>
  );
}
