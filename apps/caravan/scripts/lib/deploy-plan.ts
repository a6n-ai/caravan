// Pure: no Node or Workers imports, so the vitest workers pool can load it.
import type { D1Binding } from "./wrangler-config.ts";

export type DeployStep = { name: string; kind: "build" } | { name: string; kind: "wrangler"; args: string[] };

// Order is the contract: a failed build stops before the database is touched, and every migration lands before the
// Worker that needs it.
export function deployPlan(d1Names: string[]): DeployStep[] {
  return [
    { name: "build", kind: "build" },
    ...d1Names.map((db): DeployStep => ({ name: `migrate ${db}`, kind: "wrangler", args: ["d1", "migrations", "apply", db, "--remote"] })),
    { name: "deploy worker", kind: "wrangler", args: ["deploy"] },
  ];
}

export function assertProvisioned(d1: D1Binding[]): void {
  if (!d1.length) throw new Error("no D1 database in wrangler.jsonc");
  for (const db of d1) {
    if (/^[0-]*$/.test(db.id)) throw new Error(`${db.name} still has the placeholder id: run provision and paste the real one`);
  }
}

export const describeStep = (step: DeployStep): string => (step.kind === "build" ? "vite build" : `wrangler ${step.args.join(" ")}`);

// A throwing exec stops the run: later steps never start.
export async function runPlan(steps: DeployStep[], exec: (step: DeployStep) => Promise<void>, log: (line: string) => void): Promise<void> {
  for (const step of steps) {
    log(`start ${step.name}`);
    await exec(step);
    log(`done ${step.name}`);
  }
}
