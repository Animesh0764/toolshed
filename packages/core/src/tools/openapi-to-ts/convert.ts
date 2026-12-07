/** OpenAPI 3.0 / 3.1 → TypeScript declarations. */
import { ToolError } from "../../errors";

type Schema = Record<string, unknown>;
type Doc = {
  openapi?: string;
  swagger?: string;
  info?: { title?: string; version?: string };
  paths?: Record<string, Record<string, unknown>>;
  components?: Record<string, Record<string, unknown>>;
};

const isIdent = (k: string) => /^[A-Za-z_$][A-Za-z0-9_$]*$/.test(k);
const prop = (k: string) => (isIdent(k) ? k : JSON.stringify(k));
export const typeName = (s: string) => {
  const n = s
    .replace(/[^A-Za-z0-9_]+(.)?/g, (_m, c: string | undefined) => (c ? c.toUpperCase() : ""))
    .replace(/^./, (c) => c.toUpperCase());
  return /^\d/.test(n) ? `T${n}` : n || "Unnamed";
};

export interface Ctx {
  doc: Doc;
  warnings: string[];
  /** refs currently being inlined (cycle guard for non-schema refs) */
  stack: string[];
}

function resolve(ctx: Ctx, ref: string): unknown {
  if (!ref.startsWith("#/")) {
    ctx.warnings.push(`External $ref "${ref}" isn't resolved; typed as unknown.`);
    return undefined;
  }
  let cur: unknown = ctx.doc;
  for (const p of ref
    .slice(2)
    .split("/")
    .map((x) => x.replace(/~1/g, "/").replace(/~0/g, "~")))
    cur = (cur as Record<string, unknown> | undefined)?.[p];
  if (cur === undefined) ctx.warnings.push(`$ref "${ref}" points to nothing; typed as unknown.`);
  return cur;
}

function doc(s: Schema, indent: string): string {
  const parts = [
    s.description,
    s.deprecated ? "@deprecated" : undefined,
    s.format && !["int32", "int64", "float", "double"].includes(String(s.format)) ? `@format ${s.format}` : undefined,
  ].filter(Boolean) as string[];
  if (!parts.length) return "";
  const text = parts.join("\n").replace(/\*\//g, "*\\/");
  return text.includes("\n")
    ? `${indent}/**\n${text
        .split("\n")
        .map((l) => `${indent} * ${l}`)
        .join("\n")}\n${indent} */\n`
    : `${indent}/** ${text} */\n`;
}

export function tsOf(input: unknown, ctx: Ctx, indent = ""): string {
  if (input === true || input === undefined) return "unknown";
  if (input === false) return "never";
  const s = input as Schema;
  if (typeof s.$ref === "string") {
    const m = /^#\/components\/schemas\/(.+)$/.exec(s.$ref);
    if (m) return typeName((m[1] as string).replace(/~1/g, "/").replace(/~0/g, "~"));
    if (ctx.stack.includes(s.$ref)) return "unknown";
    const target = resolve(ctx, s.$ref);
    if (target === undefined) return "unknown";
    ctx.stack.push(s.$ref);
    const t = tsOf(target, ctx, indent);
    ctx.stack.pop();
    return t;
  }
  let t = base(s, ctx, indent);
  const types = Array.isArray(s.type) ? (s.type as string[]) : [];
  if ((s.nullable === true || types.includes("null")) && !/\bnull$/.test(t))
    t = `${t.includes(" ") && !t.startsWith("{") ? `(${t})` : t} | null`;
  return t;
}

function base(s: Schema, ctx: Ctx, indent: string): string {
  if ("const" in s) return JSON.stringify(s.const);
  if (Array.isArray(s.enum)) return (s.enum as unknown[]).map((v) => JSON.stringify(v)).join(" | ") || "never";
  for (const k of ["oneOf", "anyOf"] as const)
    if (Array.isArray(s[k])) return [...new Set((s[k] as unknown[]).map((x) => wrap(tsOf(x, ctx, indent))))].join(" | ");
  if (Array.isArray(s.allOf)) {
    const parts = (s.allOf as unknown[]).map((x) => wrap(tsOf(x, ctx, indent)));
    const own = s.properties ? [objectType(s, ctx, indent)] : [];
    return [...parts, ...own].join(" & ");
  }
  const types = (Array.isArray(s.type) ? (s.type as string[]) : s.type ? [s.type as string] : []).filter((x) => x !== "null");
  if (types.length > 1) return types.map((ty) => base({ ...s, type: ty }, ctx, indent)).join(" | ");
  const ty = types[0] ?? (s.properties || s.additionalProperties ? "object" : s.items ? "array" : undefined);
  switch (ty) {
    case "string":
      return s.format === "binary" ? "Blob" : "string";
    case "integer":
    case "number":
      return "number";
    case "boolean":
      return "boolean";
    case "null":
      return "null";
    case "array": {
      if (Array.isArray(s.prefixItems)) return `[${(s.prefixItems as unknown[]).map((x) => tsOf(x, ctx, indent)).join(", ")}]`;
      const inner = tsOf(s.items ?? true, ctx, indent);
      return /[|&\s]/.test(inner) && !inner.startsWith("{") ? `(${inner})[]` : `${inner}[]`;
    }
    case "object":
      return objectType(s, ctx, indent);
    default:
      return "unknown";
  }
}

const wrap = (t: string) => (/ [|&] /.test(t) && !t.startsWith("{") ? `(${t})` : t);

function objectType(s: Schema, ctx: Ctx, indent: string): string {
  const props = (s.properties ?? {}) as Record<string, Schema>;
  const req = new Set((s.required ?? []) as string[]);
  const inner = `${indent}  `;
  const lines = Object.entries(props).map(
    ([k, v]) =>
      `${doc(v ?? {}, inner)}${inner}${(v as Schema)?.readOnly ? "readonly " : ""}${prop(k)}${req.has(k) ? "" : "?"}: ${tsOf(v, ctx, inner)};`,
  );
  const ap = s.additionalProperties;
  if (ap && ap !== false) lines.push(`${inner}[key: string]: ${ap === true ? "unknown" : tsOf(ap, ctx, inner)};`);
  if (!lines.length) return ap === false ? "Record<string, never>" : "Record<string, unknown>";
  return `{\n${lines.join("\n")}\n${indent}}`;
}

const METHODS = ["get", "put", "post", "delete", "options", "head", "patch", "trace"];

export function convertSpec(
  d: Doc,
  opts: { operations: boolean },
): { code: string; schemas: number; operations: number; warnings: string[] } {
  if (d.swagger)
    throw new ToolError("swagger2", "This is a Swagger 2.0 document.", {
      hint: "Convert it to OpenAPI 3 first (for example with swagger2openapi or the Swagger Editor), then paste it here.",
    });
  if (!d.openapi || !/^3\.[01]/.test(String(d.openapi)))
    throw new ToolError("not_openapi", "This isn't an OpenAPI 3.0 or 3.1 document.", {
      hint: 'The document must have openapi: "3.0.x" or "3.1.x" at the top.',
    });
  const ctx: Ctx = { doc: d, warnings: [], stack: [] };
  const blocks: string[] = [];
  const schemas = (d.components?.schemas ?? {}) as Record<string, Schema>;
  for (const [name, s] of Object.entries(schemas)) {
    const t = tsOf(s, ctx);
    const comment = doc(s ?? {}, "");
    blocks.push(
      t.startsWith("{") ? `${comment}export interface ${typeName(name)} ${t}` : `${comment}export type ${typeName(name)} = ${t};`,
    );
  }
  let operations = 0;
  if (opts.operations) {
    const seen = new Set<string>();
    for (const [path, item] of Object.entries(d.paths ?? {})) {
      const shared = (item.parameters ?? []) as Schema[];
      for (const method of METHODS) {
        const op = item[method] as Schema | undefined;
        if (!op) continue;
        operations++;
        let name = typeName((op.operationId as string | undefined) ?? `${method} ${path.replace(/\{([^}]+)\}/g, "by $1")}`);
        for (let i = 2; seen.has(name); i++) name = `${name}${i}`;
        seen.add(name);
        const lines: string[] = [`// ${method.toUpperCase()} ${path}${op.summary ? ` — ${op.summary}` : ""}`];
        const params = [...shared, ...((op.parameters ?? []) as Schema[])]
          .map((p) => (p.$ref ? (resolve(ctx, p.$ref as string) as Schema) : p))
          .filter(Boolean);
        for (const where of ["path", "query", "header"]) {
          const ps = params.filter((p) => p.in === where);
          if (!ps.length) continue;
          const body = ps
            .map(
              (p) =>
                `${doc(p, "  ")}  ${prop(String(p.name))}${p.required || where === "path" ? "" : "?"}: ${tsOf(p.schema ?? true, ctx, "  ")};`,
            )
            .join("\n");
          lines.push(`export interface ${name}${where[0]?.toUpperCase()}${where.slice(1)}Params {\n${body}\n}`);
        }
        let rb = op.requestBody as Schema | undefined;
        if (rb?.$ref) rb = resolve(ctx, rb.$ref as string) as Schema;
        const content = (rb?.content ?? {}) as Record<string, Schema>;
        const media =
          content["application/json"] ?? Object.entries(content).find(([k]) => /json/.test(k))?.[1] ?? Object.values(content)[0];
        if (media) lines.push(`export type ${name}Body = ${tsOf(media.schema ?? true, ctx)};`);
        const responses = (op.responses ?? {}) as Record<string, Schema>;
        const ok = Object.entries(responses).filter(([code]) => /^2/.test(code));
        const types = ok.map(([, r]) => {
          const res = r.$ref ? (resolve(ctx, r.$ref as string) as Schema) : r;
          const c = (res?.content ?? {}) as Record<string, Schema>;
          const m = c["application/json"] ?? Object.entries(c).find(([k]) => /json/.test(k))?.[1] ?? Object.values(c)[0];
          return m ? tsOf(m.schema ?? true, ctx) : "void";
        });
        if (types.length) lines.push(`export type ${name}Response = ${[...new Set(types)].join(" | ")};`);
        blocks.push(lines.join("\n"));
      }
    }
  }
  const header = `// Generated from ${d.info?.title ?? "OpenAPI document"}${d.info?.version ? ` ${d.info.version}` : ""} (OpenAPI ${d.openapi})`;
  return {
    code: [header, ...blocks].join("\n\n"),
    schemas: Object.keys(schemas).length,
    operations,
    warnings: [...new Set(ctx.warnings)],
  };
}
