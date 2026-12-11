import type { Delivery, DeliveryLocation } from "@caravan/sdk";
import { integer, primaryKey, real, sqliteTable, text } from "drizzle-orm/sqlite-core";

// Must match migrations.ts.
export const driver = sqliteTable("driver", {
  userId: text("user_id").primaryKey(),
  code: text("code"),
  name: text("name"),
  note: text("note"),
  shiftStart: text("shift_start").notNull(),
  shiftEnd: text("shift_end").notNull(),
  maxStops: integer("max_stops").notNull(),
  active: integer("active", { mode: "boolean" }).notNull(),
  createdAt: integer("created_at", { mode: "timestamp_ms" }).notNull(),
  updatedAt: integer("updated_at", { mode: "timestamp_ms" }).notNull(),
});

// A removed delivery keeps its row, so a late change cannot bring it back.
export const delivery = sqliteTable("delivery", {
  externalId: text("external_id").primaryKey(),
  date: text("date"),
  revision: integer("revision").notNull(),
  removed: integer("removed", { mode: "boolean" }).notNull(),
  data: text("data", { mode: "json" }).$type<Delivery>(),
  addressKey: text("address_key"),
  updatedAt: integer("updated_at", { mode: "timestamp_ms" }).notNull(),
  source: text("source").notNull().default("api"),
  schemaVersion: integer("schema_version").notNull().default(0),
  orderRef: text("order_ref"),
  inputHash: text("input_hash"),
});

export const deliverySchemaVersion = sqliteTable("delivery_schema", {
  version: integer("version").primaryKey(),
  settings: text("settings").notNull(),
  json: text("json").notNull(),
  createdAt: integer("created_at").notNull(),
});

export const auditLog = sqliteTable("audit_log", {
  id: integer("id").primaryKey(),
  at: integer("at").notNull(),
  actorKind: text("actor_kind").notNull(),
  actorId: text("actor_id").notNull(),
  action: text("action").notNull(),
  externalId: text("external_id"),
  revision: integer("revision"),
});

export const addressPoint = sqliteTable("address_point", {
  key: text("key").primaryKey(),
  status: text("status").$type<DeliveryLocation["status"]>().notNull(),
  lat: real("lat"),
  lng: real("lng"),
  source: text("source").$type<"lookup" | "staff">(),
  attempts: integer("attempts").notNull(),
  nextTryAt: integer("next_try_at").notNull(),
  updatedAt: integer("updated_at", { mode: "timestamp_ms" }).notNull(),
});

export const routePlan = sqliteTable("route_plan", {
  date: text("date").primaryKey(),
  status: text("status").$type<"draft" | "published">().notNull(),
  engine: text("engine").notNull(),
  plannedAt: integer("planned_at").notNull(),
  publishedAt: integer("published_at"),
  pinKeys: text("pin_keys", { mode: "json" }).$type<Record<string, string>>().notNull(),
});

export const route = sqliteTable(
  "route",
  {
    planDate: text("plan_date").notNull(),
    driverId: text("driver_id").notNull(),
    position: integer("position").notNull(),
    shiftStart: integer("shift_start").notNull(),
    shiftEnd: integer("shift_end").notNull(),
    driveMinutes: integer("drive_minutes").notNull(),
    distanceMetres: integer("distance_metres").notNull(),
  },
  (t) => [primaryKey({ columns: [t.planDate, t.driverId] })],
);

// One route per stop per day: the key refuses a stop on two routes.
export const routeStop = sqliteTable(
  "route_stop",
  {
    planDate: text("plan_date").notNull(),
    externalId: text("external_id").notNull(),
    driverId: text("driver_id").notNull(),
    position: integer("position").notNull(),
    arrival: integer("arrival").notNull(),
    legMinutes: integer("leg_minutes").notNull(),
  },
  (t) => [primaryKey({ columns: [t.planDate, t.externalId] })],
);

export const routeUnassigned = sqliteTable(
  "route_unassigned",
  {
    planDate: text("plan_date").notNull(),
    externalId: text("external_id").notNull(),
    reason: text("reason").notNull(),
  },
  (t) => [primaryKey({ columns: [t.planDate, t.externalId] })],
);
