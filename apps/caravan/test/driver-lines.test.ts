import { describe, expect, it } from "vitest";
import { isPendingDriver, MAX_DRIVER_TEXT, MAX_NEW_DRIVERS, parseDriverLines, PENDING_PREFIX } from "../src/shared/driver";

const drivers = (text: string) => {
  const r = parseDriverLines(text);
  if (!r.ok) throw new Error(r.problems.join("; "));
  return r.drivers.map(({ line: _line, ...d }) => d);
};
const lines = (text: string) => {
  const r = parseDriverLines(text);
  if (!r.ok) throw new Error(r.problems.join("; "));
  return r.drivers.map((d) => d.line);
};
const problems = (text: string) => {
  const r = parseDriverLines(text);
  if (r.ok) throw new Error("expected problems");
  return r.problems;
};

describe("parsing a list of new drivers", () => {
  it("the text cap holds the longest list the parser accepts", () => {
    const longest = Array.from({ length: MAX_NEW_DRIVERS }, (_, i) => `${"n".repeat(60)} , ${String(i).padStart(8, "c")} , ${"x".repeat(100)}`).join("\r\n");
    expect(drivers(longest)).toHaveLength(MAX_NEW_DRIVERS);
    expect(longest.length).toBeLessThanOrEqual(MAX_DRIVER_TEXT);
  });

  it("takes a name alone", () => {
    expect(drivers("Ada")).toEqual([{ name: "Ada", code: null, note: null }]);
  });

  it("takes a name and a code", () => {
    expect(drivers("Ada, A1")).toEqual([{ name: "Ada", code: "A1", note: null }]);
  });

  it("leaves the code empty and keeps the note", () => {
    expect(drivers("Ada,, OptimoRoute 001")).toEqual([{ name: "Ada", code: null, note: "OptimoRoute 001" }]);
  });

  it("keeps commas inside the note", () => {
    expect(drivers("Ada, A1, a, b")).toEqual([{ name: "Ada", code: "A1", note: "a, b" }]);
  });

  it("trims CRLF line ends and spaces", () => {
    expect(drivers("  Ada , A1  \r\nBo\r\n")).toEqual([
      { name: "Ada", code: "A1", note: null },
      { name: "Bo", code: null, note: null },
    ]);
  });

  it("remembers the pasted line each driver came from, blank lines counted", () => {
    expect(lines("Ada\n\nBo, A1\r\n  \nCy")).toEqual([1, 3, 5]);
  });

  it("skips blank lines but counts them in line numbers", () => {
    expect(problems("Ada\n\n,\n")).toEqual(["Line 3: a name is required"]);
  });

  it("asks for a name when a line is only commas", () => {
    expect(problems(",,")).toEqual(["Line 1: a name is required"]);
  });

  it("limits the name to 60 characters", () => {
    expect(problems(`${"n".repeat(61)}`)).toEqual(["Line 1: a name is at most 60 characters"]);
    expect(drivers("n".repeat(60))).toHaveLength(1);
  });

  it("limits the code to 8 characters", () => {
    expect(problems("Ada, 123456789")).toEqual(["Line 1: a code is at most 8 characters"]);
    expect(drivers("Ada, 12345678")).toHaveLength(1);
  });

  it("limits the note to 100 characters", () => {
    expect(problems(`Ada, A1, ${"x".repeat(101)}`)).toEqual(["Line 1: a note is at most 100 characters"]);
    expect(drivers(`Ada, A1, ${"x".repeat(100)}`)).toHaveLength(1);
  });

  it("flags a code used twice, in any capitals, on the later line", () => {
    expect(problems("Ada, ab1\nBo, AB1")).toEqual(["Line 2: that code is used twice in this list"]);
  });

  it("collects every problem", () => {
    expect(problems(",\nAda, 123456789")).toEqual(["Line 1: a name is required", "Line 2: a code is at most 8 characters"]);
  });

  it("takes at most 50 drivers", () => {
    expect(drivers(Array.from({ length: MAX_NEW_DRIVERS }, (_, i) => `D${i}`).join("\n"))).toHaveLength(50);
    expect(problems(Array.from({ length: 51 }, (_, i) => `D${i}`).join("\n"))).toEqual(["Add at most 50 drivers at once"]);
  });

  it("wants at least one driver", () => {
    expect(problems("")).toEqual(["Add at least one driver"]);
    expect(problems(" \n\r\n ")).toEqual(["Add at least one driver"]);
  });

  it("never repeats what was typed", () => {
    const text = `${"SECRETNAME".repeat(7)}, SECRET1234, ${"SECRETNOTE".repeat(11)}\nx, SECRET1234`;
    const all = problems(text).join("\n");
    expect(all).not.toContain("SECRET");
    expect(problems(text).length).toBeGreaterThan(1);
  });
});

describe("pending driver ids", () => {
  it("are told apart by their prefix", () => {
    expect(PENDING_PREFIX).toBe("pen_");
    expect(isPendingDriver("pen_abc")).toBe(true);
    expect(isPendingDriver("usr_abc")).toBe(false);
  });
});
