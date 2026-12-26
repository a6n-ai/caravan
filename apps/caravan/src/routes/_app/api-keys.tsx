import { PageLoading } from "@foundry/navigation/page-loading";
import { LocalTime } from "@foundry/ui/admin/local-time";
import { ConfirmDialog } from "@foundry/ui/admin/confirm-dialog";
import { CreateDialog } from "@foundry/ui/admin/create-dialog";
import { EmptyState } from "@foundry/ui/admin/empty-state";
import { FormError } from "@foundry/ui/admin/form-error";
import { PageHeader } from "@foundry/ui/admin/page-header";
import { ResourceTable } from "@foundry/ui/admin/resource-table";
import { confirmAction } from "@foundry/ui/admin/run-action";
import { SearchInput, Toolbar } from "@foundry/ui/admin/toolbar";
import { Button } from "@foundry/ui/button";
import { createFileRoute, useRouter } from "@tanstack/react-router";
import { KeyRound } from "lucide-react";
import { useState } from "react";
import { Field } from "../../components/field";
import { errorText } from "../../components/lib/error-text";
import { requirePage } from "../../components/lib/require-page";
import { useSubmit } from "../../components/lib/use-submit";
import { createKeyFn, getApiKeys, revokeKeyFn } from "../../console/api-keys.fns";
import { APP_WINDOW_DAYS, type AppRow } from "../../shared/console";

export const Route = createFileRoute("/_app/api-keys")({
  beforeLoad: ({ context }) => requirePage(context.shell, "/api-keys"),
  loader: () => getApiKeys(),
  pendingComponent: () => (
    <>
      <PageHeader crumbs={[{ label: "Connected apps" }]} />
      <PageLoading layout="list" className="px-4 pb-4" />
    </>
  ),
  component: ApiKeys,
});

function ApiKeys() {
  const keys = Route.useLoaderData();
  const router = useRouter();
  const reload = () => router.invalidate();
  const [revoking, setRevoking] = useState<AppRow | null>(null);
  const [query, setQuery] = useState("");
  const rows = keys.filter((k) => k.name.toLowerCase().includes(query.trim().toLowerCase()));
  return (
    <>
      <PageHeader
        crumbs={[{ label: "Connected apps" }]}
        description="Apps that send you deliveries."
      />
      <Toolbar search={<SearchInput value={query} onChange={setQuery} placeholder="Search apps" />}>
        <CreateDialog trigger="Connect an app" title="Connect an app">
          {(done, lock) => <NewKey lock={lock} created={() => void reload()} done={done} />}
        </CreateDialog>
      </Toolbar>
      <ResourceTable<AppRow>
        label="Connected apps"
        rows={rows}
        rowKey={(k) => k.id}
        rowLabel={(k) => k.name}
        empty={<EmptyState icon={KeyRound} title={keys.length ? "No apps match" : "No apps connected yet"} description={keys.length ? "Try a different name." : "Connect an app to let it send deliveries."} />}
        columns={[
          {
            header: "Name",
            // Phones hide the other columns; the name wraps so the row menu stays on screen.
            cell: (k) => (
              <div className="whitespace-normal wrap-anywhere">
                {k.name}
                <p className="text-xs text-muted-foreground sm:hidden">
                  {k.lastAt ? (
                    <>
                      Last delivery: <LocalTime at={new Date(k.lastAt).getTime()} time />
                    </>
                  ) : (
                    "No deliveries yet"
                  )}
                </p>
              </div>
            ),
          },
          { header: "Starts with", cell: (k) => (k.start ? <code>{k.start}</code> : ""), secondary: true },
          { header: "Last delivery received", cell: (k) => (k.lastAt ? <LocalTime at={new Date(k.lastAt).getTime()} time /> : "Nothing yet"), secondary: true },
          { header: `Deliveries (${APP_WINDOW_DAYS} days)`, cell: (k) => k.deliveries, numeric: true, secondary: true },
          { header: "Created", cell: (k) => <LocalTime at={new Date(k.createdAt).getTime()} />, secondary: true },
        ]}
        menu={(k) => [{ label: "Revoke", destructive: true, onSelect: () => setRevoking(k) }]}
      />
      <ConfirmDialog
        open={revoking !== null}
        onOpenChange={(open) => !open && setRevoking(null)}
        title={`Revoke ${revoking?.name ?? "this key"}?`}
        description="Anything using it stops working at once."
        confirmLabel="Revoke key"
        onConfirm={async () => {
          if (revoking) await confirmAction(() => revokeKeyFn({ data: { id: revoking.id } }), "Key revoked", reload, errorText);
          setRevoking(null);
        }}
      />
    </>
  );
}

// The secret lives only in this component's state: closing the dialog forgets it.
function NewKey({ lock, created, done }: { lock: (locked: boolean) => void; created: () => void; done: () => void }) {
  const [secret, setSecret] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  const { pending, error, onSubmit } = useSubmit(async (form) => {
    const made = await createKeyFn({ data: { name: String(form.get("name")) } });
    lock(true);
    setSecret(made.secret);
    created();
  });
  if (secret)
    return (
      <div className="grid gap-3">
        <p className="text-sm text-muted-foreground">Copy it now. It will not be shown again.</p>
        <code className="rounded-md border bg-muted p-3 text-sm break-all">{secret}</code>
        <div className="flex justify-end gap-2">
          <Button variant="outline" onClick={() => void navigator.clipboard.writeText(secret).then(() => setCopied(true))}>
            {copied ? "Copied" : "Copy key"}
          </Button>
          <Button onClick={done}>Done</Button>
        </div>
      </div>
    );
  return (
    <form method="post" onSubmit={onSubmit} className="grid gap-3">
      <Field label="Name" name="name" maxLength={32} placeholder="Online shop" required />
      <FormError error={error} />
      <div className="flex justify-end">
        <Button type="submit" disabled={pending}>
          Create key
        </Button>
      </div>
    </form>
  );
}
