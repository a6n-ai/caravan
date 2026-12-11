import { fileURLToPath } from "node:url";
import { defineConfig } from "vitest/config";

// Plain Node: the Durable Object is tested against fakes, so no workerd and no image build.
export default defineConfig({
  // front.test.mjs beside the Dockerfile belongs to the image and runs under node --test.
  test: { include: ["test/**/*.test.ts"] },
  resolve: { alias: { "cloudflare:workers": fileURLToPath(new URL("./test/cloudflare-workers.ts", import.meta.url)) } },
});
