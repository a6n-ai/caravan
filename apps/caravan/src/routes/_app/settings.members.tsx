import { ConfirmDialog } from "@foundry/ui/admin/confirm-dialog";
import { type MemberSearch, MembersScreen } from "@foundry/ui/admin/org/members";
import type { MemberRow } from "@foundry/ui/admin/org/types";
import { PageHeader } from "@foundry/ui/admin/page-header";
import { ResourceTable } from "@foundry/ui/admin/resource-table";
import { confirmAction } from "@foundry/ui/admin/run-action";
import { createFileRoute, useRouter } from "@tanstack/react-router";
import { useState } from "react";
import { errorText } from "../../components/lib/error-text";
import { requirePage } from "../../components/lib/require-page";
import { ROLE_LABEL } from "../../components/role-select";
import { cancelInviteFn, getMembers, inviteFn, removeMemberFn, setRoleFn } from "../../console/members.fns";
import type { MembersPage } from "../../shared/console";
import type { OrgRole } from "../../shared/roles";

export const Route = createFileRoute("/_app/settings/members")({
  beforeLoad: ({ context }) => requirePage(context.shell, "/settings/members"),
  loader: () => getMembers(),
  component: Members,
});

type Row = MemberRow & { manageable: boolean };
type Invite = MembersPage["invites"][number];

function Members() {
  const { members, invites, assignable } = Route.useLoaderData();
  const router = useRouter();
  const reload = () => router.invalidate();
  const [search, setSearch] = useState<MemberSearch>({});
  const [cancelling, setCancelling] = useState<Invite | null>(null);
  const rows: Row[] = members.map((m) => ({
    id: m.id,
    name: m.name,
    email: m.email,
    role: m.role ?? "",
    manageable: m.manageable,
    status: "active",
    passwordSet: true,
    lastSignIn: null,
    latestInvite: null,
    inviteLink: null,
  }));
  return (
    <>
      <PageHeader crumbs={[{ label: "Settings", to: "/settings" }, { label: "Members" }]} />
      <MembersScreen<Row>
        members={rows}
        statuses={{}}
        // Your own row is already unmanageable, so the screen needs no id for "you".
        selfId=""
        roles={assignable.map((name) => ({ name, builtIn: true }))}
        canChangeRoles
        canRemove
        manageable={(m) => m.manageable}
        columns={{ invite: false, lastSignIn: false }}
        askName={false}
        defaultRole="dispatcher"
        inviteFooter="The role decides what each person can do. You can change it later."
        removeDescription={(m) => `${m.email} loses access to this workspace.`}
        emptyDescription="Invite someone above to add them."
        search={search}
        onSearch={setSearch}
        errorText={errorText}
        onChanged={reload}
        actions={{
          invite: async ({ email, role }) => {
            const { sent, inviteLink } = await inviteFn({ data: { email, role: role as OrgRole } });
            return { ok: true, sent, inviteLink };
          },
          changeRole: async (memberId, role) => {
            await setRoleFn({ data: { memberId, role: role as OrgRole } });
            return { ok: true };
          },
          remove: async (memberId) => {
            await removeMemberFn({ data: { memberId } });
            return { ok: true };
          },
        }}
      />
      {invites.length ? (
        <>
          <h2 className="px-4 pb-2 text-base font-semibold">Waiting to join</h2>
          <ResourceTable<Invite>
            label="Invites"
            rows={invites}
            rowKey={(i) => i.id}
            rowLabel={(i) => i.email}
            empty="No open invites."
            columns={[
              { header: "Email", cell: (i) => i.email },
              { header: "Role", cell: (i) => (i.role ? ROLE_LABEL[i.role] : "No role") },
            ]}
            menu={(i) => [{ label: "Cancel invite", destructive: true, hidden: !i.cancellable, onSelect: () => setCancelling(i) }]}
          />
        </>
      ) : null}
      <ConfirmDialog
        open={cancelling !== null}
        onOpenChange={(open) => !open && setCancelling(null)}
        title={`Cancel the invite for ${cancelling?.email ?? ""}?`}
        confirmLabel="Cancel invite"
        dismissLabel="Keep"
        onConfirm={async () => {
          if (cancelling) await confirmAction(() => cancelInviteFn({ data: { invitationId: cancelling.id } }), "Invite cancelled", reload, errorText);
          setCancelling(null);
        }}
      />
    </>
  );
}
