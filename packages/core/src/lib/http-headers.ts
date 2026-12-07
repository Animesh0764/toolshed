import { ToolError } from "../errors";

export interface HeaderBlock {
  status: number | null;
  /** lowercase name → values (in order) */
  map: Map<string, string[]>;
  names: Map<string, string>;
}

/** Parse a raw HTTP header block: optional status line, "Name: value" lines, curl -i / devtools copies. */
export function parseHeaderBlock(text: string, what = "headers"): HeaderBlock {
  const map = new Map<string, string[]>();
  const names = new Map<string, string>();
  let status: number | null = null;
  for (const raw of text.replace(/\r/g, "").split("\n")) {
    const line = raw.trim().replace(/^[<>]\s*/, ""); // curl -v prefixes
    if (!line) continue;
    const st = /^HTTP\/[\d.]+\s+(\d{3})/.exec(line);
    if (st) {
      status = Number(st[1]);
      continue;
    }
    const m = /^([!#$%&'*+.^_`|~0-9A-Za-z-]+):\s*(.*)$/.exec(line);
    if (!m) continue;
    const k = (m[1] as string).toLowerCase();
    names.set(k, m[1] as string);
    map.set(k, [...(map.get(k) ?? []), (m[2] as string).trim()]);
  }
  if (!map.size && status === null)
    throw new ToolError("no_headers", `No headers found in the ${what}.`, {
      hint: "Paste lines like Content-Type: text/html, as shown by curl -I or the browser's Network tab (view source).",
    });
  return { status, map, names };
}

export const first = (h: HeaderBlock, k: string) => h.map.get(k)?.[0];
export const all = (h: HeaderBlock, k: string) => h.map.get(k) ?? [];
/** Comma-joined values (for list headers). */
export const joined = (h: HeaderBlock, k: string) => all(h, k).join(", ");
