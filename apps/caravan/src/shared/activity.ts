export type AuditAction = "received" | "changed" | "removed" | "details_deleted" | "fields_changed" | "retention_changed" | "pin_fixed" | "time_zone_changed" | "start_point_changed" | "driver_added" | "driver_linked" | "plan_created" | "plan_published" | "route_edited";

/** One audit line as the console shows it: never the delivery, never customer details. */
export type AuditRow = { at: number; actorKind: "key" | "person" | "system"; actorId: string; action: AuditAction };

export type AppActivity = { keyId: string; lastAt: number | null; deliveries: number };

export type ActivityGroup = { at: number; actorKind: AuditRow["actorKind"]; actorId: string; action: AuditAction; count: number };

// shortcut: counts are within the newest 200 audit rows; a longer run shows fewer, page the log if that matters.
/** Adjacent rows of one actor doing one thing become one group, up to `max` groups. */
export function groupActivity(rows: AuditRow[], max: number): ActivityGroup[] {
  const groups: ActivityGroup[] = [];
  for (const r of rows) {
    const last = groups[groups.length - 1];
    if (last && last.actorKind === r.actorKind && last.actorId === r.actorId && last.action === r.action) {
      last.count += 1;
      last.at = Math.max(last.at, r.at);
    } else if (groups.length < max) groups.push({ at: r.at, actorKind: r.actorKind, actorId: r.actorId, action: r.action, count: 1 });
    else break;
  }
  return groups;
}

export type ActivityLine = { at: string; actor: string; actorKind: AuditRow["actorKind"]; action: AuditAction; count: number };

const many = (n: number, one: string, more: string) => `${n} ${n === 1 ? one : more}`;

export function activityText({ actor, actorKind, action, count: n }: ActivityLine): string {
  switch (action) {
    case "received":
      return actorKind === "person" ? `${actor} added ${many(n, "delivery", "deliveries")} by hand` : `${actor} received ${many(n, "delivery", "deliveries")}`;
    case "changed":
      return `${actor} updated ${many(n, "delivery", "deliveries")}`;
    case "removed":
      return `${actor} removed ${many(n, "delivery", "deliveries")}`;
    case "details_deleted":
      return `${actor} deleted customer details of ${many(n, "past delivery", "past deliveries")}`;
    case "fields_changed":
      return `${actor} changed the delivery fields`;
    case "retention_changed":
      return `${actor} changed how long customer details are kept`;
    case "pin_fixed":
      return `${actor} fixed ${many(n, "address", "addresses")}`;
    case "time_zone_changed":
      return `${actor} changed the time zone`;
    case "start_point_changed":
      return `${actor} changed the start point`;
    case "driver_added":
      return `${actor} added ${many(n, "driver", "drivers")}`;
    case "driver_linked":
      return `${actor} linked ${many(n, "driver", "drivers")} to a person`;
    case "plan_created":
      return `${actor} planned a day's routes`;
    case "plan_published":
      return `${actor} published a day's routes`;
    case "route_edited":
      return `${actor} changed a day's routes`;
  }
}
