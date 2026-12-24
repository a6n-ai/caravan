import { RolesScreen } from "@foundry/ui/admin/org/roles";
import { PageHeader } from "@foundry/ui/admin/page-header";
import { createFileRoute, useRouter } from "@tanstack/react-router";
import { errorText } from "../../components/lib/error-text";
import { requirePage } from "../../components/lib/require-page";
import { getRoles } from "../../console/organization.fns";

export const Route = createFileRoute("/_app/settings/roles")({
  beforeLoad: ({ context }) => requirePage(context.shell, "/settings/roles"),
  loader: () => getRoles(),
  component: Roles,
});

// The four roles are fixed, so the screen is read only and these are never called.
const never = async () => ({ ok: true as const });

function Roles() {
  const { roles, groups } = Route.useLoaderData();
  const router = useRouter();
  return (
    <>
      <PageHeader crumbs={[{ label: "Settings", to: "/settings" }, { label: "Roles" }]} />
      <RolesScreen
        roles={roles}
        groups={groups}
        mine={[]}
        canCreate={false}
        canUpdate={false}
        canDelete={false}
        showPermissions
        description="What each role can do in this workspace."
        footer="People get a role when they are invited. Change it under Members."
        actions={{ create: never, update: never, remove: never }}
        errorText={errorText}
        onChanged={() => router.invalidate()}
      />
    </>
  );
}
