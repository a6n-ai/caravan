import { PageLoading } from "@foundry/navigation/page-loading";
import { DetailsScreen } from "@foundry/ui/admin/org/details";
import { ConfirmDialog } from "@foundry/ui/admin/confirm-dialog";
import { PageHeader } from "@foundry/ui/admin/page-header";
import { SettingsCard } from "@foundry/ui/admin/settings-card";
import { toast } from "@foundry/ui/toast";
import { createFileRoute, useRouter } from "@tanstack/react-router";
import { errorText } from "../../components/lib/error-text";
import { requirePage } from "../../components/lib/require-page";
import { deleteWorkspaceFn, getWorkspace, renameWorkspaceFn } from "../../console/organization.fns";

// Also shown while the page loads.
const Header = () => <PageHeader crumbs={[{ label: "Settings" }]} description="Your workspace name." />;

export const Route = createFileRoute("/_app/settings/")({
  beforeLoad: ({ context }) => requirePage(context.shell, "/settings"),
  loader: () => getWorkspace(),
  pendingComponent: () => (
    <>
      <Header />
      <PageLoading layout="form" className="px-4 pb-4" />
    </>
  ),
  component: General,
});

function General() {
  const { name, slug, canDelete } = Route.useLoaderData();
  const router = useRouter();
  return (
    <>
      <Header />
      <DetailsScreen
        fields={[{ key: "name", label: "Workspace name", maxLength: 64, required: true }]}
        values={{ name }}
        description={`The name shown in the workspace switcher. Short name: ${slug}`}
        canEdit
        errorText={errorText}
        onChanged={() => router.invalidate()}
        onSave={async (values) => {
          await renameWorkspaceFn({ data: { name: values.name } });
          return { ok: true };
        }}
      />
      {canDelete ? (
        <div className="px-4 pb-8">
          <SettingsCard
            title="Delete workspace"
            description="Only a workspace with no deliveries and no drivers can be deleted."
            action={
              <ConfirmDialog
                trigger="Delete workspace"
                title={`Delete ${name}?`}
                description="Everyone in it loses access. This cannot be undone."
                confirmLabel="Delete workspace"
                typed={slug}
                onConfirm={async () => {
                  try {
                    await deleteWorkspaceFn({ data: { slug } });
                    // A full load: everything on screen belonged to the workspace that is gone.
                    window.location.assign("/");
                  } catch (err) {
                    toast.error(errorText(err));
                  }
                }}
              />
            }
          />
        </div>
      ) : null}
    </>
  );
}
