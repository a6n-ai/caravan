// Pure: no Node or Workers imports, so the vitest workers pool can load it.
export type D1Binding = { binding: string; name: string; id: string };

// shortcut: the trailing-comma regex can touch a string holding ",}" or ",]"; use jsonc-parser if that ever happens.
export function stripJsonc(text: string): string {
  let out = "";
  let inString = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (inString) {
      out += c;
      if (c === "\\") out += text[++i] ?? "";
      else if (c === '"') inString = false;
    } else if (c === '"') {
      inString = true;
      out += c;
    } else if (c === "/" && text[i + 1] === "/") {
      while (i < text.length && text[i] !== "\n") i++;
      out += "\n";
    } else if (c === "/" && text[i + 1] === "*") {
      const end = text.indexOf("*/", i + 2);
      if (end < 0) throw new Error("unterminated block comment in wrangler config");
      i = end + 1;
    } else {
      out += c;
    }
  }
  return out.replace(/,(\s*[}\]])/g, "$1");
}

export function parseD1(text: string): D1Binding[] {
  const raw = JSON.parse(stripJsonc(text)) as { d1_databases?: { binding: string; database_name: string; database_id: string }[] };
  return (raw.d1_databases ?? []).map((d) => ({ binding: d.binding, name: d.database_name, id: d.database_id }));
}

export const missing = (desired: string[], existing: string[]): string[] => desired.filter((name) => !existing.includes(name));
