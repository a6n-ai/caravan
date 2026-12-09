import { describe, expect, it } from "vitest";
import { decodeCsvBytes, fileProblem, MAX_FILE_BYTES, MAX_FILE_ROWS, parseCsv, tableOf } from "../src/shared/csv";

const rowsOf = (text: string) => {
  const r = parseCsv(text);
  if (!r.ok) throw new Error(r.error);
  return r;
};

describe("parseCsv", () => {
  it("drops a byte-order mark", () => {
    expect(rowsOf("﻿a,b\n1,2").rows).toEqual([["a", "b"], ["1", "2"]]);
  });

  it("reads comma, semicolon and tab files", () => {
    expect(rowsOf("a,b,c\n1,2,3")).toMatchObject({ separator: ",", rows: [["a", "b", "c"], ["1", "2", "3"]] });
    expect(rowsOf("a;b;c\n1;2;3")).toMatchObject({ separator: ";", rows: [["a", "b", "c"], ["1", "2", "3"]] });
    expect(rowsOf("a\tb\tc\n1\t2\t3")).toMatchObject({ separator: "\t", rows: [["a", "b", "c"], ["1", "2", "3"]] });
    expect(rowsOf('a;"b,c,d,e";c\n1;2;3')).toMatchObject({ separator: ";", rows: [["a", "b,c,d,e", "c"], ["1", "2", "3"]] });
    expect(rowsOf("a,b,c;d").separator).toBe(",");
    expect(rowsOf("a;b,c;d").separator).toBe(";");
  });

  it("picks the separator from the first non-blank record", () => {
    expect(rowsOf("\n\na;b\n1,2,3,4").separator).toBe(";");
  });

  it("a quoted field keeps commas, doubled quotes and line breaks", () => {
    expect(rowsOf('a,b\n"Gate ""B"",\nback",x').rows).toEqual([["a", "b"], ['Gate "B",\nback', "x"]]);
  });

  it("reads CRLF, LF and CR line ends", () => {
    const want = [["a", "b"], ["1", "2"], ["3", "4"]];
    expect(rowsOf("a,b\r\n1,2\r\n3,4").rows).toEqual(want);
    expect(rowsOf("a,b\n1,2\n3,4").rows).toEqual(want);
    expect(rowsOf("a,b\r1,2\r3,4").rows).toEqual(want);
    expect(rowsOf("a,b\n1,2\n3,4\n").rows).toEqual(want);
  });

  it("a quoted cell keeps its CRLF as typed, so a file imported before keeps its stored hash", () => {
    expect(rowsOf('a,b\r\n"x\r\ny",z').rows).toEqual([["a", "b"], ["x\r\ny", "z"]]);
  });
  it("a tie between separators prefers semicolon or tab over comma", () => {
    expect(rowsOf("Name;Street, no.\nAda;1 Main").separator).toBe(";");
    expect(rowsOf("Name\tStreet, no.\nAda\t1 Main").separator).toBe("\t");
    expect(rowsOf("a;b\tc").separator).toBe(";");
  });
  it("a leading row of only separators does not decide the separator", () => {
    expect(rowsOf(",,\nname;addr;x\n1;2;3").separator).toBe(";");
    expect(rowsOf(" ,, \n\t\nname;addr;x").separator).toBe(";");
    expect(rowsOf(",,").separator).toBe(",");
  });
  it("reads a whole spreadsheet export: byte-order mark, ';', CRLF, a quoted note with a line break and a doubled quote", () => {
    const text = '\ufeffName;Street, no.;Note\r\nAda;1 Main;"Ring ""twice"",\r\nthen wait"\r\nBo;2 Side;\r\n';
    expect(rowsOf(text)).toMatchObject({
      separator: ";",
      rows: [["Name", "Street, no.", "Note"], ["Ada", "1 Main", 'Ring "twice",\r\nthen wait'], ["Bo", "2 Side", ""]],
    });
  });
  it("keeps blank lines as blank records so row numbers match the spreadsheet", () => {
    expect(rowsOf("a,b\n\n1,2\n\n\n3,4").rows).toEqual([["a", "b"], [""], ["1", "2"], [""], [""], ["3", "4"]]);
  });

  it("a short row and a ragged long row are kept as they are", () => {
    expect(rowsOf("a,b,c\n1\n1,2,3,4,5").rows).toEqual([["a", "b", "c"], ["1"], ["1", "2", "3", "4", "5"]]);
    expect(rowsOf("a,b\n1,").rows).toEqual([["a", "b"], ["1", ""]]);
  });

  it("a field that has a quote in the middle is plain text", () => {
    expect(rowsOf('5" pipe,x"y,"z"').rows).toEqual([['5" pipe', 'x"y', "z"]]);
  });

  it("an unclosed quote is refused naming its row and nothing else", () => {
    expect(parseCsv('a,b\n1,2\n"secret address,3\n4,5')).toEqual({
      ok: false,
      error: "A quote opened on row 3 is never closed. Check that row.",
    });
  });

  it("an empty text parses to one blank record", () => {
    expect(rowsOf("").rows).toEqual([[""]]);
  });
});

describe("tableOf", () => {
  it("skips leading blank records for the header and keeps row numbers", () => {
    const t = tableOf(rowsOf("\n\nname,addr\nAnn,1 Main\n\nBo,2 Side\n").rows);
    expect(t.headers).toEqual(["name", "addr"]);
    expect(t.data).toEqual([
      { row: 4, cells: ["Ann", "1 Main"] },
      { row: 6, cells: ["Bo", "2 Side"] },
    ]);
  });

  it("names an empty header Column N", () => {
    expect(tableOf(rowsOf("name,,addr,\nA,B,C,D").rows).headers).toEqual(["name", "Column 2", "addr", "Column 4"]);
  });

  it("keeps short and long rows as read", () => {
    expect(tableOf(rowsOf("a,b\n1\n1,2,3").rows).data.map((d) => d.cells)).toEqual([["1"], ["1", "2", "3"]]);
  });

  it("treats a row of only empty cells as blank", () => {
    expect(tableOf(rowsOf("a,b\n,\n1,2").rows).data).toEqual([{ row: 3, cells: ["1", "2"] }]);
  });

  it("gives an empty table for a blank file", () => {
    expect(tableOf(rowsOf("").rows)).toEqual({ headers: [], data: [] });
  });
});

describe("fileProblem", () => {
  const table = (n: number) => ({ headers: ["a"], data: Array.from({ length: n }, (_, i) => ({ row: i + 2, cells: ["x"] })) });

  it("accepts 2,000 data rows and exactly MAX_FILE_BYTES", () => {
    expect(MAX_FILE_BYTES).toBe(1048576);
    expect(MAX_FILE_ROWS).toBe(2000);
    expect(fileProblem(MAX_FILE_BYTES, table(2000))).toBeNull();
  });

  it("refuses a file over 1 MB", () => {
    expect(fileProblem(MAX_FILE_BYTES + 1, table(1))).toBe(
      "The file is bigger than 1 MB. Split it into smaller files and import them one at a time.",
    );
  });

  it("refuses a file with no deliveries", () => {
    const msg = "The file has no deliveries in it. Its first row should name the columns, with one delivery on each row below.";
    expect(fileProblem(10, table(0))).toBe(msg);
    expect(fileProblem(0, { headers: [], data: [] })).toBe(msg);
  });

  it("refuses more than 2,000 rows", () => {
    expect(fileProblem(10, table(2001))).toBe(
      "The file has more than 2,000 rows. Split it into smaller files and import them one at a time.",
    );
  });
});

describe("decodeCsvBytes", () => {
  it("reads UTF-8", () => {
    expect(decodeCsvBytes(new TextEncoder().encode("Café").buffer as ArrayBuffer)).toBe("Café");
  });

  it("falls back to Windows-1252 when the bytes are not UTF-8", () => {
    expect(decodeCsvBytes(new Uint8Array([0x43, 0x61, 0x66, 0xe9]).buffer)).toBe("Café");
  });

  it("reads UTF-16 by its byte order mark, as Excel's Unicode Text saves a tab-separated file", () => {
    const text = "Name\tCity\nZoë\tToronto\n";
    const le = new Uint8Array(2 + text.length * 2);
    const be = new Uint8Array(2 + text.length * 2);
    le.set([0xff, 0xfe]);
    be.set([0xfe, 0xff]);
    [...text].forEach((c, i) => {
      const code = c.charCodeAt(0);
      le.set([code & 0xff, code >> 8], 2 + i * 2);
      be.set([code >> 8, code & 0xff], 2 + i * 2);
    });
    expect(decodeCsvBytes(le.buffer)).toBe(text);
    expect(decodeCsvBytes(be.buffer)).toBe(text);
    expect(rowsOf(decodeCsvBytes(le.buffer)).rows).toEqual([["Name", "City"], ["Zoë", "Toronto"]]);
  });
});
