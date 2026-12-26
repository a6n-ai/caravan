import { Badge } from "@foundry/ui/admin/badge";
import { ConfirmDialog } from "@foundry/ui/admin/confirm-dialog";
import { CreateDialog } from "@foundry/ui/admin/create-dialog";
import { EmptyState } from "@foundry/ui/admin/empty-state";
import { FilterMenu } from "@foundry/ui/admin/filter-menu";
import { PageLoading } from "@foundry/navigation/page-loading";
import { PageHeader } from "@foundry/ui/admin/page-header";
import { ResourceTable } from "@foundry/ui/admin/resource-table";
import { confirmAction, runAction } from "@foundry/ui/admin/run-action";
import { SearchInput, Toolbar } from "@foundry/ui/admin/toolbar";
import { Button } from "@foundry/ui/button";
import { createFileRoute, useRouter } from "@tanstack/react-router";
import { Users } from "lucide-react";
import { useState } from "react";
import { InviteForm } from "../../components/invite-form";
import { errorText } from "../../components/lib/error-text";
import { requirePage } from "../../components/lib/require-page";
import { ROLE_LABEL, RoleSelect } from "../../components/role-select";
import { cancelInviteFn, getMembers, removeMemberFn, setRoleFn } from "../../console/members.fns";
import type { OrgRole } from "../../shared/roles";

// Also shown while the page loads.
const Header = () => <PageHeader crumbs={[{ label: "Settings", to: "/settings" }, { label: "Members" }]} description="People in this workspace, and people you have invited." />;

export const Route = createFileRoute("/_app/settings/members")({
  beforeLoad: ({ context }) => requirePage(context.shell, "/settings/members"),
  loader: () => getMembers(),
  pendingComponent: () => (
    <>
      <Header />
      <PageLoading layout="list" className="px-4 pb-4" />
    </>
  ),
  component: Members,
});

type Row = { key: string; id: string; name: string; email: string; role: OrgRole | null; status: "active" | "invited"; editable: boolean };

const FACETS = [{ key: "status", label: "Status", options: [{ value: "active", label: "Active" }, { value: "invited", label: "Invited" }] }];

function Members() {
  const { members, invites, assignable } = Route.useLoaderData();
  const router = useRouter();
  const reload = () => router.invalidate();
  const [query, setQuery] = useState("");
  const [filter, setFilter] = useState<{ status?: string }>({});
  const [changing, setChanging] = useState<Row | null>(null);
  const [removing, setRemoving] = useState<Row | null>(null);
  const [cancelling, setCancelling] = useState<Row | null>(null);
  // Members and open invites are one list: a person is either in or on the way.
  const all: Row[] = [
    ...members.map((m) => ({ key: `member:${m.id}`, id: m.id, name: m.name, email: m.email, role: m.role, status: "active" as const, editable: m.manageable })),
    ...invites.map((i) => ({ key: `invite:${i.id}`, id: i.id, name: "", email: i.email, role: i.role, status: "invited" as const, editable: i.cancellable })),
  ];
  const needle = query.trim().toLowerCase();
  const rows = all.filter((r) => (!needle || `${r.name} ${r.email}`.toLowerCase().includes(needle)) && (!filter.status || r.status === filter.status));
  return (
    <>
      <Header />
      <Toolbar
        search={<SearchInput value={query} onChange={setQuery} placeholder="Search name or email" />}
        filters={<FilterMenu facets={FACETS} value={filter} onChange={(next) => setFilter({ status: next.status as string | undefined })} />}
      >
        <CreateDialog trigger="Invite member" title="Invite member">
          {(done) => <InviteForm roles={assignable} done={() => void reload().then(done)} />}
        </CreateDialog>
      </Toolbar>
      <ResourceTable<Row>
        label="Members"
        rows={rows}
        rowKey={(r) => r.key}
        rowLabel={(r) => r.name || r.email}
        empty={<EmptyState icon={Users} title={needle || filter.status ? "No one matches" : "No members yet"} description={needle || filter.status ? "Try a different name, email or filter." : "Invite people to share this workspace."} />}
        columns={[
          { header: "Name", kind: "name", cell: (r) => <div className="whitespace-normal wrap-anywhere">{r.name || r.email}</div> },
          { header: "Email", secondary: true, cell: (r) => r.email },
          { header: "Role", secondary: true, cell: (r) => (r.role ? <Badge variant="outline">{ROLE_LABEL[r.role]}</Badge> : "No role") },
          { header: "Status", cell: (r) => <Badge variant={r.status === "active" ? "success" : "warning"}>{r.status === "active" ? "Active" : "Invited"}</Badge> },
        ]}
        menu={(r) =>
          r.status === "invited"
            ? [{ label: "Cancel invite", destructive: true, hidden: !r.editable, onSelect: () => setCancelling(r) }]
            : [
                { label: "Change role", hidden: !r.editable, onSelect: () => setChanging(r) },
                { label: "Remove member", destructive: true, hidden: !r.editable, onSelect: () => setRemoving(r) },
              ]
        }
      />
      <CreateDialog title={`Change role for ${changing?.name ?? ""}`} open={changing !== null} onOpenChange={(open) => !open && setChanging(null)}>
        {(done) => (changing ? <ChangeRole key={changing.key} row={changing} roles={assignable} done={done} /> : null)}
      </CreateDialog>
      <ConfirmDialog
        open={removing !== null}
        onOpenChange={(open) => !open && setRemoving(null)}
        title={`Remove ${removing?.name ?? "this member"}?`}
        description={`${removing?.email ?? ""} loses access to this workspace.`}
        confirmLabel="Remove member"
        onConfirm={async () => {
          if (removing) await confirmAction(() => removeMemberFn({ data: { memberId: removing.id } }), "Member removed", reload, errorText);
          setRemoving(null);
        }}
      />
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

function ChangeRole({ row, roles, done }: { row: Row; roles: OrgRole[]; done: () => void }) {
  const router = useRouter();
  const [role, setRole] = useState<OrgRole>(row.role ?? roles[0]);
  const save = () =>
    runAction(() => setRoleFn({ data: { memberId: row.id, role } }), `${row.name} is now ${ROLE_LABEL[role]}`, () => router.invalidate().then(done), errorText);
  return (
    <div className="grid gap-3">
      <RoleSelect label="Role" value={role} roles={roles} onChange={setRole} />
      <div className="flex justify-end">
        <Button disabled={role === row.role} onClick={() => void save()}>
          Save
        </Button>
      </div>
    </div>
  );
}
