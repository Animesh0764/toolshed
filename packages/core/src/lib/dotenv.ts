import { ToolError } from "../errors";

export interface EnvEntry {
  key: string;
  value: string;
  line: number;
  quote: "" | "'" | '"' | "`";
}

export interface ParsedEnv {
  entries: EnvEntry[];
  /** key → value (last occurrence wins, as in the dotenv package). */
  map: Map<string, string>;
  warnings: string[];
}

const KEY = /^[A-Za-z_][A-Za-z0-9_.-]*$/;

/**
 * Parse a .env file the way the dotenv package does: `KEY=value`, optional `export `, `#` comments,
 * single/double/backtick quotes (double quotes expand \n, \r, \t, \", \\), multi-line quoted values,
 * and `#` after whitespace starting an inline comment in unquoted values. Also accepts a JSON object.
 */
export function parseEnv(text: string, what = "input"): ParsedEnv {
  const t = text.trim();
  if (t.startsWith("{")) {
    let obj: unknown;
    try {
      obj = JSON.parse(t);
    } catch {
      throw new ToolError("parse_error", `The ${what} starts with { but isn't valid JSON.`, {
        hint: 'Paste KEY=value lines, or a JSON object like {"PORT": "8080"}.',
      });
    }
    if (!obj || typeof obj !== "object" || Array.isArray(obj))
      throw new ToolError("parse_error", `The ${what} JSON must be an object of names to values.`);
    const entries: EnvEntry[] = Object.entries(obj as Record<string, unknown>).map(([key, v], i) => ({
      key,
      value: typeof v === "string" ? v : JSON.stringify(v),
      line: i + 1,
      quote: "",
    }));
    return { entries, map: new Map(entries.map((e) => [e.key, e.value])), warnings: [] };
  }

  const lines = text.replace(/\r\n?/g, "\n").split("\n");
  const entries: EnvEntry[] = [];
  const warnings: string[] = [];
  for (let i = 0; i < lines.length; i++) {
    const raw = lines[i] as string;
    const line = raw.trim();
    if (!line || line.startsWith("#")) continue;
    const m = /^(?:export\s+)?([^=\s]+)\s*=\s*(.*)$/.exec(line);
    if (!m) {
      if (/^(?:export\s+)?[A-Za-z_][A-Za-z0-9_]*$/.test(line)) {
        warnings.push(`Line ${i + 1}: "${line.replace(/^export\s+/, "")}" has no = sign and was skipped.`);
        continue;
      }
      throw new ToolError("parse_error", `Line ${i + 1} of the ${what} isn't KEY=value.`, {
        hint: "Each line should look like NAME=value. Comments start with #.",
        line: i + 1,
        column: 1,
      });
    }
    const key = m[1] as string;
    if (!KEY.test(key))
      warnings.push(
        `Line ${i + 1}: "${key}" isn't a portable variable name (use letters, digits and _; don't start with a digit).`,
      );
    let rest = m[2] as string;
    let value: string;
    let quote: EnvEntry["quote"] = "";
    const q = rest[0];
    if (q === '"' || q === "'" || q === "`") {
      quote = q;
      // Find the closing quote, possibly on a later line.
      let body = rest.slice(1);
      let end = findClose(body, q);
      let j = i;
      while (end < 0 && j + 1 < lines.length) {
        j++;
        body += `\n${lines[j]}`;
        end = findClose(body, q);
      }
      if (end < 0)
        throw new ToolError("parse_error", `Line ${i + 1}: the ${q} quote is never closed.`, {
          hint: "Close the quote, or remove it for a plain value.",
          line: i + 1,
          column: raw.indexOf(q) + 1,
        });
      value = body.slice(0, end);
      const after = body.slice(end + 1).trim();
      if (after && !after.startsWith("#")) warnings.push(`Line ${j + 1}: text after the closing quote of ${key} was ignored.`);
      if (q === '"')
        value = value.replace(
          /\\([nrt"\\])/g,
          (_, c) => ({ n: "\n", r: "\r", t: "\t", '"': '"', "\\": "\\" })[c as "n"] as string,
        );
      i = j;
    } else {
      const hash = rest.search(/\s#/);
      if (hash >= 0) rest = rest.slice(0, hash);
      value = rest.trim();
    }
    entries.push({ key, value, line: i + 1, quote });
  }
  const map = new Map<string, string>();
  const seen = new Map<string, number>();
  for (const e of entries) {
    if (seen.has(e.key))
      warnings.push(`${e.key} is defined twice (lines ${seen.get(e.key)} and ${e.line}); the last one is used.`);
    seen.set(e.key, e.line);
    map.set(e.key, e.value);
  }
  return { entries, map, warnings };
}

function findClose(s: string, q: string): number {
  for (let i = 0; i < s.length; i++) {
    if (s[i] === "\\" && q === '"') {
      i++;
      continue;
    }
    if (s[i] === q) return i;
  }
  return -1;
}

/** Quote a value for a .env file only when needed. */
export function envQuote(v: string): string {
  if (v === "") return "";
  if (/^[A-Za-z0-9_./:@%+,-]+$/.test(v)) return v;
  return `"${v.replace(/\\/g, "\\\\").replace(/"/g, '\\"').replace(/\n/g, "\\n").replace(/\r/g, "\\r").replace(/\t/g, "\\t")}"`;
}

const PLACEHOLDER =
  /change_?me|replace_?me|your[_-]|<[^>]+>|^(todo|tbd|x{3,}|\.\.\.|example|dummy|secret|password|null|undefined)$/i;
export const looksPlaceholder = (v: string) => PLACEHOLDER.test(v.trim());

/** Short, non-reversible fingerprint so two values can be compared without showing them. */
export async function fingerprint(v: string): Promise<string> {
  const d = new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(v) as BufferSource));
  return Array.from(d.slice(0, 4), (b) => b.toString(16).padStart(2, "0")).join("");
}
