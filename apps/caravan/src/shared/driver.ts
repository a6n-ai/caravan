import { z } from "zod";

const time = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, "Times look like 09:30");

export const driverInput = z
  .object({
    code: z.string().trim().min(1).max(8, "A code is at most 8 characters").nullable(),
    shiftStart: time,
    shiftEnd: time,
    maxStops: z.number().int().min(1).max(300),
    active: z.boolean(),
  })
  // shortcut: no overnight shifts, add an overnight flag when a client delivers past midnight.
  .refine((d) => d.shiftEnd > d.shiftStart, { message: "The shift must end after it starts", path: ["shiftEnd"] });

export type DriverInput = z.output<typeof driverInput>;
export type DriverProfile = DriverInput & { userId: string };
export type Driver = DriverProfile & { name: string };
