import { describe, expect, it } from "vitest";
import { activityText, groupActivity, type AuditRow } from "../src/shared/activity";

const row = (at: number, actorId: string, action: AuditRow["action"] = "received", actorKind: AuditRow["actorKind"] = "key"): AuditRow => ({ at, actorKind, actorId, action });
const line = (actor: string, actorKind: AuditRow["actorKind"], action: AuditRow["action"], count: number) => ({ at: "2026-12-09T10:00:00.000Z", actor, actorKind, action, count });

describe("grouping activity", () => {
  it("merges adjacent rows of one app doing one thing, keeping the newest time", () => {
    expect(groupActivity([row(30, "A"), row(20, "A"), row(10, "A")], 10)).toEqual([{ at: 30, actorKind: "key", actorId: "A", action: "received", count: 3 }]);
  });

  it("keeps A, B, A apart and stops at the cap", () => {
    const rows = [row(40, "A"), row(30, "B"), row(20, "A"), row(10, "A", "removed")];
    expect(groupActivity(rows, 10).map((g) => [g.actorId, g.action, g.count])).toEqual([["A", "received", 1], ["B", "received", 1], ["A", "received", 1], ["A", "removed", 1]]);
    expect(groupActivity(rows, 2)).toHaveLength(2);
  });
});

describe("activity in plain words", () => {
  it("says what happened, with singular counts", () => {
    expect(activityText(line("TiffinGrab", "key", "received", 3))).toBe("TiffinGrab received 3 deliveries");
    expect(activityText(line("Ana", "person", "received", 1))).toBe("Ana added 1 delivery by hand");
    expect(activityText(line("Ana", "person", "changed", 2))).toBe("Ana updated 2 deliveries");
    expect(activityText(line("Ana", "person", "removed", 1))).toBe("Ana removed 1 delivery");
    expect(activityText(line("Caravan", "system", "details_deleted", 40))).toBe("Caravan deleted customer details of 40 past deliveries");
    expect(activityText(line("Ana", "person", "fields_changed", 1))).toBe("Ana changed the delivery fields");
    expect(activityText(line("Ana", "person", "retention_changed", 1))).toBe("Ana changed how long customer details are kept");
    expect(activityText(line("Ana", "person", "pin_fixed", 1))).toBe("Ana fixed 1 address");
    expect(activityText(line("Ana", "person", "pin_fixed", 2))).toBe("Ana fixed 2 addresses");
    expect(activityText(line("Ana", "person", "time_zone_changed", 1))).toBe("Ana changed the time zone");
    expect(activityText(line("Ana", "person", "start_point_changed", 1))).toBe("Ana changed the start point");
    expect(activityText(line("Ana", "person", "driver_added", 1))).toBe("Ana added 1 driver");
    expect(activityText(line("Ana", "person", "driver_added", 3))).toBe("Ana added 3 drivers");
    expect(activityText(line("Ana", "person", "driver_linked", 1))).toBe("Ana linked 1 driver to a person");
    expect(activityText(line("Ana", "person", "driver_linked", 2))).toBe("Ana linked 2 drivers to a person");
    expect(activityText(line("Ana", "person", "plan_created", 1))).toBe("Ana planned a day's routes");
    expect(activityText(line("Ana", "person", "plan_published", 1))).toBe("Ana published a day's routes");
    expect(activityText(line("Ana", "person", "route_edited", 1))).toBe("Ana changed a day's routes");
  });
});
