import { FormError } from "@foundry/ui/admin/form-error";
import { Button } from "@foundry/ui/button";
import { Label } from "@foundry/ui/label";
import { useState } from "react";
import { inviteFn } from "../console/members.fns";
import type { OrgRole } from "../shared/roles";
import { Field } from "./field";
import { useSubmit } from "./lib/use-submit";
import { RoleSelect } from "./role-select";

export function InviteForm({ roles, done }: { roles: OrgRole[]; done: () => void }) {
  const [role, setRole] = useState<OrgRole>(roles.includes("driver") ? "driver" : roles[0]);
  const { pending, error, onSubmit } = useSubmit(async (form) => {
    await inviteFn({ data: { email: String(form.get("email")), role } });
    done();
  });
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
