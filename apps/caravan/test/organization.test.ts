import { env } from "cloudflare:test";
import { beforeAll, describe, expect, it } from "vitest";
import { listRoles, renameOrganization } from "../src/services/organization";
import { permissionGroups } from "../src/shared/permission-labels";
import { ORG_PERMISSIONS } from "../src/shared/permissions";
import { join, org } from "./console-helpers";
import { applyMigrations } from "./migrate";

beforeAll(applyMigrations);

describe("roles and workspace details", () => {
  it("has a plain label for every permission", () => {
    const all = Object.entries(ORG_PERMISSIONS).flatMap(([resource, actions]) => Object.keys(actions).map((a) => `${resource}:${a}`));
    const labelled = permissionGroups().flatMap((g) => g.actions);
    expect(labelled.map((a) => a.permission).sort()).toEqual(all.sort());
    for (const { label, permission } of labelled) expect(label, permission).toMatch(/^[A-Z][a-z ]+/);
  });

  it("counts only this organization's people", async () => {
    const mine = await org("roles-mine");
    await org("roles-theirs");
    await join(mine.organizationId, "d@roles-mine.example", "driver");
    const count = Object.fromEntries((await listRoles(env, mine.owner.p)).map((r) => [r.name, r.memberCount]));
    // The seed's first owner plus the joined one.
    expect(count).toEqual({ owner: 2, admin: 0, dispatcher: 0, driver: 1 });
  });

  it("lets an owner rename, refuses a dispatcher and a blank name", async () => {
    const { organizationId, owner } = await org("rename-me");
    const dispatcher = await join(organizationId, "d@rename-me.example", "dispatcher");
    await renameOrganization(env, owner.p, owner.headers, "  New name ");
    await expect(renameOrganization(env, dispatcher.p, dispatcher.headers, "Nope")).rejects.toMatchObject({ status: 403 });
    await expect(renameOrganization(env, owner.p, owner.headers, "   ")).rejects.toMatchObject({ status: 400 });
  });
});
