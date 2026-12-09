import type { Delivery } from "@caravan/sdk";
import { AwsError, awsConfigFromEnv, createAwsClient } from "@foundry/cloud";
import type { Env } from "../env";

export type Lookup = { kind: "found" | "doubtful"; lat: number; lng: number } | { kind: "not_found" } | { kind: "failed" };

type Geocoded = { ResultItems?: { Position?: number[]; PlaceType?: string; MatchScores?: { Overall?: number } }[] };

const HOUSE = ["PointAddress", "InterpolatedAddress"];
const LONGEST_QUERY = 200;

// AWS refuses a longer query, which would read as "no such address". The line gives way, so the town and postal code stay.
function queryText(a: Delivery["address"]): string {
  const place = [a.city, a.region, a.postalCode].filter(Boolean).join(", ");
  const room = LONGEST_QUERY - (place ? place.length + 2 : 0);
  return [a.line.slice(0, room), place].filter(Boolean).join(", ");
}

export const isDoubtful = (match: { score: number; placeType: string }): boolean => match.score < 0.9 || !HOUSE.includes(match.placeType);

const config = (env: Env) =>
  awsConfigFromEnv({ AWS_REGION: env.AWS_REGION, AWS_ACCESS_KEY_ID: env.AWS_ACCESS_KEY_ID, AWS_SECRET_ACCESS_KEY: env.AWS_SECRET_ACCESS_KEY });

export const canLookUp = (env: Env): boolean => Boolean(config(env).credentials);

export async function lookupAddress(env: Env, address: Delivery["address"], fetcher?: typeof fetch): Promise<Lookup> {
  const client = createAwsClient("geo-places", { ...config(env), fetch: fetcher });
  const country = address.country?.toUpperCase();
  try {
    const out = await client.json<Geocoded>(`https://places.geo.${client.region}.amazonaws.com/v2/geocode`, {
      method: "POST",
      json: {
        QueryText: queryText(address),
        // The point is saved, which AWS only licenses for "Storage".
        IntendedUse: "Storage",
        MaxResults: 1,
        ...(country ? { Filter: { IncludeCountries: [country] } } : {}),
      },
      // The store retries later; a retry here would be a second billed call outside the day's limit.
      retries: 0,
      timeoutMs: 8_000,
    });
    const item = out?.ResultItems?.[0];
    const [lng, lat] = item?.Position ?? [];
    if (lng === undefined || lat === undefined) return { kind: "not_found" };
    const doubtful = isDoubtful({ score: item?.MatchScores?.Overall ?? 0, placeType: item?.PlaceType ?? "" });
    return { kind: doubtful ? "doubtful" : "found", lat, lng };
  } catch (error) {
    const aws = error instanceof AwsError ? error : null;
    // Never the message: it can repeat the address.
    console.error(`address lookup failed: ${aws?.code ?? (error as Error).name} ${aws?.status ?? ""}`);
    // Only a refused query is final. Anything else (keys, permission, outage) can be put right.
    return { kind: aws?.status === 400 && aws.code === "ValidationException" ? "not_found" : "failed" };
  }
}
