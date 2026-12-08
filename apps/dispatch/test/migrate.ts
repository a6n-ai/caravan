import { applyD1Migrations, env, type D1Migration } from "cloudflare:test";

export async function applyMigrations(): Promise<void> {
  const { TEST_SECURITY_MIGRATIONS } = env as typeof env & { TEST_SECURITY_MIGRATIONS: D1Migration[] };
  await applyD1Migrations(env.SECURITY_DB, TEST_SECURITY_MIGRATIONS);
}
