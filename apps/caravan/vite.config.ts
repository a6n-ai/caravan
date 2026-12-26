import { navigationCodeSplitting } from "@foundry/navigation/vite";
import { defineConfig } from "vite";
import { cloudflare } from "@cloudflare/vite-plugin";
import { tanstackStart } from "@tanstack/react-start/plugin/vite";
import react from "@vitejs/plugin-react";
import tailwindcss from "@tailwindcss/vite";
import { DEV_ROUTE_FILE_PATTERN } from "./scripts/lib/dev-route.ts";

// The dev mail route is left out of the production route tree; the dev server keeps it.
export default defineConfig(({ mode }) => ({
  // Matches BETTER_AUTH_URL in .dev.vars.example; another port would fail the origin check.
  server: { port: 3100, strictPort: true },
  // Vite leaves server builds unminified. keepNames because AppError takes its `name` from the class, and logs print it.
  environments: { ssr: { build: { minify: true, rolldownOptions: { output: { keepNames: true } } } } },
  plugins: [tailwindcss(), cloudflare({ viteEnvironment: { name: "ssr" } }), tanstackStart({ router: { codeSplittingOptions: navigationCodeSplitting, routeFileIgnorePattern: mode === "production" ? DEV_ROUTE_FILE_PATTERN : undefined } }), react()],
}));
