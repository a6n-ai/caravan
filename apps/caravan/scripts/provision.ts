// Creates only the missing D1 databases named in wrangler.jsonc. Dry-run unless --apply; never deletes.
import { readFileSync } from "node:fs";
import { wrangler, wranglerJson, WRANGLER_CONFIG } from "./lib/run.ts";
import { missing, parseD1 } from "./lib/wrangler-config.ts";

const desired = parseD1(readFileSync(WRANGLER_CONFIG, "utf8"));
const names = desired.map((d) => d.name);

if (!process.argv.includes("--apply")) {
  for (const name of names) console.log(`plan: D1 ${name} (create if missing)`);
  console.log("dry-run: no Cloudflare calls made. Re-run with --apply to create what is missing.");
  process.exit(0);
}

const list = () => wranglerJson<{ name: string; uuid: string }[]>(["d1", "list"]);
for (const name of missing(names, list().map((d) => d.name))) {
  console.log(`create D1 ${name}`);
  // Fixed for the life of the database; without it the database lands near whoever runs this.
  wrangler(["d1", "create", name, "--location", "enam", "--update-config=false"]);
}
const after = list();
for (const db of desired) {
  console.log(`paste into wrangler.jsonc: ${db.binding} (${db.name}) database_id = ${after.find((d) => d.name === db.name)?.uuid ?? "NOT FOUND"}`);
}
