import type { Delivery } from "@caravan/sdk";

// Marks stay: in many scripts a vowel is a mark, and dropping it would merge different streets.
const plain = (part: string | null) => (part ?? "").normalize("NFC").toLowerCase().replace(/[^\p{L}\p{M}\p{N}]+/gu, " ").trim();

/** One building, however it is typed. The unit is left out so its flats share one lookup. */
export const addressKey = (a: Delivery["address"]): string => [a.line, a.city, a.region, a.postalCode, a.country].map(plain).join("|");
