// Ambient on purpose: no imports, so any layer can use Env without an import cycle.
declare namespace Cloudflare {
  interface Env {
    SECURITY_DB: D1Database;
    API_LIMIT: RateLimit;
    ORG: DurableObjectNamespace<import("./do/org-do").OrgDO>;
    /** Relay's RelayRpc entrypoint, as far as this app calls it. */
    RELAY: {
      send(
        apiKey: string,
        input: { stream: "transactional"; to: string; subject: string; html: string; text: string; idempotencyKey: string },
      ): Promise<unknown>;
    };
    BETTER_AUTH_SECRET: string;
    BETTER_AUTH_URL: string;
    RELAY_API_KEY: string;
    AWS_REGION: string;
    AWS_ACCESS_KEY_ID?: string;
    AWS_SECRET_ACCESS_KEY?: string;
    MAILER: "memory" | "console" | "relay";
    /** Protomaps tiles, fonts and sprites; unbound until the bucket exists, and the map falls back to OpenStreetMap. */
    MAPS?: R2Bucket;
    /** The caravan-planner Worker; unset where it is not deployed. */
    PLANNER?: Fetcher;
    /** The routing service (VROOM and OSRM); unset until it is deployed, and planning says so. */
    PLANNER_URL?: string;
  }
}
