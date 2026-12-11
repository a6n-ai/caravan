// Index + 1 is the version. Never edit a shipped script; add one.
export const ORG_MIGRATIONS: readonly string[] = [
  `
CREATE TABLE driver (
  user_id TEXT PRIMARY KEY,
  code TEXT,
  shift_start TEXT NOT NULL,
  shift_end TEXT NOT NULL,
  max_stops INTEGER NOT NULL,
  active INTEGER NOT NULL,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);
CREATE UNIQUE INDEX driver_active_code ON driver (code COLLATE NOCASE) WHERE active = 1 AND code IS NOT NULL;
`,
  `
CREATE TABLE stop (
  external_id TEXT PRIMARY KEY,
  date TEXT,
  revision INTEGER NOT NULL,
  removed INTEGER NOT NULL,
  data TEXT,
  address_key TEXT,
  updated_at INTEGER NOT NULL
);
CREATE INDEX stop_date ON stop (date, removed);
CREATE INDEX stop_address ON stop (address_key);
CREATE TABLE address_point (
  key TEXT PRIMARY KEY,
  status TEXT NOT NULL,
  lat REAL,
  lng REAL,
  source TEXT,
  attempts INTEGER NOT NULL,
  next_try_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);
`,
  `
ALTER TABLE stop RENAME TO delivery;
DROP INDEX stop_date;
DROP INDEX stop_address;
ALTER TABLE delivery ADD COLUMN source TEXT NOT NULL DEFAULT 'api';
ALTER TABLE delivery ADD COLUMN schema_version INTEGER NOT NULL DEFAULT 0;
ALTER TABLE delivery ADD COLUMN order_ref TEXT;
ALTER TABLE delivery ADD COLUMN input_hash TEXT;
CREATE INDEX delivery_date ON delivery (date, removed);
CREATE INDEX delivery_address ON delivery (address_key);
CREATE INDEX delivery_order ON delivery (order_ref);
CREATE TABLE delivery_schema (
  version INTEGER PRIMARY KEY,
  settings TEXT NOT NULL,
  json TEXT NOT NULL,
  created_at INTEGER NOT NULL
);
CREATE TABLE audit_log (
  id INTEGER PRIMARY KEY,
  at INTEGER NOT NULL,
  actor_kind TEXT NOT NULL,
  actor_id TEXT NOT NULL,
  action TEXT NOT NULL,
  external_id TEXT,
  revision INTEGER
);
`,
  `
CREATE INDEX audit_actor ON audit_log (actor_kind, actor_id, at);
`,
  `
ALTER TABLE driver ADD COLUMN name TEXT;
ALTER TABLE driver ADD COLUMN note TEXT;
`,
  `
CREATE TABLE route_plan (
  date TEXT PRIMARY KEY,
  status TEXT NOT NULL,
  engine TEXT NOT NULL,
  planned_at INTEGER NOT NULL,
  published_at INTEGER,
  pin_keys TEXT NOT NULL
);
CREATE TABLE route (
  plan_date TEXT NOT NULL,
  driver_id TEXT NOT NULL,
  position INTEGER NOT NULL,
  shift_start INTEGER NOT NULL,
  shift_end INTEGER NOT NULL,
  drive_minutes INTEGER NOT NULL,
  distance_metres INTEGER NOT NULL,
  PRIMARY KEY (plan_date, driver_id)
);
CREATE TABLE route_stop (
  plan_date TEXT NOT NULL,
  external_id TEXT NOT NULL,
  driver_id TEXT NOT NULL,
  position INTEGER NOT NULL,
  arrival INTEGER NOT NULL,
  leg_minutes INTEGER NOT NULL,
  PRIMARY KEY (plan_date, external_id)
);
CREATE TABLE route_unassigned (
  plan_date TEXT NOT NULL,
  external_id TEXT NOT NULL,
  reason TEXT NOT NULL,
  PRIMARY KEY (plan_date, external_id)
);
`,
];

/** How many scripts this isolate has run; tests read it. */
export const applied = { count: 0 };

// PRAGMA user_version is rejected by DO SQL (SQLITE_AUTH), so the version lives in KV, which commits with the SQL.
export function migrate(storage: DurableObjectStorage): number {
  let version = storage.kv.get<number>("schema_version") ?? 0;
  for (; version < ORG_MIGRATIONS.length; version++) {
    storage.transactionSync(() => {
      storage.sql.exec(ORG_MIGRATIONS[version]);
      storage.kv.put("schema_version", version + 1);
    });
    applied.count++;
  }
  return version;
}
