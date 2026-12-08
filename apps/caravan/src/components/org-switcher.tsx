import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@foundry/ui/select";
import { toast } from "@foundry/ui/toast";
import { switchOrganizationFn } from "../console/shell.fns";
import type { Shell } from "../shared/console";
import { errorText } from "./lib/error-text";

export function OrgSwitcher({ shell }: { shell: Shell }) {
  const current = shell.organization;
  if (shell.organizations.length < 2 && current) return <span className="truncate px-2 py-1 text-sm font-semibold">{current.name}</span>;
  async function open(organizationId: string) {
    try {
      await switchOrganizationFn({ data: { organizationId } });
      window.location.assign("/");
    } catch (err) {
      toast.error(errorText(err));
    }
  }
  return (
    <Select value={current?.id ?? ""} onValueChange={(id) => void open(id)}>
      <SelectTrigger aria-label="Organization" className="w-full">
        <SelectValue>{current?.name ?? "Choose an organization"}</SelectValue>
      </SelectTrigger>
      <SelectContent>
        {shell.organizations.map((o) => (
          <SelectItem key={o.id} value={o.id}>
            {o.name}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  );
}
