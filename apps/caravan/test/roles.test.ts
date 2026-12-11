import { describe, expect, it } from "vitest";
import { allows, canAssign, type Resource } from "../src/shared/permissions";
import { ORG_ROLES, type OrgRole } from "../src/shared/roles";

// resource, action, then owner, admin, dispatcher, driver.
const TABLE: [Resource, string, boolean, boolean, boolean, boolean][] = [
  ["organization", "update", true, true, false, false],
  ["organization", "delete", true, false, false, false],
  ["member", "create", true, true, false, false],
  ["member", "update", true, true, false, false],
  ["member", "delete", true, true, false, false],
  ["invitation", "create", true, true, false, false],
  ["invitation", "cancel", true, true, false, false],
  ["team", "create", true, true, false, false],
  ["team", "update", true, true, false, false],
  ["team", "delete", true, true, false, false],
  ["driver", "read", true, true, true, false],
  ["driver", "write", true, true, true, false],
  ["apikey", "manage", true, true, false, false],
  ["delivery", "read", true, true, true, false],
  ["delivery", "write", true, true, true, false],
  ["route", "read", true, true, true, false],
  ["route", "write", true, true, true, false],
  ["settings", "manage", true, true, false, false],
];

describe("what each role may do", () => {
  it.each(TABLE)("%s: %s", (resource, action, ...expected) => {
    expect(ORG_ROLES.map((role) => allows([role], resource, action))).toEqual(expected);
  });

  it("gives nothing to no role and nothing for an unknown action", () => {
    expect(allows([], "driver", "read")).toBe(false);
    expect(allows(["owner"], "driver", "launch")).toBe(false);
  });
});

describe("who may give or change which role: never more than their own", () => {
  // actor, then may they give owner, admin, dispatcher, driver.
  const GIVE: [OrgRole, boolean, boolean, boolean, boolean][] = [
    ["owner", true, true, true, true],
    ["admin", false, true, true, true],
    ["dispatcher", false, false, false, false],
    ["driver", false, false, false, false],
  ];
  it.each(GIVE)("%s", (actor, ...expected) => {
    expect(ORG_ROLES.map((role) => canAssign([actor], role))).toEqual(expected);
  });
});
