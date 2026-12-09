import type { DrizzleSqliteDODatabase } from "drizzle-orm/durable-sqlite";
import * as schema from "./org-schema";

export type Actor = { kind: "key" | "person" | "system"; id: string };
export type Source = "api" | "hand" | `webhook:${string}`;
export type AuditAction = "received" | "changed" | "removed" | "details_deleted" | "fields_changed" | "retention_changed";

/** One line per accepted change. Never pass customer details here: it is kept when they are deleted. */
export function record(db: DrizzleSqliteDODatabase<typeof schema>, by: Actor, action: AuditAction, externalId?: string, revision?: number): void {
  db.insert(schema.auditLog)
    .values({ at: Date.now(), actorKind: by.kind, actorId: by.id, action, externalId: externalId ?? null, revision: revision ?? null })
    .run();
}
