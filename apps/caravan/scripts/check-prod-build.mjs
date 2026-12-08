// Builds for production and fails if the local-only mail route, or the name of a server secret, reached the output.
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { DEV_ROUTE } from "./lib/dev-route.ts";
import { APP_DIR, build } from "./lib/run.ts";

const bad = [];
const scan = (dir, forbidden) => {
  const root = join(APP_DIR, dir);
  if (!existsSync(root)) throw new Error(`${dir} missing after build`);
  for (const file of readdirSync(root, { recursive: true })) {
    if (!/\.(js|map|css|html)$/.test(file)) continue;
    const text = readFileSync(join(root, file), "utf8");
    for (const word of forbidden) if (text.includes(word)) bad.push(`${dir}/${file}: ${word}`);
  }
};

build(() => {
  scan("dist/server", [DEV_ROUTE]);
  scan("dist/client", [DEV_ROUTE, "BETTER_AUTH_SECRET", "RELAY_API_KEY", "AWS_SECRET_ACCESS_KEY"]);
});

if (bad.length) {
  console.error(`must not be in a production build:\n${bad.join("\n")}`);
  process.exitCode = 1;
} else {
  console.log("ok: no dev route and no secret names in the production build");
}
