import type { Delivery, DeliveryRemoval, DeliveryResult, DeliveryView, SentDelivery } from "@caravan/sdk";
import { DurableObject } from "cloudflare:workers";
import { and, desc, eq, inArray, isNotNull, sql } from "drizzle-orm";
import { drizzle, type DrizzleSqliteDODatabase } from "drizzle-orm/durable-sqlite";
import { addressKey } from "../core/address-key";
import { newId } from "../shared/ids";
import { checkDelivery } from "../core/check-delivery";
import { deliveryJsonSchema } from "../core/delivery-json-schema";
import type { Env } from "../env";
import { DEFAULT_FIELD_SETTINGS, MAX_SETTINGS_BYTES, settingsProblem, type FieldSettings } from "../shared/delivery-fields";
import type { AppActivity, AuditAction, AuditRow } from "../shared/activity";
import { isPendingDriver, type DriverInput, type NewDriver, type StoredDriver } from "../shared/driver";
import { sha256Hex, sortKeys } from "../shared/hash";
import type { StartPoint } from "../shared/start-point";
import type { StoredPlan } from "../shared/plan-edit";
import { validZone } from "../shared/time-zone";
import { APP_DELIVERIES_SQL, APP_LAST_SQL, record, type Actor, type Source } from "./audit";
import { cleanupDue, countExpired, RETENTION_PROBLEM, retentionDays, runCleanup, scheduleCleanup, validRetention, zoneOf } from "./cleanup";
import { reserveLookup, runLookups } from "./lookups";
import { migrate } from "./migrations";
import * as schema from "./org-schema";
import { locationOf } from "./delivery-location";
import { EXISTS, FOREIGN, NOT_HERE, type StaffDelivery } from "./delivery-errors";
import { isStaffMade } from "../shared/staff-made";
import { addressText } from "../shared/address-text";

const { driver, delivery, addressPoint, deliverySchemaVersion, routePlan, route, routeStop, routeUnassigned } = schema;

const MAX_APP_KEYS = 100;

type HeldPlan = { plan: StoredPlan; pinKeys: Record<string, string>; plannedAt: number; publishedAt: number | null };
type FieldsInForce = { version: number; settings: FieldSettings; json: object };
type WriteContext = { by: Actor; source: Source; version: number; settings: FieldSettings };

/** Version 2 stored `extras` and had no `orderRef` or `fields`; reading one gives today's shape, in today's key order. */
function stored(data: Delivery): Delivery {
  const { extras: _dropped, ...rest } = data as Delivery & { extras?: unknown };
  return { ...rest, orderRef: rest.orderRef ?? null, fields: rest.fields ?? {} };
}

/** Two deliveries alike in everything but the revision, keys in order as the hash reads them. */
function sameDelivery(a: Delivery, b: Delivery): boolean {
  const { revision: _a, ...x } = a;
  const { revision: _b, ...y } = b;
  return JSON.stringify(sortKeys(x)) === JSON.stringify(sortKeys(y));
}

// One per organization: everything it plans and delivers lives here, so no query can cross organizations.
export class OrgDO extends DurableObject<Env> {
  private readonly db: DrizzleSqliteDODatabase<typeof schema>;
  private fields?: FieldsInForce;
  private wiping = false;

  constructor(ctx: DurableObjectState, env: Env) {
    super(ctx, env);
    this.db = drizzle(ctx.storage, { schema });
    // A throw here resets the object, so a half-migrated store never serves.
    ctx.blockConcurrencyWhile(async () => {
      migrate(ctx.storage);
      // Details saved before clean-up existed have no run planned, and a plan can outlive its alarm once the platform
      // stops retrying a failing one; without an alarm the details would be kept for good.
      if (this.db.select({ id: delivery.externalId }).from(delivery).where(isNotNull(delivery.data)).limit(1).get() && (cleanupDue(ctx.storage) === null || (await ctx.storage.getAlarm()) === null)) {
        await scheduleCleanup(ctx.storage, Date.now());
      }
    });
  }

  // The first caller names the store; a mismatched name is a bug in the caller and must not read or write.
  private bind(organizationId: string): void {
    this.own(organizationId);
    // A connected app can still be sending while its workspace is deleted; nothing may land in the wiped store.
    if (this.wiping || this.ctx.storage.kv.get("deleting")) throw new Error("workspace is being deleted");
  }

  private own(organizationId: string): void {
    const bound = this.ctx.storage.kv.get<string>("organization_id");
    if (bound === undefined) this.ctx.storage.kv.put("organization_id", organizationId);
    else if (bound !== organizationId) throw new Error("store belongs to another organization");
  }

  /** For a workspace being deleted: the check and the wipe happen with nothing in between. */
  async wipeIfEmpty(organizationId: string): Promise<boolean> {
    this.own(organizationId);
    const holds = (table: string) => this.ctx.storage.sql.exec(`SELECT 1 FROM ${table} LIMIT 1`).toArray().length > 0;
    if (holds("delivery") || holds("driver")) return false;
    // Closed before the first wait, because the stored mark is wiped with everything else.
    this.wiping = true;
    try {
      await this.ctx.storage.deleteAlarm();
      await this.ctx.storage.deleteAll();
      // This object lives on: put the tables back so a delete that stops after this point can be run again.
      migrate(this.ctx.storage);
      this.fields = undefined;
      this.ctx.storage.kv.put("organization_id", organizationId);
      this.ctx.storage.kv.put("deleting", true);
    } finally {
      this.wiping = false;
    }
    return true;
  }

  /** For a delete that failed after the wipe: the workspace is still there, so take writes again. */
  async reopen(organizationId: string): Promise<void> {
    this.own(organizationId);
    this.ctx.storage.kv.delete("deleting");
  }

  async listDrivers(organizationId: string): Promise<StoredDriver[]> {
    this.bind(organizationId);
    // The row id breaks ties: drivers added together share a millisecond.
    const rows = this.db.select().from(driver).orderBy(driver.createdAt, sql`rowid`).all();
    return rows.map(({ createdAt: _created, updatedAt: _updated, ...profile }) => profile);
  }

  // A result, not a throw: an error crossing RPC keeps only its message.
  async saveDriver(organizationId: string, userId: string, input: DriverInput): Promise<"saved" | "code taken" | "not here"> {
    this.bind(organizationId);
    // A pending driver exists only through addPendingDrivers; saving must not conjure one.
    if (isPendingDriver(userId) && !this.db.select({ id: driver.userId }).from(driver).where(eq(driver.userId, userId)).get()) return "not here";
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

  // A result, not a throw: an error crossing RPC keeps only its message. All or nothing.
  async addPendingDrivers(organizationId: string, drivers: NewDriver[], by: Actor): Promise<{ ok: true; ids: string[] } | { ok: false; problems: string[] }> {
    this.bind(organizationId);
    return this.ctx.storage.transactionSync(() => {
      const held = this.db.select({ code: driver.code }).from(driver).where(and(eq(driver.active, true), isNotNull(driver.code))).all();
      const taken = new Set(held.map((d) => d.code!.toLowerCase()));
      const problems = drivers.flatMap((d, i) => (d.code && taken.has(d.code.toLowerCase()) ? [`Line ${d.line ?? i + 1}: another driver already has that code`] : []));
      if (problems.length) return { ok: false as const, problems };
      const now = new Date();
      const ids = drivers.map((d) => {
        const userId = newId("pen");
        this.db.insert(driver).values({ userId, name: d.name, code: d.code, note: d.note, shiftStart: "09:00", shiftEnd: "17:00", maxStops: 60, active: true, createdAt: now, updatedAt: now }).run();
        record(this.db, by, "driver_added");
        return userId;
      });
      return { ok: true as const, ids };
    });
  }

  async linkDriver(organizationId: string, pendingId: string, userId: string, by: Actor): Promise<"linked" | "not pending" | "already set up"> {
    this.bind(organizationId);
    return this.ctx.storage.transactionSync(() => {
      const exists = (id: string) => this.db.select({ id: driver.userId }).from(driver).where(eq(driver.userId, id)).get() !== undefined;
      if (!isPendingDriver(pendingId) || !exists(pendingId)) return "not pending";
      if (exists(userId)) return "already set up";
      this.db.update(driver).set({ userId, name: null, updatedAt: new Date() }).where(eq(driver.userId, pendingId)).run();
      record(this.db, by, "driver_linked");
      return "linked";
    });
  }

  async deactivateDriver(organizationId: string, userId: string): Promise<void> {
    this.bind(organizationId);
    this.db.update(driver).set({ active: false, updatedAt: new Date() }).where(eq(driver.userId, userId)).run();
  }

  /** The fields in force; version 0 is the default until the first save. Cached, and replaced on save. */
  private currentFields(): FieldsInForce {
    if (!this.fields) {
      const row = this.db.select().from(deliverySchemaVersion).orderBy(desc(deliverySchemaVersion.version)).limit(1).get();
      this.fields = row
        ? { version: row.version, settings: JSON.parse(row.settings), json: JSON.parse(row.json) }
        : { version: 0, settings: DEFAULT_FIELD_SETTINGS, json: deliveryJsonSchema(DEFAULT_FIELD_SETTINGS) };
    }
    return this.fields;
  }

  async fieldSettings(organizationId: string): Promise<FieldsInForce> {
    this.bind(organizationId);
    return this.currentFields();
  }

  // A result, not a throw: an error crossing RPC keeps only its message.
  async saveFieldSettings(organizationId: string, next: FieldSettings, by: Actor): Promise<{ version: number } | { problem: string }> {
    this.bind(organizationId);
    const { version, settings: previous } = this.currentFields();
    const problem = settingsProblem(next, previous);
    if (problem) return { problem };
    const json = deliveryJsonSchema(next);
    const jsonText = JSON.stringify(json);
    if (new TextEncoder().encode(jsonText).length > MAX_SETTINGS_BYTES) return { problem: "These fields are too big to save. The limit is 32 KB." };
    this.ctx.storage.transactionSync(() => {
      this.db.insert(deliverySchemaVersion).values({ version: version + 1, settings: JSON.stringify(next), json: jsonText, createdAt: Date.now() }).run();
      record(this.db, by, "fields_changed");
    });
    this.fields = { version: version + 1, settings: next, json };
    return { version: version + 1 };
  }

  async putDeliveries(organizationId: string, items: SentDelivery[], by: Actor, source: Source): Promise<DeliveryResult[]> {
    this.bind(organizationId);
    // Hashed before the write: the transaction is synchronous, and a digest is not.
    const hashes = await Promise.all(items.map((item) => sha256Hex(JSON.stringify(sortKeys(item)))));
    let newAddresses = 0;
    const results = this.ctx.storage.transactionSync(() => {
      // Again after every wait: a delete can wipe the store while the digests are being made.
      this.bind(organizationId);
      const { version, settings } = this.currentFields();
      return items.map((item, i) => this.putDelivery(item, hashes[i], { by, source, version, settings }, () => newAddresses++));
    });
    await this.afterWrite(newAddresses, results);
    return results;
  }

  private async afterWrite(newAddresses: number, results: DeliveryResult[]): Promise<void> {
    // Now, even if an alarm is already set: that one may be hours away, waiting to retry something else.
    if (newAddresses) await this.ctx.storage.setAlarm(Date.now());
    if (results.some((r) => r.result === "saved")) await scheduleCleanup(this.ctx.storage, Date.now());
  }

  /** Staff add or edit one delivery they made by hand or imported; the store sets the revision, so two saves in a row both land. */
  async saveByStaff(organizationId: string, item: StaffDelivery, by: Actor, mode: "add" | "edit"): Promise<DeliveryResult> {
    this.bind(organizationId);
    const hash = await this.staffHash(item);
    let newAddresses = 0;
    const result = this.ctx.storage.transactionSync(() => {
      this.bind(organizationId);
      return this.staffSave(item, hash, by, mode, () => newAddresses++);
    });
    await this.afterWrite(newAddresses, [result]);
    return result;
  }

  /** A file's rows, in one transaction: each is saved over what an earlier import or staff left, never over an app's or a hand-made one. */
  async importByStaff(organizationId: string, items: StaffDelivery[], by: Actor): Promise<DeliveryResult[]> {
    this.bind(organizationId);
    const hashes = await Promise.all(items.map((item) => this.staffHash(item)));
    let newAddresses = 0;
    const results = this.ctx.storage.transactionSync(() => {
      this.bind(organizationId);
      return items.map((item, i) => this.staffSave(item, hashes[i], by, "put", () => newAddresses++));
    });
    await this.afterWrite(newAddresses, results);
    return results;
  }

  /** What the fields in force would say to each delivery, without saving, recording or scheduling anything. */
  async checkStaffDeliveries(organizationId: string, items: StaffDelivery[]): Promise<(string | null)[]> {
    this.bind(organizationId);
    const { settings } = this.currentFields();
    return items.map((item) => {
      const checked = checkDelivery({ ...item, revision: 1 }, settings, addressText(item.address));
      return checked.ok ? null : checked.error;
    });
  }

  /** The day each of these ids is live on, for the file deliveries among them; the rest are left out. At most 500 ids, one lookup each (a statement binds at most 100 values). */
  async heldDays(organizationId: string, ids: string[]): Promise<Record<string, string>> {
    this.bind(organizationId);
    const days: Record<string, string> = {};
    for (const id of ids.slice(0, 500)) {
      const held = this.db.select({ date: delivery.date }).from(delivery).where(and(eq(delivery.externalId, id), eq(delivery.source, "csv"), eq(delivery.removed, false), isNotNull(delivery.data))).get();
      if (held?.date) days[id] = held.date;
    }
    return days;
  }

  // Revision fixed at 1: hand deliveries saved before this path were hashed at revision 1, and must still read as unchanged.
  private staffHash(item: StaffDelivery): Promise<string> {
    return sha256Hex(JSON.stringify(sortKeys({ ...item, revision: 1 })));
  }

  /** "put" writes whatever is there (an import); "add" and "edit" are the form's. Edit keeps the held source, if staff made it. */
  private staffSave(item: StaffDelivery, hash: string, by: Actor, mode: "add" | "edit" | "put", added: () => void): DeliveryResult {
    const { externalId } = item;
    const held = this.db.select().from(delivery).where(eq(delivery.externalId, externalId)).get();
    if (mode === "add" && held) return { externalId, result: "invalid", error: EXISTS };
    if (mode === "edit" && (!held || held.removed)) return { externalId, result: "invalid", error: NOT_HERE };
    const source = (mode === "add" ? "hand" : mode === "put" ? "csv" : held!.source) as Source;
    if (held && (held.source !== source || !isStaffMade(held.source))) return { externalId, result: "invalid", error: FOREIGN };
    // A csv row keeps its last import's hash through an edit (see below), so only an import may use it as "the file is unchanged".
    const keepsImportHash = mode === "edit" && source === "csv";
    // Removal keeps the hash, so the same content again leaves a removed row removed; only different content brings it back.
    if (held && !keepsImportHash && held.inputHash === hash) return { externalId, result: "unchanged" };
    const { version, settings } = this.currentFields();
    const revision = held ? held.revision + 1 : 1;
    // The edit form sends back what the check filled in (default minutes, the fallback name) as if typed, so the hash cannot tell.
    if (held && !held.removed && held.data) {
      const checked = checkDelivery({ ...item, revision }, settings, addressText(item.address));
      if (checked.ok && sameDelivery(checked.delivery, stored(held.data))) {
        // The file now says what staff made it say: remember that, or the next file with this row would save over a later edit.
        if (mode === "put") this.db.update(delivery).set({ inputHash: hash }).where(eq(delivery.externalId, externalId)).run();
        return { externalId, result: "unchanged", ...(checked.ignored.length && { ignored: checked.ignored }) };
      }
    }
    // An edit of a csv row must not make the file's own row look changed: it would save back over the edit, or revive a removal.
    return this.putDelivery({ ...item, revision }, keepsImportHash ? held!.inputHash ?? hash : hash, { by, source, version, settings }, added);
  }

  async removeByStaff(organizationId: string, externalId: string, by: Actor): Promise<DeliveryResult> {
    this.bind(organizationId);
    return this.ctx.storage.transactionSync((): DeliveryResult => {
      const held = this.db.select().from(delivery).where(eq(delivery.externalId, externalId)).get();
      if (!held || held.removed) return { externalId, result: "invalid", error: NOT_HERE };
      if (!isStaffMade(held.source)) return { externalId, result: "invalid", error: FOREIGN };
      return this.removeDelivery({ externalId, revision: held.revision + 1 }, by, held.source as Source);
    });
  }

  /** The delivery as stored, for the edit form; only one staff made and that is still live. */
  async deliveryForEdit(organizationId: string, externalId: string): Promise<Delivery | null> {
    this.bind(organizationId);
    const held = this.db.select({ data: delivery.data, removed: delivery.removed, source: delivery.source }).from(delivery).where(eq(delivery.externalId, externalId)).get();
    return held && !held.removed && held.data && isStaffMade(held.source) ? stored(held.data) : null;
  }

  /** Where a live delivery came from; null when there is none. Lets the console tell an app's delivery from a missing one. */
  async liveSource(organizationId: string, externalId: string): Promise<string | null> {
    this.bind(organizationId);
    const held = this.db.select({ removed: delivery.removed, source: delivery.source }).from(delivery).where(eq(delivery.externalId, externalId)).get();
    return held && !held.removed ? held.source : null;
  }

  /** The store's only alarm: lookups and the daily clean-up, then the earlier of what each wants next. */
  async alarm(): Promise<void> {
    const storage = this.ctx.storage;
    // First, and synchronous: a failing lookup must not keep details past their days.
    const due = cleanupDue(storage);
    if (due !== null && due <= Date.now()) runCleanup(storage, Date.now());
    let lookups: number | null;
    try {
      lookups = await runLookups(storage, this.env);
    } catch (error) {
      console.error(`address lookups failed: ${error instanceof Error ? error.name : "unknown"}`);
      lookups = Date.now() + 60 * 60_000;
    }
    const wakes = [lookups, cleanupDue(storage)].filter((at): at is number => at !== null);
    if (wakes.length) await storage.setAlarm(Math.min(...wakes));
    else await storage.deleteAlarm();
  }

  async retention(organizationId: string): Promise<number> {
    this.bind(organizationId);
    return retentionDays(this.ctx.storage);
  }

  // A result, not a throw: an error crossing RPC keeps only its message.
  async saveRetention(organizationId: string, days: number, by: Actor): Promise<{ ok: true } | { problem: string }> {
    this.bind(organizationId);
    if (!validRetention(days)) return { problem: RETENTION_PROBLEM };
    this.ctx.storage.transactionSync(() => {
      this.ctx.storage.kv.put("retention_days", days);
      record(this.db, by, "retention_changed");
    });
    const holding = this.db.select({ id: delivery.externalId }).from(delivery).where(isNotNull(delivery.data)).limit(1).get();
    if (holding) await scheduleCleanup(this.ctx.storage, Date.now(), true);
    return { ok: true };
  }

  async timeZone(organizationId: string): Promise<string | null> {
    this.bind(organizationId);
    return zoneOf(this.ctx.storage);
  }

  async saveTimeZone(organizationId: string, zone: string | null, by: Actor): Promise<{ ok: true } | { problem: string }> {
    this.bind(organizationId);
    if (zone !== null && !validZone(zone)) return { problem: "Choose a time zone from the list." };
    this.ctx.storage.transactionSync(() => {
      if (zone === null) this.ctx.storage.kv.delete("time_zone");
      else this.ctx.storage.kv.put("time_zone", zone);
      record(this.db, by, "time_zone_changed");
    });
    const holding = this.db.select({ id: delivery.externalId }).from(delivery).where(isNotNull(delivery.data)).limit(1).get();
    if (holding) await scheduleCleanup(this.ctx.storage, Date.now(), true);
    return { ok: true };
  }

  async startPoint(organizationId: string): Promise<StartPoint | null> {
    this.bind(organizationId);
    return this.ctx.storage.kv.get<StartPoint>("start_point") ?? null;
  }

  // The caller has parsed the value. The audit row carries no values: it outlives the setting.
  async saveStartPoint(organizationId: string, value: StartPoint | null, by: Actor): Promise<void> {
    this.bind(organizationId);
    this.ctx.storage.transactionSync(() => {
      if (value === null) this.ctx.storage.kv.delete("start_point");
      else this.ctx.storage.kv.put("start_point", value);
      record(this.db, by, "start_point_changed");
    });
  }

  // For lookups made outside the store (the start point): they spend the same daily cap as the background ones.
  async reserveLookup(organizationId: string): Promise<boolean> {
    this.bind(organizationId);
    return reserveLookup(this.ctx.storage);
  }

  async countExpired(organizationId: string, days: number): Promise<number> {
    this.bind(organizationId);
    return countExpired(this.ctx.storage, Date.now(), days);
  }

  /** At most MAX_APP_KEYS ids are read; each gets one answer, in the order given. */
  async appActivity(organizationId: string, keyIds: string[], since: number): Promise<AppActivity[]> {
    this.bind(organizationId);
    const sql = this.ctx.storage.sql;
    return keyIds.slice(0, MAX_APP_KEYS).map((keyId) => ({
      keyId,
      lastAt: sql.exec<{ at: number | null }>(APP_LAST_SQL, keyId).one().at,
      deliveries: sql.exec<{ n: number }>(APP_DELIVERIES_SQL, keyId, since).one().n,
    }));
  }

  async dashboard(organizationId: string, today: string): Promise<{ deliveries: number; lookingUp: number; notFound: number; activity: AuditRow[] }> {
    this.bind(organizationId);
    const sql = this.ctx.storage.sql;
    const deliveries = sql.exec<{ n: number }>("SELECT COUNT(*) AS n FROM delivery WHERE date = ? AND removed = 0 AND data IS NOT NULL", today).one().n;
    // A building counts once however many deliveries wait on it; one sent with its own point never waits on a lookup.
    const buildings = (status: string) =>
      sql
        .exec<{ n: number }>(
          `SELECT COUNT(DISTINCT d.address_key) AS n FROM delivery d JOIN address_point a ON a.key = d.address_key
           WHERE d.date = ? AND d.removed = 0 AND d.data IS NOT NULL AND json_extract(d.data, '$.point') IS NULL AND a.status = ?`,
          today,
          status,
        )
        .one().n;
    const activity = sql
      .exec<{ at: number; actorKind: AuditRow["actorKind"]; actorId: string; action: AuditAction }>(
        "SELECT at, actor_kind AS actorKind, actor_id AS actorId, action FROM audit_log ORDER BY id DESC LIMIT 200",
      )
      .toArray();
    return { deliveries, lookingUp: buildings("pending"), notFound: buildings("not_found"), activity };
  }

  private putDelivery(input: SentDelivery, hash: string, ctx: WriteContext, added: () => void): DeliveryResult {
    const { externalId, revision } = input;
    const { by, source, version, settings } = ctx;
    const held = this.db.select().from(delivery).where(eq(delivery.externalId, externalId)).get();
    if (held && held.source !== source) return { externalId, result: "invalid", error: FOREIGN };
    if (held && revision <= held.revision) {
      // Only a true repeat is "unchanged": different data under a used revision was not accepted, and must say so.
      // A row with no hash (from before hashes) cannot prove it, so it says "stale".
      const repeat = revision === held.revision && !held.removed && held.inputHash !== null && held.inputHash === hash;
      return { externalId, result: repeat ? "unchanged" : "stale" };
    }
    const checked = checkDelivery(input, settings, isStaffMade(source) ? addressText(input.address) : undefined);
    if (!checked.ok) return { externalId, result: "invalid", error: checked.error };
    const stored = checked.delivery;
    const key = addressKey(stored.address);
    const now = new Date();
    const row = {
      date: stored.date,
      revision,
      removed: false,
      data: stored,
      addressKey: key,
      updatedAt: now,
      source,
      schemaVersion: version,
      orderRef: stored.orderRef,
      inputHash: hash,
    };
    this.db.insert(delivery).values({ externalId, ...row }).onConflictDoUpdate({ target: delivery.externalId, set: row }).run();
    record(this.db, by, held && !held.removed ? "changed" : "received", externalId, revision);
    if (!stored.point) {
      const row = { key, status: "pending" as const, attempts: 0, nextTryAt: now.getTime(), updatedAt: now };
      if (this.db.insert(addressPoint).values(row).onConflictDoNothing().returning({ key: addressPoint.key }).all().length) added();
    }
    return { externalId, result: "saved", ...(checked.ignored.length && { ignored: checked.ignored }) };
  }

  async removeDeliveries(organizationId: string, removals: DeliveryRemoval[], by: Actor, source: Source): Promise<DeliveryResult[]> {
    this.bind(organizationId);
    return this.ctx.storage.transactionSync(() => removals.map((r) => this.removeDelivery(r, by, source)));
  }

  private removeDelivery({ externalId, revision }: DeliveryRemoval, by: Actor, source: Source): DeliveryResult {
    const held = this.db.select().from(delivery).where(eq(delivery.externalId, externalId)).get();
    if (held && held.source !== source) return { externalId, result: "invalid", error: FOREIGN };
    if (held && revision < held.revision) return { externalId, result: "stale" };
    const row = { revision, removed: true, updatedAt: new Date() };
    this.db.insert(delivery).values({ externalId, source, ...row }).onConflictDoUpdate({ target: delivery.externalId, set: row }).run();
    if (held?.removed) return { externalId, result: "unchanged" };
    record(this.db, by, "removed", externalId, revision);
    return { externalId, result: "removed" };
  }

  private deliveryRows(date: string) {
    return this.db
      .select({ data: delivery.data, point: addressPoint, source: delivery.source })
      .from(delivery)
      .leftJoin(addressPoint, eq(addressPoint.key, delivery.addressKey))
      .where(and(eq(delivery.date, date), eq(delivery.removed, false), isNotNull(delivery.data)))
      .orderBy(delivery.externalId)
      .all();
  }

  async listDeliveries(organizationId: string, date: string): Promise<DeliveryView[]> {
    this.bind(organizationId);
    return this.deliveryRows(date).map(({ data, point }) => ({ ...stored(data!), location: locationOf(data!, point) }));
  }

  /** The same list as the app's, plus where each delivery came from. */
  async deliveriesForStaff(organizationId: string, date: string): Promise<(DeliveryView & { source: Source })[]> {
    this.bind(organizationId);
    return this.deliveryRows(date).map(({ data, point, source }) => ({ ...stored(data!), location: locationOf(data!, point), source: source as Source }));
  }

  private writeRoutes(date: string, plan: StoredPlan): void {
    for (const table of [route, routeStop, routeUnassigned]) this.db.delete(table).where(eq(table.planDate, date)).run();
    plan.routes.forEach((r, position) => {
      this.db.insert(route).values({ planDate: date, driverId: r.driverId, position, shiftStart: r.shiftStart, shiftEnd: r.shiftEnd, driveMinutes: r.driveMinutes, distanceMetres: r.distanceMetres }).run();
      r.stops.forEach((s, i) => {
        this.db.insert(routeStop).values({ planDate: date, externalId: s.externalId, driverId: r.driverId, position: i, arrival: s.arrival, legMinutes: s.legMinutes }).run();
      });
    });
    for (const u of plan.unassigned) this.db.insert(routeUnassigned).values({ planDate: date, externalId: u.externalId, reason: u.reason }).run();
  }

  /** Replaces the day's plan with a fresh draft; a failure midway rolls back and leaves the old one. */
  async savePlan(organizationId: string, date: string, plan: StoredPlan, pinKeys: Record<string, string>, by: Actor): Promise<void> {
    this.bind(organizationId);
    this.ctx.storage.transactionSync(() => {
      const row = { status: "draft" as const, engine: plan.engine, plannedAt: Date.now(), publishedAt: null, pinKeys };
      this.db.insert(routePlan).values({ date, ...row }).onConflictDoUpdate({ target: routePlan.date, set: row }).run();
      this.writeRoutes(date, plan);
      record(this.db, by, "plan_created");
    });
    // A plan keeps pin coordinates, so a clean-up must be due even when no delivery holds details.
    await scheduleCleanup(this.ctx.storage, Date.now());
  }

  async readPlan(organizationId: string, date: string): Promise<HeldPlan | null> {
    this.bind(organizationId);
    return this.loadPlan(date);
  }

  private loadPlan(date: string): HeldPlan | null {
    const head = this.db.select().from(routePlan).where(eq(routePlan.date, date)).get();
    if (!head) return null;
    const stops = this.db.select().from(routeStop).where(eq(routeStop.planDate, date)).orderBy(routeStop.position).all();
    const routes = this.db.select().from(route).where(eq(route.planDate, date)).orderBy(route.position).all();
    const unassigned = this.db.select().from(routeUnassigned).where(eq(routeUnassigned.planDate, date)).orderBy(sql`rowid`).all();
    return {
      plan: {
        date,
        status: head.status,
        engine: head.engine,
        routes: routes.map((r) => ({
          driverId: r.driverId,
          shiftStart: r.shiftStart,
          shiftEnd: r.shiftEnd,
          driveMinutes: r.driveMinutes,
          distanceMetres: r.distanceMetres,
          stops: stops.filter((s) => s.driverId === r.driverId).map((s) => ({ externalId: s.externalId, arrival: s.arrival, legMinutes: s.legMinutes })),
        })),
        unassigned: unassigned.map((u) => ({ externalId: u.externalId, reason: u.reason })),
      },
      pinKeys: head.pinKeys,
      plannedAt: head.plannedAt,
      publishedAt: head.publishedAt,
    };
  }

  /**
   * Keeps the day's status and pins, adding the pin of a stop placed since: only what is on the routes changes.
   * `expected` is the plan the edit was built from: if the day has been planned, edited or published since, nothing is
   * written, so a slow edit cannot undo someone else's re-plan.
   */
  async saveEdit(organizationId: string, date: string, plan: StoredPlan, by: Actor, expected: { plan: StoredPlan; plannedAt: number }, addedPins: Record<string, string> = {}): Promise<"saved" | "no plan" | "changed"> {
    this.bind(organizationId);
    return this.ctx.storage.transactionSync((): "saved" | "no plan" | "changed" => {
      const held = this.db.select({ pinKeys: routePlan.pinKeys }).from(routePlan).where(eq(routePlan.date, date)).get();
      if (!held) return "no plan";
      const now = this.loadPlan(date)!;
      if (now.plannedAt !== expected.plannedAt || JSON.stringify(now.plan) !== JSON.stringify(expected.plan)) return "changed";
      if (Object.keys(addedPins).length) this.db.update(routePlan).set({ pinKeys: { ...held.pinKeys, ...addedPins } }).where(eq(routePlan.date, date)).run();
      this.writeRoutes(date, plan);
      record(this.db, by, "route_edited");
      return "saved";
    });
  }

  /** `expected` is the plan the dispatcher looked at: a day planned or edited since is not published, so nobody publishes routes they have not seen. */
  async publishPlan(organizationId: string, date: string, by: Actor, expected: { plan: StoredPlan; plannedAt: number }): Promise<"published" | "no plan" | "already published" | "changed"> {
    this.bind(organizationId);
    return this.ctx.storage.transactionSync((): "published" | "no plan" | "already published" | "changed" => {
      const now = this.loadPlan(date);
      if (!now) return "no plan";
      if (now.plan.status === "published") return "already published";
      if (now.plannedAt !== expected.plannedAt || JSON.stringify(now.plan) !== JSON.stringify(expected.plan)) return "changed";
      this.db.update(routePlan).set({ status: "published", publishedAt: Date.now() }).where(eq(routePlan.date, date)).run();
      record(this.db, by, "plan_published");
      return "published";
    });
  }

  /** Where a plan's deliveries stand now: removed, on another date, or held with their details erased. An id never seen has no row. */
  async deliveryStates(organizationId: string, ids: string[]): Promise<{ externalId: string; date: string | null; removed: boolean }[]> {
    this.bind(organizationId);
    const found = [];
    // A statement binds at most 100 values.
    for (let i = 0; i < ids.length; i += 90) {
      found.push(...this.db.select({ externalId: delivery.externalId, date: delivery.date, removed: delivery.removed }).from(delivery).where(inArray(delivery.externalId, ids.slice(i, i + 90))).all());
    }
    return found;
  }

  /** Only a published plan tells who drives what; a draft is still the planner's. */
  async plannedDriversByStop(organizationId: string, date: string): Promise<Record<string, string>> {
    this.bind(organizationId);
    const rows = this.db
      .select({ externalId: routeStop.externalId, driverId: routeStop.driverId })
      .from(routeStop)
      .innerJoin(routePlan, eq(routePlan.date, routeStop.planDate))
      .where(and(eq(routeStop.planDate, date), eq(routePlan.status, "published")))
      .all();
    return Object.fromEntries(rows.map((r) => [r.externalId, r.driverId]));
  }

  /** A pin set by staff for the building, or a fresh lookup of one that could not be found. */
  async fixPin(organizationId: string, externalId: string, fix: { lat: number; lng: number } | "retry", by: Actor): Promise<"fixed" | "no delivery" | "not retryable"> {
    this.bind(organizationId);
    const result = this.ctx.storage.transactionSync((): "fixed" | "no delivery" | "not retryable" => {
      const held = this.db.select({ key: delivery.addressKey, data: delivery.data, removed: delivery.removed }).from(delivery).where(eq(delivery.externalId, externalId)).get();
      if (!held || held.removed || !held.data || !held.key) return "no delivery";
      const now = new Date();
      if (fix === "retry") {
        const point = this.db.select({ status: addressPoint.status }).from(addressPoint).where(eq(addressPoint.key, held.key)).get();
        if (point?.status !== "not_found") return "not retryable";
        this.db.update(addressPoint).set({ status: "pending", attempts: 0, nextTryAt: now.getTime(), lat: null, lng: null, source: null, updatedAt: now }).where(eq(addressPoint.key, held.key)).run();
      } else {
        const row = { status: "found" as const, lat: fix.lat, lng: fix.lng, source: "staff" as const, attempts: 0, updatedAt: now };
        this.db.insert(addressPoint).values({ key: held.key, nextTryAt: now.getTime(), ...row }).onConflictDoUpdate({ target: addressPoint.key, set: row }).run();
      }
      record(this.db, by, "pin_fixed", externalId);
      return "fixed";
    });
    if (result === "fixed" && fix === "retry") {
      // Never later than an alarm already set: it may be waiting on something else.
      const now = Date.now();
      const current = await this.ctx.storage.getAlarm();
      if (current === null || current > now) await this.ctx.storage.setAlarm(now);
    }
    return result;
  }
}
