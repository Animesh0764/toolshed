import { type Named, nameObjects, readingOrder, splitNull, type T } from "../../lib/infer";

export interface GoOptions {
  rootName: string;
  omitempty: boolean;
  pointers: boolean;
  intType: "int64" | "int" | "float64";
  timeType: boolean;
}

// https://go.dev/wiki/CodeReviewComments#initialisms (the golint list)
const INITIALISMS = new Set(
  "ACL API ASCII CPU CSS DNS EOF GUID HTML HTTP HTTPS ID IP JSON LHS QPS RAM RHS RPC SLA SMTP SQL SSH TCP TLS TTL UDP UI UID UUID URI URL UTF8 VM XML XMPP XSRF XSS".split(
    " ",
  ),
);

export function goName(key: string): string {
  const words = key
    .replace(/([a-z0-9])([A-Z])/g, "$1 $2")
    .replace(/([A-Z]+)([A-Z][a-z])/g, "$1 $2") // XMLHttp → XML Http
    .split(/[^A-Za-z0-9]+/)
    .filter(Boolean);
  let s = words
    .map((w) => (INITIALISMS.has(w.toUpperCase()) ? w.toUpperCase() : w[0]?.toUpperCase() + w.slice(1).toLowerCase()))
    .join("");
  if (!s) s = "Field";
  if (/^\d/.test(s)) s = `F${s}`;
  return s;
}

function goType(t: T, o: GoOptions, ctx: { time: boolean }): string {
  const { nullable, base } = splitNull(t);
  const ptr = nullable && o.pointers ? "*" : "";
  switch (base.kind) {
    case "string":
      if (o.timeType && base.formats.has("datetime")) {
        ctx.time = true;
        return `${ptr}time.Time`;
      }
      return `${ptr}string`;
    case "integer":
      return `${ptr}${o.intType}`;
    case "number":
      return `${ptr}float64`;
    case "boolean":
      return `${ptr}bool`;
    case "array":
      return `[]${goType(base.of, o, ctx)}`;
    case "object":
      return `${ptr}${base.name}`;
    default:
      return "any"; // null-only, unknown, mixed
  }
}

/** gofmt-style column alignment for a struct body. */
function align(rows: [string, string, string][]): string[] {
  const w0 = Math.max(...rows.map((r) => r[0].length));
  const w1 = Math.max(...rows.map((r) => r[1].length));
  return rows.map(([n, t, tag]) => `\t${n.padEnd(w0)} ${t.padEnd(w1)} ${tag}`);
}

export function emitGo(root: T, isArray: boolean, o: GoOptions): { code: string; count: number } {
  const ctx = { time: false };
  const named: Named[] = readingOrder(root, nameObjects(root, root.kind === "object" ? o.rootName : `${o.rootName}Item`));
  const goNames = new Map<string, string>();
  for (const n of named) goNames.set(n.name, goName(n.name));
  for (const n of named) n.type.name = goNames.get(n.name);
  const blocks = named.map(({ type }) => {
    const used = new Set<string>();
    const rows: [string, string, string][] = [...type.fields].map(([k, f]) => {
      let name = goName(k);
      for (let i = 2; used.has(name); i++) name = `${goName(k)}${i}`;
      used.add(name);
      const tag = `\`json:"${k.replace(/[`"]/g, "")}${f.optional && o.omitempty ? ",omitempty" : ""}"\``;
      return [name, goType(f.type, o, ctx), tag];
    });
    return rows.length ? `type ${type.name} struct {\n${align(rows).join("\n")}\n}` : `type ${type.name} struct{}`;
  });
  if (!named.length || root.kind !== "object")
    blocks.unshift(`type ${goName(o.rootName)} ${isArray ? "[]" : ""}${goType(root, o, ctx)}`);
  else if (isArray) blocks.unshift(`type ${goName(o.rootName)}List []${goName(o.rootName)}`);
  const header = ctx.time ? 'import "time"\n\n' : "";
  return { code: header + blocks.join("\n\n"), count: blocks.length };
}
