import { addressSchema, pointSchema } from "@caravan/sdk";
import { z } from "zod";

/** The organization's own depot, where routes begin: not a customer, so it is kept with its name and address. */
export const startPointSchema = z.strictObject({
  name: z.string().trim().min(1).max(60),
  address: addressSchema,
  point: pointSchema.nullable(),
});

export type StartPoint = z.output<typeof startPointSchema>;
