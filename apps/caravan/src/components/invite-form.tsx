import { FormError } from "@foundry/ui/admin/form-error";
import { Button } from "@foundry/ui/button";
import { Input } from "@foundry/ui/input";
import { Label } from "@foundry/ui/label";
import { toast } from "@foundry/ui/toast";
import { useState } from "react";
import { inviteFn } from "../console/members.fns";
import type { OrgRole } from "../shared/roles";
import { Field } from "./field";
import { useSubmit } from "./lib/use-submit";
import { RoleSelect } from "./role-select";

export function InviteForm({ roles, done }: { roles: OrgRole[]; done: () => void }) {
  const [role, setRole] = useState<OrgRole>(roles.includes("dispatcher") ? "dispatcher" : roles[0]);
  const [unsent, setUnsent] = useState<string | null>(null);
  const { pending, error, onSubmit } = useSubmit(async (form) => {
    const { sent, inviteLink } = await inviteFn({ data: { email: String(form.get("email")), role } });
    if (!sent) return setUnsent(inviteLink);
    toast.success("Invite sent");
    done();
  });
  if (unsent)
    return (
      <div className="grid gap-3">
        <p className="text-sm">The email could not be sent. Send them this link yourself.</p>
        <Input readOnly aria-label="Invite link" value={unsent} onFocus={(e) => e.target.select()} />
        <div className="flex justify-end">
          <Button onClick={done}>Done</Button>
        </div>
      </div>
    );
  return (
    <form method="post" onSubmit={onSubmit} className="grid gap-3">
      <Field label="Email" name="email" type="email" required />
      {roles.length > 1 ? (
        <div className="grid gap-1.5">
          <Label>Role</Label>
          <RoleSelect label="Role" value={role} roles={roles} onChange={setRole} />
        </div>
      ) : null}
      <FormError error={error} />
      <div className="flex justify-end">
        <Button type="submit" disabled={pending}>
          Send invite
        </Button>
      </div>
    </form>
  );
}
