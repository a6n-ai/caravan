import { TeamsScreen } from "@foundry/ui/admin/org/teams";
import { PageHeader } from "@foundry/ui/admin/page-header";
import { createFileRoute, useRouter } from "@tanstack/react-router";
import { errorText } from "../../components/lib/error-text";
import { requirePage } from "../../components/lib/require-page";
import { addTeamMemberFn, createTeamFn, getTeams, removeTeamFn, removeTeamMemberFn, renameTeamFn } from "../../console/teams.fns";

export const Route = createFileRoute("/_app/settings/teams")({
  beforeLoad: ({ context }) => requirePage(context.shell, "/settings/teams"),
  loader: () => getTeams(),
  component: Teams,
});

const ok = async (done: Promise<unknown>) => {
  await done;
  return { ok: true as const };
};

function Teams() {
  const { teams, people } = Route.useLoaderData();
  const router = useRouter();
  return (
    <>
      <PageHeader crumbs={[{ label: "Settings", to: "/settings" }, { label: "Teams" }]} />
      <TeamsScreen
        teams={teams}
        people={people}
        canCreate
        canDelete
        errorText={errorText}
        onChanged={() => router.invalidate()}
        actions={{
          create: (name) => ok(createTeamFn({ data: { name } })),
          rename: (teamId, name) => ok(renameTeamFn({ data: { teamId, name } })),
          remove: (teamId) => ok(removeTeamFn({ data: { teamId } })),
          addMember: (teamId, userId) => ok(addTeamMemberFn({ data: { teamId, userId } })),
          removeMember: (teamId, userId) => ok(removeTeamMemberFn({ data: { teamId, userId } })),
        }}
      />
    </>
  );
}
