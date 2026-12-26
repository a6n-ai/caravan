import { Badge } from "@foundry/ui/admin/badge";
import { ConfirmDialog } from "@foundry/ui/admin/confirm-dialog";
import { CreateDialog } from "@foundry/ui/admin/create-dialog";
import { EmptyState } from "@foundry/ui/admin/empty-state";
import { FilterMenu } from "@foundry/ui/admin/filter-menu";
import { PageLoading } from "@foundry/navigation/page-loading";
import { PageHeader } from "@foundry/ui/admin/page-header";
import { ResourceTable } from "@foundry/ui/admin/resource-table";
import { confirmAction, runAction } from "@foundry/ui/admin/run-action";
import { SettingsCard } from "@foundry/ui/admin/settings-card";
import { SearchInput, Toolbar } from "@foundry/ui/admin/toolbar";
import { Button } from "@foundry/ui/button";
import { createFileRoute, useRouter } from "@tanstack/react-router";
import { Users } from "lucide-react";
import { useState } from "react";
import { errorText } from "../../components/lib/error-text";
import { requirePage } from "../../components/lib/require-page";
import { ROLE_LABEL } from "../../components/role-select";
import { TeamNameForm } from "../../components/team-name-form";
import { addTeamMemberFn, getTeams, removeTeamFn, removeTeamMemberFn, renameTeamFn } from "../../console/teams.fns";
import type { TeamsPage } from "../../shared/console";

export const Route = createFileRoute("/_app/settings/teams_/$teamId")({
  beforeLoad: ({ context }) => requirePage(context.shell, "/settings/teams"),
  loader: () => getTeams(),
  pendingComponent: () => (
    <>
      <PageHeader crumbs={[{ label: "Settings", to: "/settings" }, { label: "Teams", to: "/settings/teams" }]} />
      <PageLoading layout="list" className="px-4 pb-4" />
    </>
  ),
  component: Team,
});

type Person = TeamsPage["people"][number];

const FACETS = [{ key: "membership", label: "Membership", options: [{ value: "in", label: "In this team" }, { value: "out", label: "Not in this team" }] }];

function Team() {
  const { teams, people } = Route.useLoaderData();
  const { teamId } = Route.useParams();
  const router = useRouter();
  const reload = () => router.invalidate();
  const [query, setQuery] = useState("");
  const [filter, setFilter] = useState<{ membership?: string }>({});
  const [renaming, setRenaming] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const team = teams.find((t) => t.id === teamId);
  const crumbs = [{ label: "Settings", to: "/settings" }, { label: "Teams", to: "/settings/teams" }, { label: team?.name ?? "Team" }];
  if (!team)
    return (
      <>
        <PageHeader crumbs={crumbs} />
        <EmptyState icon={Users} title="No such team" description="It may have been deleted." />
      </>
    );

  const inTeam = new Set(team.members.map((m) => m.userId));
  const needle = query.trim().toLowerCase();
  const rows = people
    .filter((p) => (!needle || `${p.name} ${p.email}`.toLowerCase().includes(needle)) && (!filter.membership || (filter.membership === "in") === inTeam.has(p.id)))
    .sort((a, b) => Number(inTeam.has(b.id)) - Number(inTeam.has(a.id)));
  const toggle = (userId: string) => {
    const on = !inTeam.has(userId);
    const change = on ? addTeamMemberFn : removeTeamMemberFn;
    return runAction(() => change({ data: { teamId, userId } }), on ? "Added to team" : "Removed from team", reload, errorText);
  };

  return (
    <>
      <PageHeader
        crumbs={crumbs}
        badge={team.locked ? <Badge variant="neutral">Managed by roles</Badge> : undefined}
        description={`${inTeam.size} of ${people.length} people are in this team.`}
        actions={team.locked ? undefined : <Button variant="outline" onClick={() => setRenaming(true)}>Rename team</Button>}
      />
      <Toolbar
        search={<SearchInput value={query} onChange={setQuery} placeholder="Search members" />}
        filters={<FilterMenu facets={FACETS} value={filter} onChange={(next) => setFilter({ membership: next.membership as string | undefined })} />}
      />
      <ResourceTable<Person>
        label="People"
        rows={rows}
        rowKey={(p) => p.id}
        rowLabel={(p) => p.name}
        empty={<EmptyState icon={Users} title="No one matches" description="Try a different name or filter." />}
        columns={[
          { header: "Name", kind: "name", cell: (p) => p.name },
          { header: "Email", secondary: true, cell: (p) => p.email },
          { header: "Role", cell: (p) => (p.role ? <Badge variant="outline">{ROLE_LABEL[p.role]}</Badge> : "No role") },
          { header: "Team", cell: (p) => (inTeam.has(p.id) ? <Badge variant="success">In team</Badge> : "—") },
        ]}
        menu={(p) => [{ label: inTeam.has(p.id) ? "Remove from team" : "Add to team", hidden: team.locked, onSelect: () => void toggle(p.id) }]}
      />
      {team.locked ? null : (
        <div className="px-4 pb-8">
          <SettingsCard
            title="Delete team"
            description="Its people stay in the workspace."
            action={<Button variant="destructive" onClick={() => setDeleting(true)}>Delete team</Button>}
          />
        </div>
      )}
      <CreateDialog title="Rename team" open={renaming} onOpenChange={setRenaming}>
        {(done) => (
          <TeamNameForm
            initial={team.name}
            label="Save"
            save={async (name) => {
              await renameTeamFn({ data: { teamId, name } });
              await reload();
              done();
            }}
          />
        )}
      </CreateDialog>
      <ConfirmDialog
        open={deleting}
        onOpenChange={setDeleting}
        title={`Delete ${team.name}?`}
        description="Its people stay in the workspace."
        confirmLabel="Delete team"
        onConfirm={async () => {
          await confirmAction(() => removeTeamFn({ data: { teamId } }), "Team deleted", () => router.navigate({ to: "/settings/teams" }), errorText);
          setDeleting(false);
        }}
      />
    </>
  );
}
