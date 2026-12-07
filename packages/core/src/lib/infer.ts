/**
 * Infer a structural type model from JSON sample(s). Shared by the json-to-typescript, json-to-zod
 * and json-to-go-struct emitters, so all three agree on optionality, nullability and naming.
 */
import { ToolError } from "../errors";

export type Format = "datetime" | "date" | "email" | "url" | "uuid";

export type T =
  | { kind: "string"; formats: Set<Format> }
  | { kind: "integer" }
  | { kind: "number" }
  | { kind: "boolean" }
  | { kind: "null" }
  | { kind: "unknown" }
  | { kind: "array"; of: T }
  | { kind: "object"; fields: Map<string, Field>; name?: string }
  | { kind: "union"; types: T[] };

export interface Field {
  type: T;
  /** Missing in at least one sample object. */
  optional: boolean;
}

const FORMATS: [Format, RegExp][] = [
  ["datetime", /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2}(\.\d+)?)?(Z|[+-]\d{2}:\d{2})$/],
  ["date", /^\d{4}-\d{2}-\d{2}$/],
  ["uuid", /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i],
  // Conservative: only claim a format when strict validators will agree.
  ["email", /^[A-Za-z0-9._%+-]+@[A-Za-z0-9-]+(\.[A-Za-z0-9-]+)*\.[A-Za-z]{2,}$/],
  [
    "url",
    /^https?:\/\/[A-Za-z0-9.-]+(:\d+)?(\/[A-Za-z0-9\-._~%!$&'()*+,;=:@/]*)?(\?[A-Za-z0-9\-._~%!$&'()*+,;=:@/?]*)?(#[A-Za-z0-9\-._~%!$&'()*+,;=:@/?]*)?$/,
  ],
];

function detectFormats(s: string): Set<Format> {
  return new Set(FORMATS.filter(([, re]) => re.test(s)).map(([f]) => f));
}

export function infer(v: unknown): T {
  if (v === null) return { kind: "null" };
  if (Array.isArray(v)) return { kind: "array", of: v.length ? v.map(infer).reduce(merge) : { kind: "unknown" } };
  switch (typeof v) {
    case "string":
      return { kind: "string", formats: detectFormats(v) };
    case "number":
      return Number.isInteger(v) ? { kind: "integer" } : { kind: "number" };
    case "boolean":
      return { kind: "boolean" };
    case "object": {
      const fields = new Map<string, Field>();
      for (const [k, x] of Object.entries(v as Record<string, unknown>)) fields.set(k, { type: infer(x), optional: false });
      return { kind: "object", fields };
    }
    default:
      return { kind: "unknown" };
  }
}

const members = (t: T): T[] => (t.kind === "union" ? t.types : [t]);

/** Least upper bound of two types. */
export function merge(a: T, b: T): T {
  if (a.kind === "unknown") return b;
  if (b.kind === "unknown") return a;
  if (a.kind === "union" || b.kind === "union") {
    let out: T[] = members(a);
    for (const m of members(b)) out = addMember(out, m);
    return out.length === 1 ? (out[0] as T) : { kind: "union", types: out };
  }
  const m = mergeSame(a, b);
  return m ?? { kind: "union", types: [a, b] };
}

function addMember(types: T[], m: T): T[] {
  for (let i = 0; i < types.length; i++) {
    const merged = mergeSame(types[i] as T, m);
    if (merged) return types.map((t, j) => (j === i ? merged : t));
  }
  return [...types, m];
}

function mergeSame(a: T, b: T): T | undefined {
  if ((a.kind === "integer" || a.kind === "number") && (b.kind === "integer" || b.kind === "number"))
    return a.kind === "number" || b.kind === "number" ? { kind: "number" } : { kind: "integer" };
  if (a.kind !== b.kind) return undefined;
  switch (a.kind) {
    case "string": {
      const bf = (b as Extract<T, { kind: "string" }>).formats;
      return { kind: "string", formats: new Set([...a.formats].filter((f) => bf.has(f))) };
    }
    case "array":
      return { kind: "array", of: merge(a.of, (b as Extract<T, { kind: "array" }>).of) };
    case "object": {
      const bf = (b as Extract<T, { kind: "object" }>).fields;
      const fields = new Map<string, Field>();
      for (const [k, f] of a.fields) {
        const g = bf.get(k);
        fields.set(k, g ? { type: merge(f.type, g.type), optional: f.optional || g.optional } : { type: f.type, optional: true });
      }
      for (const [k, g] of bf) if (!a.fields.has(k)) fields.set(k, { type: g.type, optional: true });
      return { kind: "object", fields };
    }
    default:
      return a;
  }
}

/** Split a union into its null part and the rest. */
export function splitNull(t: T): { nullable: boolean; base: T } {
  const ms = members(t);
  const rest = ms.filter((m) => m.kind !== "null");
  if (rest.length === ms.length) return { nullable: false, base: t };
  if (!rest.length) return { nullable: true, base: { kind: "unknown" } };
  return { nullable: true, base: rest.length === 1 ? (rest[0] as T) : { kind: "union", types: rest } };
}

// ───────────────────────────── naming ─────────────────────────────

export function pascal(s: string): string {
  const words = s
    .replace(/([a-z0-9])([A-Z])/g, "$1 $2")
    .split(/[^A-Za-z0-9]+/)
    .filter(Boolean);
  let out = words.map((w) => w[0]?.toUpperCase() + w.slice(1)).join("");
  if (!out) out = "Field";
  if (/^\d/.test(out)) out = `T${out}`;
  return out;
}

const IRREGULAR: Record<string, string> = {
  people: "person",
  children: "child",
  men: "man",
  women: "woman",
  data: "datum",
  indices: "index",
  criteria: "criterion",
};
export function singular(word: string): string {
  const lower = word.toLowerCase();
  if (IRREGULAR[lower]) return word.slice(0, 1) + IRREGULAR[lower].slice(1);
  if (lower === "data" || lower === "status" || lower.endsWith("ss") || lower.endsWith("us") || lower.endsWith("is")) return word;
  if (/ies$/.test(lower)) return `${word.slice(0, -3)}y`;
  if (/(ss|tus|ias|ch|sh|x|zz)es$/.test(lower)) return word.slice(0, -2); // addresses, statuses, aliases, matches, boxes
  if (/s$/.test(lower)) return word.slice(0, -1);
  return `${word}Item`;
}

/** A named object type to emit, in dependency order (children before parents). */
export interface Named {
  name: string;
  type: Extract<T, { kind: "object" }>;
}

/**
 * Assign names to every object type reachable from the root, deduplicating structurally identical
 * objects, and return them children-first. `rootName` names the top-level object (or array element).
 */
export function nameObjects(root: T, rootName: string): Named[] {
  const out: Named[] = [];
  const bySig = new Map<string, string>();
  const used = new Set<string>();
  const unique = (base: string) => {
    let n = base;
    for (let i = 2; used.has(n); i++) n = `${base}${i}`;
    used.add(n);
    return n;
  };
  const walk = (t: T, hint: string): void => {
    for (const m of members(t)) {
      if (m.kind === "array") walk(m.of, singular(hint));
      else if (m.kind === "object") {
        for (const [k, f] of m.fields) walk(f.type, pascal(k));
        const sig = signature(m);
        const existing = bySig.get(sig);
        if (existing) m.name = existing;
        else {
          m.name = unique(hint);
          bySig.set(sig, m.name);
          out.push({ name: m.name, type: m });
        }
      }
    }
  };
  walk(root, rootName);
  return out;
}

function signature(t: T): string {
  switch (t.kind) {
    case "object":
      return `{${[...t.fields].map(([k, f]) => `${JSON.stringify(k)}${f.optional ? "?" : ""}:${signature(f.type)}`).join(",")}}`;
    case "array":
      return `[${signature(t.of)}]`;
    case "union":
      return t.types.map(signature).sort().join("|");
    case "string":
      return `string(${[...t.formats].sort().join(",")})`;
    default:
      return t.kind;
  }
}

/** Parse the samples: a JSON document, or several, one per line (NDJSON). */
export async function parseSamples(text: string): Promise<{ value: unknown; samples: number }> {
  const s = text.trim();
  if (!s) throw new ToolError("empty_input", "Input is empty.", { hint: "Paste a JSON example, such as an API response." });
  try {
    return { value: JSON.parse(s), samples: 1 };
  } catch {
    const lines = s.split(/\r?\n/).filter((l) => l.trim());
    if (lines.length > 1 && lines.every((l) => /^\s*[[{]/.test(l))) {
      try {
        const values = lines.map((l) => JSON.parse(l));
        return { value: values, samples: values.length };
      } catch {
        /* report the error for the document as a whole */
      }
    }
    const { parse, printParseErrorCode } = await import("jsonc-parser");
    const errors: import("jsonc-parser").ParseError[] = [];
    parse(s, errors, { allowTrailingComma: false, disallowComments: true });
    const first = errors[0];
    const before = first ? s.slice(0, first.offset) : "";
    throw new ToolError(
      "parse_error",
      first
        ? `Invalid JSON: ${printParseErrorCode(first.error)
            .replace(/([a-z])([A-Z])/g, "$1 $2")
            .toLowerCase()}.`
        : "The input isn't valid JSON.",
      {
        hint: "Paste a JSON value. Use the JSON formatter for a detailed explanation.",
        ...(first ? { line: before.split("\n").length, column: first.offset - before.lastIndexOf("\n") } : {}),
      },
    );
  }
}

/** For a top-level array of objects, infer the element type from all items. */
export function rootType(value: unknown, samples: number): { type: T; isArray: boolean } {
  if (Array.isArray(value)) {
    const el = value.length ? value.map(infer).reduce(merge) : ({ kind: "unknown" } as T);
    return { type: el, isArray: samples === 1 };
  }
  return { type: infer(value), isArray: false };
}

/** Is `k` usable as a bare identifier (JS / TS property)? */
export const isIdent = (k: string) => /^[A-Za-z_$][A-Za-z0-9_$]*$/.test(k);

/** Things a reader should double-check in the generated types, with JSON paths. */
export function inferenceNotes(root: T, merged: boolean): string[] {
  const empty: string[] = [];
  const nulls: string[] = [];
  const mixed: string[] = [];
  const walk = (t: T, path: string) => {
    if (t.kind === "array") {
      if (t.of.kind === "unknown") empty.push(path);
      walk(t.of, `${path}[]`);
    } else if (t.kind === "object") {
      for (const [k, f] of t.fields) {
        const p = isIdent(k) ? `${path}.${k}` : `${path}[${JSON.stringify(k)}]`;
        if (f.type.kind === "null") nulls.push(p);
        if (f.type.kind === "union" && f.type.types.filter((m) => m.kind !== "null").length > 1) mixed.push(p);
        walk(f.type, p);
      }
    } else if (t.kind === "union") for (const m of t.types) walk(m, path);
  };
  walk(root, "$");
  const list = (xs: string[]) => xs.slice(0, 5).join(", ") + (xs.length > 5 ? ` and ${xs.length - 5} more` : "");
  const out: string[] = [];
  if (empty.length) out.push(`Empty arrays have no element type to infer, so they're typed as unknown: ${list(empty)}.`);
  if (nulls.length) out.push(`Always null in the sample, so the real type is unknown: ${list(nulls)}.`);
  if (mixed.length) out.push(`Mixed types across samples: ${list(mixed)}.`);
  if (!merged)
    out.push("Inferred from one object. Paste several examples (a JSON array, or one per line) to detect optional fields.");
  return out;
}

/** Named objects in reading order: root first, then each type where it's first referenced. */
export function readingOrder(root: T, named: Named[]): Named[] {
  const byName = new Map(named.map((n) => [n.name, n]));
  const seen = new Set<string>();
  const out: Named[] = [];
  const walk = (t: T) => {
    for (const m of members(t)) {
      if (m.kind === "array") walk(m.of);
      else if (m.kind === "object" && m.name && !seen.has(m.name)) {
        seen.add(m.name);
        const n = byName.get(m.name);
        if (n) out.push(n);
        for (const f of m.fields.values()) walk(f.type);
      }
    }
  };
  walk(root);
  return out;
}
