import { integer, sqliteTable, text } from "drizzle-orm/sqlite-core";

// Must match migrations.ts.
export const driver = sqliteTable("driver", {
  userId: text("user_id").primaryKey(),
  code: text("code"),
  shiftStart: text("shift_start").notNull(),
  shiftEnd: text("shift_end").notNull(),
  maxStops: integer("max_stops").notNull(),
  active: integer("active", { mode: "boolean" }).notNull(),
  createdAt: integer("created_at", { mode: "timestamp_ms" }).notNull(),
  updatedAt: integer("updated_at", { mode: "timestamp_ms" }).notNull(),
});
