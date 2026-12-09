import type { Delivery, DeliveryRemoval, DeliveryResult, DeliveryView } from "@caravan/sdk";
import { DurableObject } from "cloudflare:workers";
import { and, eq } from "drizzle-orm";
import { drizzle, type DrizzleSqliteDODatabase } from "drizzle-orm/durable-sqlite";
import { addressKey } from "../core/address-key";
import type { Env } from "../env";
import type { DriverInput, DriverProfile } from "../shared/driver";
import { runLookups } from "./lookups";
import { migrate } from "./migrations";
import * as schema from "./org-schema";
import { locationOf } from "./delivery-location";

const { driver, delivery, addressPoint } = schema;

/** Version 2 stored `extras` and had no `orderRef` or `fields`; reading one gives today's shape, in today's key order. */
function stored(data: Delivery): Delivery {
  const { extras: _dropped, ...rest } = data as Delivery & { extras?: unknown };
  return { ...rest, orderRef: rest.orderRef ?? null, fields: rest.fields ?? {} };
}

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

  async putDeliveries(organizationId: string, deliveries: Delivery[]): Promise<DeliveryResult[]> {
    this.bind(organizationId);
    let newAddresses = 0;
    const results = this.ctx.storage.transactionSync(() => deliveries.map((s) => this.putDelivery(s, () => newAddresses++)));
    // Now, even if an alarm is already set: that one may be hours away, waiting to retry something else.
    if (newAddresses) await this.ctx.storage.setAlarm(Date.now());
    return results;
  }

  async alarm(): Promise<void> {
    await runLookups(this.ctx.storage, this.env);
  }

  private putDelivery(input: Delivery, added: () => void): DeliveryResult {
    const { externalId, revision } = input;
    const held = this.db.select().from(delivery).where(eq(delivery.externalId, externalId)).get();
    if (held && revision <= held.revision) {
      // Only a true repeat is "unchanged": different data under a used revision was not accepted, and must say so.
      const repeat = revision === held.revision && !held.removed && JSON.stringify(stored(held.data!)) === JSON.stringify(input);
      return { externalId, result: repeat ? "unchanged" : "stale" };
    }
    const key = addressKey(input.address);
    const now = new Date();
    const row = { date: input.date, revision, removed: false, data: input, addressKey: key, updatedAt: now };
    this.db.insert(delivery).values({ externalId, ...row }).onConflictDoUpdate({ target: delivery.externalId, set: row }).run();
    if (!input.point) {
      const row = { key, status: "pending" as const, attempts: 0, nextTryAt: now.getTime(), updatedAt: now };
      if (this.db.insert(addressPoint).values(row).onConflictDoNothing().returning({ key: addressPoint.key }).all().length) added();
    }
    return { externalId, result: "saved" };
  }

  async removeDeliveries(organizationId: string, removals: DeliveryRemoval[]): Promise<DeliveryResult[]> {
    this.bind(organizationId);
    return this.ctx.storage.transactionSync(() => removals.map((r) => this.removeDelivery(r)));
  }

  private removeDelivery({ externalId, revision }: DeliveryRemoval): DeliveryResult {
    const held = this.db.select().from(delivery).where(eq(delivery.externalId, externalId)).get();
    if (held && revision < held.revision) return { externalId, result: "stale" };
    const row = { revision, removed: true, updatedAt: new Date() };
    this.db.insert(delivery).values({ externalId, ...row }).onConflictDoUpdate({ target: delivery.externalId, set: row }).run();
    return { externalId, result: held?.removed ? "unchanged" : "removed" };
  }

  async listDeliveries(organizationId: string, date: string): Promise<DeliveryView[]> {
    this.bind(organizationId);
    return this.db
      .select({ data: delivery.data, point: addressPoint })
      .from(delivery)
      .leftJoin(addressPoint, eq(addressPoint.key, delivery.addressKey))
      .where(and(eq(delivery.date, date), eq(delivery.removed, false)))
      .orderBy(delivery.externalId)
      .all()
      .map(({ data, point }) => ({ ...stored(data!), location: locationOf(data!, point) }));
  }
}
