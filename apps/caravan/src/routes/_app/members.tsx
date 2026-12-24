import { ConfirmDialog } from "@foundry/ui/admin/confirm-dialog";
import { CreateDialog } from "@foundry/ui/admin/create-dialog";
import { PageHeader } from "@foundry/ui/admin/page-header";
import { ResourceTable } from "@foundry/ui/admin/resource-table";
import { confirmAction, runAction } from "@foundry/ui/admin/run-action";
import { createFileRoute, useRouter } from "@tanstack/react-router";
import { useState } from "react";
import { errorText } from "../../components/lib/error-text";
import { requirePage } from "../../components/lib/require-page";
import { InviteForm } from "../../components/invite-form";
import { ROLE_LABEL, RoleSelect } from "../../components/role-select";
import { cancelInviteFn, getMembers, removeMemberFn, setRoleFn } from "../../console/members.fns";
import type { MembersPage } from "../../shared/console";

export const Route = createFileRoute("/_app/members")({
  beforeLoad: ({ context }) => requirePage(context.shell, "/members"),
  loader: () => getMembers(),
  component: Members,
});

type Leaving = { title: string; confirmLabel: string; done: string; run: () => Promise<unknown> };

function Members() {
  const { members, invites, assignable } = Route.useLoaderData();
  const router = useRouter();
  const reload = () => router.invalidate();
  const [leaving, setLeaving] = useState<Leaving | null>(null);
  return (
    <>
      <PageHeader
        crumbs={[{ label: "Members" }]}
        actions={
          <CreateDialog trigger="Invite member" title="Invite member">
            {(done) => <InviteForm roles={assignable} done={() => void reload().then(done)} />}
          </CreateDialog>
        }
      />
      <ResourceTable<MembersPage["members"][number]>
        label="Members"
        rows={members}
        rowKey={(m) => m.id}
        rowLabel={(m) => m.email}
        empty="Nobody yet."
        columns={[
          { header: "Name", cell: (m) => m.name },
          { header: "Email", cell: (m) => m.email, secondary: true },
          {
            header: "Role",
            cell: (m) =>
              m.manageable && m.role ? (
                <RoleSelect
                  label={`Role of ${m.email}`}
                  value={m.role}
                  roles={assignable}
                  onChange={(role) => void runAction(() => setRoleFn({ data: { memberId: m.id, role } }), "Role changed", reload, errorText)}
                />
              ) : m.role ? (
                ROLE_LABEL[m.role]
              ) : (
                "No role"
              ),
          },
        ]}
        menu={(m) => [
          {
            label: "Remove",
            destructive: true,
            hidden: !m.manageable,
            onSelect: () =>
              setLeaving({ title: `Remove ${m.email}?`, confirmLabel: "Remove member", done: "Member removed", run: () => removeMemberFn({ data: { memberId: m.id } }) }),
          },
        ]}
      />
      {invites.length ? (
        <>
          <h2 className="px-4 pt-8 pb-2 text-base font-semibold">Waiting to join</h2>
          <ResourceTable<MembersPage["invites"][number]>
            label="Invites"
            rows={invites}
            rowKey={(i) => i.id}
            rowLabel={(i) => i.email}
            empty="No open invites."
            columns={[
              { header: "Email", cell: (i) => i.email },
              { header: "Role", cell: (i) => (i.role ? ROLE_LABEL[i.role] : "No role") },
            ]}
            menu={(i) => [
              {
                label: "Cancel invite",
                destructive: true,
                hidden: !i.cancellable,
                onSelect: () =>
                  setLeaving({
                    title: `Cancel the invite for ${i.email}?`,
                    confirmLabel: "Cancel invite",
                    done: "Invite cancelled",
                    run: () => cancelInviteFn({ data: { invitationId: i.id } }),
                  }),
              },
            ]}
          />
        </>
      ) : null}
      <ConfirmDialog
        open={leaving !== null}
        onOpenChange={(open) => !open && setLeaving(null)}
        title={leaving?.title ?? ""}
        confirmLabel={leaving?.confirmLabel ?? "Confirm"}
        dismissLabel="Keep"
        onConfirm={async () => {
          if (leaving) await confirmAction(leaving.run, leaving.done, reload, errorText);
          setLeaving(null);
        }}
      />
    </>
  );
}
