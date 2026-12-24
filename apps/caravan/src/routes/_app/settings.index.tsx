import { DetailsScreen } from "@foundry/ui/admin/org/details";
import { PageHeader } from "@foundry/ui/admin/page-header";
import { createFileRoute, useRouter } from "@tanstack/react-router";
import { errorText } from "../../components/lib/error-text";
import { requirePage } from "../../components/lib/require-page";
import { getWorkspace, renameWorkspaceFn } from "../../console/organization.fns";

export const Route = createFileRoute("/_app/settings/")({
  beforeLoad: ({ context }) => requirePage(context.shell, "/settings"),
  loader: () => getWorkspace(),
  component: General,
});

function General() {
  const { name } = Route.useLoaderData();
  const router = useRouter();
  return (
    <>
      <PageHeader crumbs={[{ label: "Settings" }]} description="Your workspace name." />
      <DetailsScreen
        fields={[{ key: "name", label: "Workspace name", maxLength: 64, required: true }]}
        values={{ name }}
        description="The name shown in the workspace switcher."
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
