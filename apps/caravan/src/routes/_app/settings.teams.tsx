import { Avatar, AvatarGroup, AvatarGroupCount } from "@foundry/ui/admin/avatar";
import { Badge } from "@foundry/ui/admin/badge";
import { ConfirmDialog } from "@foundry/ui/admin/confirm-dialog";
import { CreateDialog } from "@foundry/ui/admin/create-dialog";
import { EmptyState } from "@foundry/ui/admin/empty-state";
import { FilterMenu } from "@foundry/ui/admin/filter-menu";
import { PageLoading } from "@foundry/navigation/page-loading";
import { PageHeader } from "@foundry/ui/admin/page-header";
import { ResourceTable } from "@foundry/ui/admin/resource-table";
import { confirmAction } from "@foundry/ui/admin/run-action";
import { SearchInput, Toolbar } from "@foundry/ui/admin/toolbar";
import { createFileRoute, useRouter } from "@tanstack/react-router";
import { UsersRound } from "lucide-react";
import { useState } from "react";
import { errorText } from "../../components/lib/error-text";
import { requirePage } from "../../components/lib/require-page";
import { TeamNameForm } from "../../components/team-name-form";
import { createTeamFn, getTeams, removeTeamFn, renameTeamFn } from "../../console/teams.fns";
import type { TeamsPage } from "../../shared/console";

// Also shown while the page loads.
const Header = () => <PageHeader crumbs={[{ label: "Settings", to: "/settings" }, { label: "Teams" }]} description="Groups of people who work together." />;

export const Route = createFileRoute("/_app/settings/teams")({
  beforeLoad: ({ context }) => requirePage(context.shell, "/settings/teams"),
  loader: () => getTeams(),
  pendingComponent: () => (
    <>
      <Header />
      <PageLoading layout="list" className="px-4 pb-4" />
    </>
  ),
  component: Teams,
});

type Team = TeamsPage["teams"][number];

const FACETS = [{ key: "members", label: "Members", options: [{ value: "with", label: "With members" }, { value: "none", label: "No members" }] }];

function Teams() {
  const { teams } = Route.useLoaderData();
  const router = useRouter();
  const reload = () => router.invalidate();
  const [query, setQuery] = useState("");
  const [filter, setFilter] = useState<{ members?: string }>({});
  const [renaming, setRenaming] = useState<Team | null>(null);
  const [deleting, setDeleting] = useState<Team | null>(null);
  const needle = query.trim().toLowerCase();
  const rows = teams.filter((t) => (!needle || t.name.toLowerCase().includes(needle)) && (!filter.members || (filter.members === "with") === t.members.length > 0));
  return (
    <>
      <Header />
      <Toolbar
        search={<SearchInput value={query} onChange={setQuery} placeholder="Search teams" />}
        filters={<FilterMenu facets={FACETS} value={filter} onChange={(next) => setFilter({ members: next.members as string | undefined })} />}
      >
        <CreateDialog trigger="New team" title="New team">
          {(done) => (
            <TeamNameForm
              label="Create team"
              save={async (name) => {
                await createTeamFn({ data: { name } });
                await reload();
                done();
              }}
            />
          )}
        </CreateDialog>
      </Toolbar>
      <ResourceTable<Team>
        label="Teams"
        rows={rows}
        rowKey={(t) => t.id}
        rowLabel={(t) => t.name}
        rowHref={(t) => ({ to: `/settings/teams/${t.id}` })}
        empty={<EmptyState icon={UsersRound} title={teams.length ? "No teams match" : "No teams yet"} description={teams.length ? "Try a different name or clear the filter." : "Teams group people who work together."} />}
        columns={[
          {
            header: "Team",
            kind: "name",
            cell: (t) => (
              <span className="flex flex-wrap items-center gap-2 whitespace-normal wrap-anywhere">
                {t.name}
                {t.locked ? <Badge variant="neutral">Managed by roles</Badge> : null}
              </span>
            ),
          },
          {
            header: "Members",
            cell: (t) =>
              t.members.length === 0 ? (
                "None yet"
              ) : (
                <span className="flex items-center gap-2">
                  <AvatarGroup className="gap-1 space-x-0">
                    {t.members.slice(0, 3).map((m) => (
                      <Avatar key={m.userId} size="sm" username={m.name} title={m.name} />
                    ))}
                    {t.members.length > 3 ? <AvatarGroupCount>+{t.members.length - 3}</AvatarGroupCount> : null}
                  </AvatarGroup>
                  <span className="text-muted-foreground">{t.members.length === 1 ? "1 member" : `${t.members.length} members`}</span>
                </span>
              ),
          },
        ]}
        menu={(t) => [
          { label: "Rename team", hidden: t.locked, onSelect: () => setRenaming(t) },
          { label: "Delete team", destructive: true, hidden: t.locked, onSelect: () => setDeleting(t) },
        ]}
      />
      <CreateDialog title="Rename team" open={renaming !== null} onOpenChange={(open) => !open && setRenaming(null)}>
        {(done) =>
          renaming ? (
            <TeamNameForm
              key={renaming.id}
              initial={renaming.name}
              label="Save"
              save={async (name) => {
                await renameTeamFn({ data: { teamId: renaming.id, name } });
                await reload();
                done();
              }}
            />
          ) : null
        }
      </CreateDialog>
      <ConfirmDialog
        open={deleting !== null}
        onOpenChange={(open) => !open && setDeleting(null)}
        title={`Delete ${deleting?.name ?? "this team"}?`}
        description="Its people stay in the workspace."
        confirmLabel="Delete team"
        onConfirm={async () => {
          if (deleting) await confirmAction(() => removeTeamFn({ data: { teamId: deleting.id } }), "Team deleted", reload, errorText);
          setDeleting(null);
        }}
      />
    </>
  );
}
