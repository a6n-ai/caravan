import { describe, expect, it } from "vitest";
import { assertProvisioned, deployPlan, runPlan, type DeployStep } from "./deploy-plan.ts";
import { missing, parseD1 } from "./wrangler-config.ts";

const plan = deployPlan(["caravan-db"]);

describe("deploy plan", () => {
  it("builds first and migrates the database before the Worker that needs it", () => {
    expect(plan.map((s) => s.name)).toEqual(["build", "migrate caravan-db", "deploy worker"]);
  });

  it("stops at the first failing step", async () => {
    const called: string[] = [];
    const exec = async (step: DeployStep) => {
      called.push(step.name);
      if (step.name === "build") throw new Error("build failed");
    };
    await expect(runPlan(plan, exec, () => {})).rejects.toThrow("build failed");
    expect(called).toEqual(["build"]);
  });

  it("refuses to deploy while a database id is still the placeholder", () => {
    const placeholder = { binding: "SECURITY_DB", name: "caravan-db", id: "00000000-0000-0000-0000-000000000000" };
    expect(() => assertProvisioned([placeholder])).toThrow("caravan-db");
    expect(() => assertProvisioned([])).toThrow();
    expect(() => assertProvisioned([{ ...placeholder, id: "4c1d9a52-7b1e-4a53-9d2e-0f6b8a3c2e11" }])).not.toThrow();
  });
});

describe("wrangler config", () => {
  it("reads the databases through comments and trailing commas", () => {
    const text = `{
      // a comment with "quotes"
      "vars": { "URL": "https://x.example/a" },
      /* block */
      "d1_databases": [{ "binding": "B", "database_name": "n", "database_id": "i", },],
    }`;
    expect(parseD1(text)).toEqual([{ binding: "B", name: "n", id: "i" }]);
  });

  it("creates only what is not there", () => {
    expect(missing(["a", "b"], ["b", "c"])).toEqual(["a"]);
  });
});
