import { defineConfig } from "vite";
import { cloudflare } from "@cloudflare/vite-plugin";
import { tanstackStart } from "@tanstack/react-start/plugin/vite";
import react from "@vitejs/plugin-react";
import tailwindcss from "@tailwindcss/vite";

export default defineConfig({
  // Vite leaves server builds unminified. keepNames because AppError takes its `name` from the class, and logs print it.
  environments: { ssr: { build: { minify: true, rolldownOptions: { output: { keepNames: true } } } } },
  plugins: [tailwindcss(), cloudflare({ viteEnvironment: { name: "ssr" } }), tanstackStart(), react()],
});
