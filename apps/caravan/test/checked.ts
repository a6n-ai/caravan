import { deliverySchema, type Delivery } from "@caravan/sdk";
import { checkDelivery } from "../src/core/check-delivery";
import { DEFAULT_FIELD_SETTINGS } from "../src/shared/delivery-fields";

/** A delivery as the store holds it: parsed, then checked against the default fields. */
export function checked(input: unknown): Delivery {
  const result = checkDelivery(deliverySchema.parse(input), DEFAULT_FIELD_SETTINGS);
  if (!result.ok) throw new Error(result.error);
  return result.delivery;
}
