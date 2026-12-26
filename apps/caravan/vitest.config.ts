import { cloudflareTest, readD1Migrations } from "@cloudflare/vitest-plugin";
import { navigationCodeSplitting } from "@foundry/navigation/vite";
import { tanstackStart } from "@tanstack/react-start/plugin/vite";
import { defineConfig } from "vitest/config";

const securityMigrations = await readD1Migrations("./drizzle/security");

export default defineConfig({
  // The first request in each file cold-starts the Worker bundle, so 5s is too tight.
  // PLANNER_URL reaches the worker tests only for test/planner-live.test.ts, which skips itself without it.
  test: { testTimeout: 20_000, env: { PLANNER_URL: process.env.PLANNER_URL ?? "" } },
  plugins: [
    tanstackStart({ router: { codeSplittingOptions: navigationCodeSplitting } }),
    cloudflareTest({
      wrangler: { configPath: "./wrangler.jsonc" },
      miniflare: {
        d1Databases: ["SECURITY_DB"],
        // The real target is the Relay Worker, which the test runtime does not run; tests pass their own fake.
        serviceBindings: {
          RELAY: () => new Response("no Relay in tests", { status: 503 }),
          PLANNER: () => new Response("no planner in tests", { status: 503 }),
        },
        bindings: {
          TEST_SECURITY_MIGRATIONS: securityMigrations,
          MAILER: "memory",
          // Empty, so a local .dev.vars never lets a test reach AWS.
          AWS_ACCESS_KEY_ID: "",
          AWS_SECRET_ACCESS_KEY: "",
          BETTER_AUTH_SECRET: "caravan-test-only-value-not-a-real-secret",
          BETTER_AUTH_URL: "http://localhost",
        },
      },
    }),
  ],
});
