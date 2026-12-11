import { describe, expect, it } from "vitest";
import { isValidTile, overlaps, tileBox } from "../src/map/tile-bounds";

// A `\d{1,3}` validator capped coordinates at 999, so tiles above zoom 9 returned 400 and the map was blank.
describe("isValidTile", () => {
  it.each([
    ["11", "572", "375"],
    ["13", "2291", "2988"],
    ["14", "4583", "5976"],
    ["18", "73339", "95627"],
    ["22", "4194303", "4194303"],
    ["0", "0", "0"],
  ])("accepts real tile %s/%s/%s", (z, x, y) => {
    expect(isValidTile(z, x, y)).toBe(true);
  });

  it.each([
    ["23", "1", "1"],
    ["2", "4", "0"],
    ["2", "0", "4"],
    ["-1", "0", "0"],
    ["abc", "0", "0"],
    ["10", "-1", "5"],
    ["10", "99999999", "5"],
    ["10", "1e3", "5"],
    ["10", "5", "../../etc"],
    ["10", "", "5"],
  ])("rejects %s/%s/%s", (z, x, y) => {
    expect(isValidTile(z, x, y)).toBe(false);
  });
});

describe("tileBox and overlaps", () => {
  it("covers the whole world at zoom 0", () => {
    const box = tileBox(0, 0, 0);
    expect(box.west).toBe(-180);
    expect(box.east).toBe(180);
    expect(box.north).toBeCloseTo(85.0511, 3);
    expect(box.south).toBeCloseTo(-85.0511, 3);
  });
  it("puts Toronto's zoom-11 tile inside southern Ontario and Delhi's far outside it", () => {
    const ontario = { minLon: -83, minLat: 42, maxLon: -78, maxLat: 45 };
    expect(overlaps(tileBox(11, 572, 750), ontario)).toBe(true);
    expect(overlaps(tileBox(11, 1448, 855), ontario)).toBe(false);
  });
  it("counts a tile that only touches the edge", () => {
    const box = tileBox(2, 2, 1);
    expect(overlaps(box, { minLon: box.east, minLat: box.south, maxLon: box.east + 10, maxLat: box.north })).toBe(true);
  });
});
