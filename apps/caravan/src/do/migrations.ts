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
