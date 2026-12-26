import { Badge } from "@foundry/ui/admin/badge";
import { CreateDialog } from "@foundry/ui/admin/create-dialog";
import { EmptyState } from "@foundry/ui/admin/empty-state";
import { PageLoading } from "@foundry/navigation/page-loading";
import { PageHeader } from "@foundry/ui/admin/page-header";
import { ResourceTable } from "@foundry/ui/admin/resource-table";
import { SearchInput, Toolbar } from "@foundry/ui/admin/toolbar";
import { createFileRoute } from "@tanstack/react-router";
import { ShieldCheck } from "lucide-react";
import { useState } from "react";
import { requirePage } from "../../components/lib/require-page";
import { ROLE_LABEL } from "../../components/role-select";
import { getRoles } from "../../console/organization.fns";

// Also shown while the page loads.
const Header = () => <PageHeader crumbs={[{ label: "Settings", to: "/settings" }, { label: "Roles" }]} description="What each role can do in this workspace. Change a person's role under Members." />;

export const Route = createFileRoute("/_app/settings/roles")({
  beforeLoad: ({ context }) => requirePage(context.shell, "/settings/roles"),
  loader: () => getRoles(),
  pendingComponent: () => (
    <>
      <Header />
      <PageLoading layout="list" className="px-4 pb-4" />
    </>
  ),
  component: Roles,
});

// The four roles are fixed, so this is for reading only.
function Roles() {
  const { roles, groups } = Route.useLoaderData();
  const [query, setQuery] = useState("");
  const [opened, setOpened] = useState<(typeof roles)[number] | null>(null);
  const needle = query.trim().toLowerCase();
  const rows = roles.filter((r) => !needle || ROLE_LABEL[r.name].toLowerCase().includes(needle));
  return (
    <>
      <Header />
      <Toolbar search={<SearchInput value={query} onChange={setQuery} placeholder="Search roles" />} />
      <ResourceTable<(typeof roles)[number]>
        label="Roles"
        rows={rows}
        rowKey={(r) => r.name}
        rowLabel={(r) => ROLE_LABEL[r.name]}
        empty={<EmptyState icon={ShieldCheck} title="No roles match" description="Try a different name." />}
        columns={[
          { header: "Role", kind: "name", cell: (r) => ROLE_LABEL[r.name] },
          { header: "Type", cell: () => <Badge variant="outline">Built-in</Badge> },
          { header: "Members", numeric: true, cell: (r) => r.memberCount },
        ]}
        menu={(r) => [{ label: "View role", onSelect: () => setOpened(r) }]}
      />
      <CreateDialog title={opened ? ROLE_LABEL[opened.name] : "Role"} open={opened !== null} onOpenChange={(open) => !open && setOpened(null)}>
        {() => (
          <dl className="grid gap-3 text-sm">
            {groups.map((g) => {
              const held = g.actions.filter((a) => opened?.permissions.includes(a.permission));
              return held.length ? (
                <div key={g.resource}>
                  <dt className="font-medium">{g.label}</dt>
                  <dd className="text-muted-foreground">{held.map((a) => a.label).join(", ")}</dd>
                </div>
              ) : null;
            })}
          </dl>
        )}
      </CreateDialog>
    </>
  );
}
