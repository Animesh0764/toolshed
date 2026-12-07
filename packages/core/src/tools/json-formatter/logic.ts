import type { Node, ParseError } from "jsonc-parser";
import { ToolError } from "../../errors";
import { offsetToLineCol } from "../../lib/text";

const ERROR_TEXT: Record<number, [string, string]> = {
  1: ["Invalid symbol", "Check for a stray character, an unquoted key, or single quotes (JSON needs double quotes)."],
  2: ["Invalid number format", "JSON numbers can't have leading zeros, a leading '+', or be NaN/Infinity."],
  3: ["Expected a property name", "Keys must be double-quoted strings."],
  4: ["Expected a value", "There may be a trailing comma or a missing value after a ':'."],
  5: ["Expected ':' after the property name", "Each key must be followed by a colon and a value."],
  6: ["Expected ',' between items", "Separate object members and array items with commas."],
  7: ["Expected '}'", "An object isn't closed, or a comma is missing."],
  8: ["Expected ']'", "An array isn't closed, or a comma is missing."],
  9: ["Unexpected end of input", "The JSON is truncated. Check that every { and [ is closed."],
  10: ["Comments aren't allowed in JSON", "Remove // and /* */ comments (that's JSONC, not JSON)."],
  11: ["Unexpected end of comment", "A /* comment is never closed."],
  12: ["Unexpected end of string", "A string is missing its closing double quote."],
  13: ["Unexpected end of number", "A number ends abruptly."],
  14: ["Invalid unicode escape", "Use \\uXXXX with exactly four hex digits."],
  15: ["Invalid escape character", 'Valid escapes are \\" \\\\ \\/ \\b \\f \\n \\r \\t \\uXXXX.'],
  16: ["Invalid character in string", "Control characters (like raw newlines or tabs) must be escaped inside strings."],
};

export interface FormatOptions {
  indent: "2" | "4" | "tab";
  sortKeys: boolean;
  minify: boolean;
}

export interface FormatResult {
  formatted: string;
  warnings: string[];
  stats: { type: string; keys: number; depth: number; bytesIn: number; bytesOut: number };
}

export async function formatJson(text: string, opts: FormatOptions): Promise<FormatResult> {
  if (text.trim() === "") throw new ToolError("empty_input", "Input is empty.", { hint: "Paste some JSON." });
  const { parseTree } = await import("jsonc-parser");
  const errors: ParseError[] = [];
  const root = parseTree(text, errors, {
    disallowComments: true,
    allowTrailingComma: false,
    allowEmptyContent: false,
  });
  const first = errors[0];
  if (first || !root) {
    const offset = first?.offset ?? 0;
    const { line, column } = offsetToLineCol(text, offset);
    const [msg, hint] = ERROR_TEXT[first?.error ?? 4] ?? ["Invalid JSON", "Check the syntax near this position."];
    // Position goes in details; each surface (web, CLI, MCP) formats it once.
    throw new ToolError("parse_error", `${msg}.`, { hint, line, column });
  }

  const warnings: string[] = [];
  let keys = 0;
  let depth = 0;
  const unit = opts.indent === "tab" ? "\t" : " ".repeat(Number(opts.indent));
  const raw = (n: Node) => text.slice(n.offset, n.offset + n.length);

  const emit = (node: Node, level: number): string => {
    depth = Math.max(depth, level + (node.type === "object" || node.type === "array" ? 1 : 0));
    switch (node.type) {
      case "object": {
        let props = (node.children ?? []).map((p) => {
          const [k, v] = p.children as [Node, Node];
          return { key: k.value as string, rawKey: raw(k), value: v, offset: k.offset };
        });
        keys += props.length;
        const seen = new Set<string>();
        for (const p of props) {
          if (seen.has(p.key)) {
            const { line } = offsetToLineCol(text, p.offset);
            warnings.push(`Duplicate key "${p.key}" at line ${line}. Most parsers keep only the last value.`);
          }
          seen.add(p.key);
        }
        if (opts.sortKeys) props = [...props].sort((a, b) => (a.key < b.key ? -1 : a.key > b.key ? 1 : 0));
        if (props.length === 0) return "{}";
        const parts = props.map((p) => `${p.rawKey}:${opts.minify ? "" : " "}${emit(p.value, level + 1)}`);
        return wrap("{", "}", parts, level);
      }
      case "array": {
        const items = (node.children ?? []).map((c) => emit(c, level + 1));
        if (items.length === 0) return "[]";
        return wrap("[", "]", items, level);
      }
      case "number": {
        const r = raw(node);
        if (/^-?\d+$/.test(r) && !Number.isSafeInteger(Number(r))) {
          warnings.push(`Integer ${r} is beyond 2^53. It is preserved here, but JavaScript's JSON.parse would round it.`);
        }
        return r;
      }
      default:
        return raw(node);
    }
  };

  const wrap = (open: string, close: string, parts: string[], level: number) => {
    if (opts.minify) return `${open}${parts.join(",")}${close}`;
    const pad = unit.repeat(level + 1);
    return `${open}\n${parts.map((p) => pad + p).join(",\n")}\n${unit.repeat(level)}${close}`;
  };

  const formatted = emit(root, 0);
  const enc = new TextEncoder();
  return {
    formatted,
    warnings,
    stats: {
      type: root.type,
      keys,
      depth,
      bytesIn: enc.encode(text).length,
      bytesOut: enc.encode(formatted).length,
    },
  };
}
