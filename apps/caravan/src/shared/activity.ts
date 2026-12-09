export type AuditAction = "received" | "changed" | "removed" | "details_deleted" | "fields_changed" | "retention_changed" | "pin_fixed";

/** One audit line as the console shows it: never the delivery, never customer details. */
export type AuditRow = { at: number; actorKind: "key" | "person" | "system"; actorId: string; action: AuditAction };

export type AppActivity = { keyId: string; lastAt: number | null; deliveries: number };
