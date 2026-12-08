import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@foundry/ui/select";
import type { OrgRole } from "../shared/roles";

export const ROLE_LABEL: Record<OrgRole, string> = { owner: "Owner", admin: "Admin", dispatcher: "Dispatcher", driver: "Driver" };

export function RoleSelect({ value, roles, onChange, label }: { value: OrgRole; roles: OrgRole[]; onChange: (role: OrgRole) => void; label: string }) {
  return (
    <Select value={value} onValueChange={(next) => onChange(next as OrgRole)}>
      <SelectTrigger aria-label={label} className="w-36">
        <SelectValue>{ROLE_LABEL[value]}</SelectValue>
      </SelectTrigger>
      <SelectContent>
        {roles.map((role) => (
          <SelectItem key={role} value={role}>
            {ROLE_LABEL[role]}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  );
}
