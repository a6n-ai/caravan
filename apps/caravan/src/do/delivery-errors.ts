import type { SentDelivery } from "@caravan/sdk";

export const FOREIGN = "This delivery came from somewhere else";
export const NOT_HERE = "That delivery is not here";
export const EXISTS = "That delivery already exists";

/** What staff type: the store sets the revision. */
export type StaffDelivery = Omit<SentDelivery, "revision">;
