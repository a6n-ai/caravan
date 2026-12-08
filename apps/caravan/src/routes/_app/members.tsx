import { ConfirmDialog } from "@foundry/console/confirm-dialog";
import { CreateDialog } from "@foundry/console/create-dialog";
import { FormError } from "@foundry/console/form-error";
import { PageHeader } from "@foundry/console/page-header";
import { ResourceTable } from "@foundry/console/resource-table";
import { confirmAction, runAction } from "@foundry/console/run-action";
import { Button } from "@foundry/ui/button";
import { Label } from "@foundry/ui/label";
import { createFileRoute, useRouter } from "@tanstack/react-router";
import { useState } from "react";
import { Field } from "../../components/field";
import { errorText } from "../../components/lib/error-text";
import { requirePage } from "../../components/lib/require-page";
import { useSubmit } from "../../components/lib/use-submit";
import { ROLE_LABEL, RoleSelect } from "../../components/role-select";
import { cancelInviteFn, getMembers, inviteFn, removeMemberFn, setRoleFn } from "../../console/members.fns";
import type { MembersPage } from "../../shared/console";
import type { OrgRole } from "../../shared/roles";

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
            {(done) => <InviteForm assignable={assignable} done={() => void reload().then(done)} />}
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

function InviteForm({ assignable, done }: { assignable: OrgRole[]; done: () => void }) {
  const [role, setRole] = useState<OrgRole>("driver");
  const { pending, error, onSubmit } = useSubmit(async (form) => {
    await inviteFn({ data: { email: String(form.get("email")), role } });
    done();
  });
  return (
    <form method="post" onSubmit={onSubmit} className="grid gap-3">
      <Field label="Email" name="email" type="email" required />
      <div className="grid gap-1.5">
        <Label>Role</Label>
        <RoleSelect label="Role" value={role} roles={assignable} onChange={setRole} />
      </div>
      <FormError error={error} />
      <Button type="submit" disabled={pending}>
        Send invite
      </Button>
    </form>
  );
}
