import { describe, expect, it } from "vitest";
import { rowActions } from "../src/components/deliveries/row-actions";
import type { DeliveryRow } from "../src/shared/console";

const row = (over: Partial<DeliveryRow> = {}): DeliveryRow => ({ externalId: "a", name: "A", address: "1 Main St", pin: "found", pinSource: "lookup", from: "file", point: null, driver: null, ...over });
const handlers = { edit: () => {}, remove: () => {}, place: () => {}, lookAgain: () => {} };
const shown = (r: DeliveryRow, canWrite = true) => rowActions(r, canWrite, handlers).filter((a) => !a.hidden).map((a) => a.label);

describe("rowActions", () => {
  it("gives nothing to someone who cannot write", () => {
    expect(shown(row(), false)).toEqual([]);
  });
  it("lets staff edit, remove and place a hand-added or imported delivery, destructive last", () => {
    expect(shown(row())).toEqual(["Edit", "Remove", "Place the pin"]);
  });
  it("leaves an app-sent delivery to its sender: no edit, no remove", () => {
    expect(shown(row({ from: "app" }))).toEqual(["Place the pin"]);
  });
  it("offers a new lookup only when the address was not found", () => {
    expect(shown(row({ pin: "not_found" }))).toContain("Look it up again");
    expect(shown(row({ pin: "doubtful" }))).not.toContain("Look it up again");
  });
});
