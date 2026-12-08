import { z } from "zod";

export const seedInputSchema = z.object({
  orgName: z.string().trim().min(1),
  slug: z.string().regex(/^[a-z0-9]+(-[a-z0-9]+)*$/),
  ownerEmail: z.email(),
  ownerName: z.string().trim().min(1),
  // Where the organization's store lives, for good. Required, so nobody gets a region by accident.
  region: z.enum(["wnam", "enam", "weur", "eeur", "apac", "oc", "me"]),
});
export type SeedInput = z.output<typeof seedInputSchema>;

// Operator jobs, started with `wrangler workflows trigger caravan-ops '<json>'`: starting one needs Cloudflare
// account access, so there is no setup secret on a public route.
export const opsParamsSchema = z.object({ op: z.literal("seed"), input: seedInputSchema });
export type OpsParams = z.input<typeof opsParamsSchema>;
