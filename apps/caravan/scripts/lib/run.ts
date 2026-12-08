import { spawnSync } from "node:child_process";
import { readFileSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

export const APP_DIR = fileURLToPath(new URL("../../", import.meta.url));
export const WRANGLER_CONFIG = fileURLToPath(new URL("../../wrangler.jsonc", import.meta.url));
const ROUTE_TREE = fileURLToPath(new URL("../../src/routeTree.gen.ts", import.meta.url));

// stdout is captured only for list calls; deploy output streams to the terminal.
export function wrangler(args: string[], capture = false): string {
  const res = spawnSync("pnpm", ["exec", "wrangler", ...args], { cwd: APP_DIR, encoding: "utf8", stdio: ["inherit", capture ? "pipe" : "inherit", "inherit"] });
  if (res.status !== 0) throw new Error(`wrangler ${args.slice(0, 3).join(" ")} exited with ${res.status}`);
  return res.stdout ?? "";
}

export function wranglerJson<T>(args: string[]): T {
  const out = wrangler([...args, "--json"], true);
  return JSON.parse(out.slice(out.indexOf("["))) as T;
}

// A production build regenerates the route tree without the dev route; the committed tree keeps it, so it is put back.
export function build(after?: () => void): void {
  const committed = readFileSync(ROUTE_TREE, "utf8");
  try {
    // Vite runs out of memory on small machines at Node's default heap.
    const res = spawnSync("pnpm", ["exec", "vite", "build"], { cwd: APP_DIR, stdio: "inherit", env: { ...process.env, NODE_OPTIONS: "--max-old-space-size=4096" } });
    if (res.status !== 0) throw new Error(`vite build exited with ${res.status}`);
    after?.();
  } finally {
    writeFileSync(ROUTE_TREE, committed);
  }
}
