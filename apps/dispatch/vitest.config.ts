import { cloudflareTest } from "@cloudflare/vitest-plugin";
import { tanstackStart } from "@tanstack/react-start/plugin/vite";
import { defineConfig } from "vitest/config";

export default defineConfig({
  // The first request in each file cold-starts the Worker bundle, so 5s is too tight.
  test: { testTimeout: 20_000 },
  plugins: [
    tanstackStart(),
    cloudflareTest({
      wrangler: { configPath: "./wrangler.jsonc" },
      miniflare: {
        d1Databases: ["SECURITY_DB"],
        // The real target is the Relay Worker, which the test runtime does not run; tests pass their own fake.
        serviceBindings: { RELAY: () => new Response("no Relay in tests", { status: 503 }) },
        bindings: {
          MAILER: "memory",
          BETTER_AUTH_SECRET: "dispatch-test-only-value-not-a-real-secret",
          BETTER_AUTH_URL: "http://localhost",
        },
      },
    }),
  ],
});
