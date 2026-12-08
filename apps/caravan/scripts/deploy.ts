// Builds, migrates the database, then deploys the Worker. Dry-run unless --apply.
import { readFileSync } from "node:fs";
import { assertProvisioned, deployPlan, describeStep, runPlan } from "./lib/deploy-plan.ts";
import { build, wrangler, WRANGLER_CONFIG } from "./lib/run.ts";
import { parseD1 } from "./lib/wrangler-config.ts";

const d1 = parseD1(readFileSync(WRANGLER_CONFIG, "utf8"));
const steps = deployPlan(d1.map((d) => d.name));

if (!process.argv.includes("--apply")) {
  for (const step of steps) console.log(`plan: ${describeStep(step)}`);
  console.log("dry-run: nothing executed. Re-run with --apply to deploy.");
  process.exit(0);
}

assertProvisioned(d1);
await runPlan(
  steps,
  async (step) => {
    if (step.kind === "build") build();
    else wrangler(step.args);
  },
  console.log,
);
