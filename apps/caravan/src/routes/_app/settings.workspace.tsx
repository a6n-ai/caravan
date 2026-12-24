import { DetailsScreen } from "@foundry/ui/admin/org/details";
import { PageHeader } from "@foundry/ui/admin/page-header";
import { createFileRoute, useRouter } from "@tanstack/react-router";
import { errorText } from "../../components/lib/error-text";
import { requirePage } from "../../components/lib/require-page";
import { getWorkspace, renameWorkspaceFn } from "../../console/organization.fns";

export const Route = createFileRoute("/_app/settings/workspace")({
  beforeLoad: ({ context }) => requirePage(context.shell, "/settings/workspace"),
  loader: () => getWorkspace(),
  component: Workspace,
});

function Workspace() {
  const { name } = Route.useLoaderData();
  const router = useRouter();
  return (
    <>
      <PageHeader crumbs={[{ label: "Settings", to: "/settings" }, { label: "Workspace" }]} />
      <DetailsScreen
        fields={[{ key: "name", label: "Workspace name", maxLength: 64, required: true }]}
        values={{ name }}
        description="The name your team sees."
        canEdit
        errorText={errorText}
        onChanged={() => router.invalidate()}
        onSave={async (values) => {
          await renameWorkspaceFn({ data: { name: values.name } });
          return { ok: true };
        }}
      />
    </>
  );
}
