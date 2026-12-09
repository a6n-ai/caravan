export type Separator = "," | ";" | "\t";

export const MAX_FILE_BYTES = 1048576;
export const MAX_FILE_ROWS = 2000;

// Ties go to ";" then tab then ",": a comma inside a name or street is far likelier than a stray ";" or tab.
const SEPARATORS: Separator[] = [";", "\t", ","];

// A quote opens a field only right after a separator or line start, so a stray one in the middle of a cell does not hide the real separators.
// The first record with anything in it decides; a record of only separators and spaces (an empty spreadsheet row) is passed over.
function pickSeparator(text: string): Separator {
  let counts: Record<Separator, number> = { ",": 0, ";": 0, "\t": 0 };
  let inQuote = false;
  let atStart = true;
  let content = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (inQuote) {
      if (c === '"') {
        if (text[i + 1] === '"') i++;
        else inQuote = false;
      }
      continue;
    }
    if (c === '"' && atStart) {
      inQuote = true;
      atStart = false;
      content = true;
    } else if (c === "\n" || c === "\r") {
      if (content) break;
      counts = { ",": 0, ";": 0, "\t": 0 };
      atStart = true;
    } else if (c === "," || c === ";" || c === "\t") {
      counts[c]++;
      atStart = true;
    } else {
      atStart = false;
      if (c.trim() !== "") content = true;
    }
  }
  let best: Separator = ",";
  let most = 0;
  for (const s of SEPARATORS)
    if (counts[s] > most) {
      best = s;
      most = counts[s];
    }
  return best;
}

export function parseCsv(
  input: string,
): { ok: true; rows: string[][]; separator: Separator } | { ok: false; error: string } {
  const text = input.charCodeAt(0) === 0xfeff ? input.slice(1) : input;
  const separator = pickSeparator(text);
  const rows: string[][] = [];
  let row: string[] = [];
  let field = "";
  let inQuote = false;
  let atStart = true;
  let quoteRow = 0;

  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (inQuote) {
      if (c === "\r" && text[i + 1] === "\n") continue;
      if (c !== '"') field += c;
      else if (text[i + 1] === '"') {
        field += '"';
        i++;
      } else inQuote = false;
    } else if (c === '"' && atStart) {
      inQuote = true;
      atStart = false;
      quoteRow = rows.length + 1;
    } else if (c === separator) {
      row.push(field);
      field = "";
      atStart = true;
    } else if (c === "\n" || c === "\r") {
      if (c === "\r" && text[i + 1] === "\n") i++;
      row.push(field);
      rows.push(row);
      row = [];
      field = "";
      atStart = true;
    } else {
      field += c;
      atStart = false;
    }
  }

  if (inQuote) return { ok: false, error: `A quote opened on row ${quoteRow} is never closed. Check that row.` };
  // A final line break ends the last record; it does not start another one.
  if (!atStart || row.length > 0 || rows.length === 0) {
    row.push(field);
    rows.push(row);
  }
  return { ok: true, rows, separator };
}

export function decodeCsvBytes(bytes: ArrayBuffer): string {
  // Excel's "Unicode Text" is UTF-16 with a mark; read as UTF-8 or Windows-1252 it would be garbage.
  const [a, b] = new Uint8Array(bytes);
  if (a === 0xff && b === 0xfe) return new TextDecoder("utf-16le").decode(bytes);
  if (a === 0xfe && b === 0xff) return new TextDecoder("utf-16be").decode(bytes);
  try {
    return new TextDecoder("utf-8", { fatal: true }).decode(bytes);
  } catch {
    return new TextDecoder("windows-1252").decode(bytes);
  }
}

const isBlank = (row: string[]) => row.every((c) => c.trim() === "");

export function tableOf(rows: string[][]): { headers: string[]; data: { row: number; cells: string[] }[] } {
  const head = rows.findIndex((r) => !isBlank(r));
  if (head < 0) return { headers: [], data: [] };
  const headers = rows[head].map((h, i) => (h.trim() === "" ? `Column ${i + 1}` : h));
  const data: { row: number; cells: string[] }[] = [];
  for (let i = head + 1; i < rows.length; i++) if (!isBlank(rows[i])) data.push({ row: i + 1, cells: rows[i] });
  return { headers, data };
}

export function fileProblem(bytes: number, table: ReturnType<typeof tableOf>): string | null {
  if (bytes > MAX_FILE_BYTES) return "The file is bigger than 1 MB. Split it into smaller files and import them one at a time.";
  if (table.data.length === 0)
    return "The file has no deliveries in it. Its first row should name the columns, with one delivery on each row below.";
  if (table.data.length > MAX_FILE_ROWS)
    return "The file has more than 2,000 rows. Split it into smaller files and import them one at a time.";
  return null;
}
