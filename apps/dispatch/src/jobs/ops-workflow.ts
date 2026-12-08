import { WorkflowEntrypoint, type WorkflowEvent, type WorkflowStep } from "cloudflare:workers";
import { NonRetryableError } from "cloudflare:workflows";
import { opsParamsSchema, type OpsParams } from "../core/ops-params";
import type { Env } from "../env";
import { seed } from "../services/seed";

export class OpsWorkflow extends WorkflowEntrypoint<Env, OpsParams> {
  async run(event: WorkflowEvent<OpsParams>, step: WorkflowStep) {
    const parsed = opsParamsSchema.safeParse(event.payload);
    if (!parsed.success) throw new NonRetryableError("invalid input");
    await step.do("seed", { retries: { limit: 2, delay: "10 seconds" } }, async () => {
      await seed(this.env, parsed.data.input);
    });
  }
}
