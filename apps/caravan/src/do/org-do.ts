import { DurableObject } from "cloudflare:workers";
import { eq } from "drizzle-orm";
import { drizzle, type DrizzleSqliteDODatabase } from "drizzle-orm/durable-sqlite";
import type { Env } from "../env";
import type { DriverInput, DriverProfile } from "../shared/driver";
import { migrate } from "./migrations";
import * as schema from "./org-schema";

const { driver } = schema;

// One per organization: everything it plans and delivers lives here, so no query can cross organizations.
export class OrgDO extends DurableObject<Env> {
  private readonly db: DrizzleSqliteDODatabase<typeof schema>;

  constructor(ctx: DurableObjectState, env: Env) {
    super(ctx, env);
    this.db = drizzle(ctx.storage, { schema });
    // A throw here resets the object, so a half-migrated store never serves.
    ctx.blockConcurrencyWhile(async () => {
      migrate(ctx.storage);
    });
  }

  // The first caller names the store; a mismatched name is a bug in the caller and must not read or write.
  private bind(organizationId: string): void {
    const bound = this.ctx.storage.kv.get<string>("organization_id");
    if (bound === undefined) this.ctx.storage.kv.put("organization_id", organizationId);
    else if (bound !== organizationId) throw new Error("store belongs to another organization");
  }

  async listDrivers(organizationId: string): Promise<DriverProfile[]> {
    this.bind(organizationId);
    const rows = this.db.select().from(driver).orderBy(driver.createdAt).all();
    return rows.map(({ createdAt: _created, updatedAt: _updated, ...profile }) => profile);
  }

  // A result, not a throw: an error crossing RPC keeps only its message.
  async saveDriver(organizationId: string, userId: string, input: DriverInput): Promise<"saved" | "code taken"> {
    this.bind(organizationId);
    const now = new Date();
    try {
      this.db
        .insert(driver)
        .values({ ...input, userId, createdAt: now, updatedAt: now })
        .onConflictDoUpdate({ target: driver.userId, set: { ...input, updatedAt: now } })
        .run();
    } catch (error) {
      if (`${error} ${(error as Error).cause}`.includes("UNIQUE constraint failed")) return "code taken";
      throw error;
    }
    return "saved";
  }

  async deactivateDriver(organizationId: string, userId: string): Promise<void> {
    this.bind(organizationId);
    this.db.update(driver).set({ active: false, updatedAt: new Date() }).where(eq(driver.userId, userId)).run();
  }
}
