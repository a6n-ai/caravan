import type { DrizzleSqliteDODatabase } from "drizzle-orm/durable-sqlite";
import type { AuditAction } from "../shared/activity";
import * as schema from "./org-schema";

export type { AuditAction };

export type Actor = { kind: "key" | "person" | "system"; id: string };
export type Source = "api" | "hand" | "csv" | `webhook:${string}`;

/** One line per accepted change. Never pass customer details here: it is kept when they are deleted. */
export function record(db: DrizzleSqliteDODatabase<typeof schema>, by: Actor, action: AuditAction, externalId?: string, revision?: number): void {
  db.insert(schema.auditLog)
    .values({ at: Date.now(), actorKind: by.kind, actorId: by.id, action, externalId: externalId ?? null, revision: revision ?? null })
    .run();
}

// Both filter on the whole index prefix, so a key's lines are read without scanning the log.
export const APP_DELIVERIES_SQL = `SELECT COUNT(DISTINCT external_id) AS n FROM audit_log
  WHERE actor_kind = 'key' AND actor_id = ? AND action IN ('received', 'changed') AND at >= ?`;
export const APP_LAST_SQL = `SELECT MAX(at) AS at FROM audit_log
  WHERE actor_kind = 'key' AND actor_id = ? AND action IN ('received', 'changed', 'removed')`;
