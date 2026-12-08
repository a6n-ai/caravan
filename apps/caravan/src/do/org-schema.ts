import type { Stop, StopLocation } from "@caravan/sdk";
import { integer, real, sqliteTable, text } from "drizzle-orm/sqlite-core";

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

// A removed stop keeps its row, so a late change cannot bring it back.
export const stop = sqliteTable("stop", {
  externalId: text("external_id").primaryKey(),
  date: text("date"),
  revision: integer("revision").notNull(),
  removed: integer("removed", { mode: "boolean" }).notNull(),
  data: text("data", { mode: "json" }).$type<Stop>(),
  addressKey: text("address_key"),
  updatedAt: integer("updated_at", { mode: "timestamp_ms" }).notNull(),
});

export const addressPoint = sqliteTable("address_point", {
  key: text("key").primaryKey(),
  status: text("status").$type<StopLocation["status"]>().notNull(),
  lat: real("lat"),
  lng: real("lng"),
  source: text("source").$type<"lookup" | "staff">(),
  attempts: integer("attempts").notNull(),
  nextTryAt: integer("next_try_at").notNull(),
  updatedAt: integer("updated_at", { mode: "timestamp_ms" }).notNull(),
});
