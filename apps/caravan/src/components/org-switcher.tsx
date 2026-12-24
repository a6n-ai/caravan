import { OrgSwitcher } from "@foundry/ui/admin/org-switcher";
import { DropdownMenuItem } from "@foundry/ui/dropdown-menu";
import { toast } from "@foundry/ui/toast";
import { useNavigate } from "@tanstack/react-router";
import { switchOrganizationFn } from "../console/shell.fns";
import type { Shell } from "../shared/console";
import { allows } from "../shared/permissions";
import { errorText } from "./lib/error-text";
import { ROLE_LABEL } from "./role-select";

export async function openOrganization(organizationId: string): Promise<void> {
  try {
    await switchOrganizationFn({ data: { organizationId } });
    window.location.assign("/");
  } catch (err) {
    toast.error(errorText(err));
  }
}

export function ShellOrgSwitcher({ shell }: { shell: Shell }) {
  const role = shell.roles[0];
  const navigate = useNavigate();
  return (
    <OrgSwitcher activeId={shell.organization?.id} organizations={shell.organizations} role={role && ROLE_LABEL[role]} onSelect={(id) => void openOrganization(id)}>
      {allows(shell.roles, "settings", "manage") ? <DropdownMenuItem onClick={() => void navigate({ to: "/settings" })}>Workspace settings</DropdownMenuItem> : null}
      {shell.canCreateWorkspace ? <DropdownMenuItem onClick={() => void navigate({ to: "/workspaces/new" })}>New workspace</DropdownMenuItem> : null}
    </OrgSwitcher>
  );
}
