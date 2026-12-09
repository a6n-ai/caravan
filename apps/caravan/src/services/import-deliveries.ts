import { MAX_BATCH } from "@caravan/sdk";
import { ForbiddenError, ValidationError } from "@foundry/commons/errors";
import { z } from "zod";
import { orgFor } from "../do/client";
import { FOREIGN, type StaffDelivery } from "../do/delivery-errors";
import type { Env } from "../env";
import { ignoredLabels, plainError, type FieldSettings } from "../shared/delivery-fields";
import { sha256Hex, sortKeys } from "../shared/hash";
import { MAX_ORDER_REF, type CheckAnswer, type ImportAnswer, type ImportRowIn, type Refusal } from "../shared/import";
import { allows } from "../shared/permissions";
import type { Principal } from "./principal";
import { byPerson, parseTyped, staffSettings } from "./staff-deliveries";

const UNREADABLE = "That file could not be read. Reload the page and try again.";
const TOO_LONG = "Order number is too long";
const USED = "Order number: already used by a delivery that did not come from a file";

const inputSchema = z.object({ rows: z.array(z.object({ row: z.number().int().min(1).max(1_000_000), delivery: z.record(z.string(), z.unknown()) })).max(MAX_BATCH) });

// The browser is not trusted: the shape, then every row, are judged here as a hand send is.
function readRows(p: Principal, input: unknown): ImportRowIn[] {
  if (!allows(p.roles, "delivery", "write")) throw new ForbiddenError();
  const parsed = inputSchema.safeParse(input);
  if (!parsed.success) throw new ValidationError(UNREADABLE);
  return parsed.data.rows;
}

type Parsed = { row: number; item: StaffDelivery } | Refusal;

const parseRow = ({ row, delivery }: ImportRowIn, settings: FieldSettings): Parsed => {
  // Before the parse, which would call a 61 to 64 character one fine and a longer one by another name.
  if (typeof delivery.orderRef === "string" && delivery.orderRef.trim().length > MAX_ORDER_REF) return { row, error: TOO_LONG };
  const parsed = parseTyped(delivery, "csv_check", settings);
  return parsed.ok ? { row, item: parsed.item } : { row, error: parsed.error };
};

/** The same order number is the same delivery on every import; without one, the same content is. */
async function withId(item: StaffDelivery): Promise<StaffDelivery> {
  const { externalId: _id, ...content } = item;
  const orderRef = item.orderRef?.trim();
  // The hash is of the parsed output, so a missing key and a null one are one delivery.
  const id = orderRef ? orderRef : (await sha256Hex(JSON.stringify(sortKeys(content)))).slice(0, 32);
  return { ...item, externalId: `csv_${id}` };
}

const parsedRows = async (env: Env, p: Principal, rows: ImportRowIn[]) => {
  const settings = await staffSettings(env, p);
  return { settings, parsed: rows.map((r) => parseRow(r, settings)) };
};

const isItem = (r: Parsed): r is { row: number; item: StaffDelivery } => "item" in r;

export async function checkImport(env: Env, p: Principal, input: unknown): Promise<CheckAnswer> {
  const rows = readRows(p, input);
  const { settings, parsed } = await parsedRows(env, p, rows);
  const items = parsed.filter(isItem);
  const org = orgFor(env, p.organizationId);
  const verdicts = await org.checkStaffDeliveries(p.organizationId, items.map((r) => r.item));
  const refused = new Map<number, Refusal>();
  parsed.forEach((r) => "error" in r && refused.set(r.row, r));
  items.forEach(({ row }, i) => verdicts[i] !== null && refused.set(row, { row, error: plainError(verdicts[i]!, settings) }));
  const withIds = await Promise.all(items.map((r) => withId(r.item)));
  const held = await org.heldDays(p.organizationId, [...new Set(withIds.map((i) => i.externalId))]);
  const moves = withIds.filter((i) => held[i.externalId] !== undefined && held[i.externalId] !== i.date).length;
  return { refused: [...refused.values()].sort((a, b) => a.row - b.row), moves };
}

export async function importDeliveries(env: Env, p: Principal, input: unknown): Promise<ImportAnswer> {
  const rows = readRows(p, input);
  const { settings, parsed } = await parsedRows(env, p, rows);
  const refused: Refusal[] = parsed.filter((r): r is Refusal => "error" in r);
  const ready = parsed.filter(isItem);
  const items = await Promise.all(ready.map((r) => withId(r.item)));
  const results = items.length ? await orgFor(env, p.organizationId).importByStaff(p.organizationId, items, byPerson(p), "csv") : [];
  let saved = 0;
  let unchanged = 0;
  const ignored = new Set<string>();
  results.forEach((result, i) => {
    result.ignored?.forEach((key) => ignored.add(key));
    if (result.result === "saved") saved++;
    else if (result.result === "unchanged") unchanged++;
    else refused.push({ row: ready[i].row, error: result.error === FOREIGN ? USED : plainError(result.error ?? "That delivery could not be saved", settings) });
  });
  return { saved, unchanged, refused: refused.sort((a, b) => a.row - b.row), ignored: ignoredLabels([...ignored], settings) };
}
