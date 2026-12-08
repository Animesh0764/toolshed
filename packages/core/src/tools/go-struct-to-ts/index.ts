import { z } from "zod";
import { defineTool } from "../../define";
import { ToolError } from "../../errors";
import { type GoDecl, type GoField, type GoType, parseGo } from "./parse";

const NUM = new Set([
  "int",
  "int8",
  "int16",
  "int32",
  "int64",
  "uint",
  "uint8",
  "uint16",
  "uint32",
  "uint64",
  "uintptr",
  "float32",
  "float64",
  "rune",
  "byte",
]);
const BIG = new Set(["int64", "uint64", "uint", "int", "uintptr"]);
const KNOWN: Record<string, string> = {
  string: "string",
  bool: "boolean",
  "time.Time": "string",
  "time.Duration": "number",
  "json.RawMessage": "unknown",
  "json.Number": "number",
  "uuid.UUID": "string",
  "decimal.Decimal": "string",
  // database/sql Null* types have no MarshalJSON: they encode as {"String": "...", "Valid": true}.
  "sql.NullString": "{ String: string; Valid: boolean }",
  "sql.NullInt64": "{ Int64: number; Valid: boolean }",
  "sql.NullInt32": "{ Int32: number; Valid: boolean }",
  "sql.NullInt16": "{ Int16: number; Valid: boolean }",
  "sql.NullFloat64": "{ Float64: number; Valid: boolean }",
  "sql.NullBool": "{ Bool: boolean; Valid: boolean }",
  "sql.NullTime": "{ Time: string; Valid: boolean }",
  "big.Int": "number",
  error: "unknown",
};

interface Opts {
  style: "interface" | "type";
  pointers: "optional" | "null" | "both";
  int64: "number" | "string";
  exportKeyword: boolean;
}

interface Tag {
  name?: string;
  skip: boolean;
  omitempty: boolean;
  asString: boolean;
}
function jsonTag(tag: string): Tag {
  const m = /(?:^|\s)json:"([^"]*)"/.exec(tag);
  if (!m) return { skip: false, omitempty: false, asString: false };
  const [name, ...opts] = (m[1] as string).split(",");
  if (name === "-" && !opts.length) return { skip: true, omitempty: false, asString: false };
  return {
    ...(name ? { name } : {}),
    skip: false,
    omitempty: opts.includes("omitempty") || opts.includes("omitzero"),
    asString: opts.includes("string"),
  };
}

const isExported = (n: string) => /^\p{Lu}/u.test(n);
const tsKey = (k: string) => (/^[A-Za-z_$][\w$]*$/.test(k) ? k : JSON.stringify(k));

export function convert(decls: GoDecl[], o: Opts, warnings: Set<string>): string {
  const byName = new Map(decls.map((d) => [d.name, d]));
  let typeParams = new Set<string>();
  const ts = (t: GoType, indent: string): string => {
    switch (t.k) {
      case "name": {
        if (typeParams.has(t.name)) return t.name;
        if (t.name.startsWith("sql.Null"))
          warnings.add(
            `${t.name} encodes as an object with a Valid flag, not as null; wrap it in a type with MarshalJSON, or use a pointer, if the API should send null.`,
          );
        if (KNOWN[t.name]) return KNOWN[t.name] as string;
        if (NUM.has(t.name)) {
          if (o.int64 === "string" && BIG.has(t.name)) return "number | string";
          return "number";
        }
        if (t.name.includes("[")) {
          const [base, args] = [t.name.slice(0, t.name.indexOf("[")), t.name.slice(t.name.indexOf("[") + 1, -1)];
          return `${base}<${args
            .split(",")
            .map((a) => ts({ k: "name", name: a.trim() }, indent))
            .join(", ")}>`;
        }
        if (t.name.includes(".")) {
          warnings.add(
            `${t.name} comes from another package; it's typed as unknown. Paste its definition too, or add it to the output by hand.`,
          );
          return "unknown";
        }
        if (!byName.has(t.name)) warnings.add(`${t.name} isn't defined in the input; it's referenced by name.`);
        return t.name;
      }
      case "ptr":
        return ts(t.elem, indent);
      case "slice":
        if (t.elem.k === "name" && (t.elem.name === "byte" || t.elem.name === "uint8")) return "string";
        return `${wrap(ts(t.elem, indent))}[] | null`;
      case "array":
        if (t.elem.k === "name" && t.elem.name === "byte") return "number[]";
        return `${wrap(ts(t.elem, indent))}[]`;
      case "map": {
        const key =
          t.key.k === "name" && NUM.has(t.key.name)
            ? "string"
            : t.key.k === "name" && t.key.name === "string"
              ? "string"
              : ts(t.key, indent);
        return `Record<${key === "string" || key === "number" ? "string" : key}, ${ts(t.value, indent)}> | null`;
      }
      case "struct":
        return body(t.fields, `${indent}  `, indent);
      case "iface":
        return "unknown";
      case "other":
        warnings.add(`${t.text} can't be encoded as JSON (encoding/json returns an error); it's typed as never.`);
        return "never";
    }
  };
  const wrap = (s: string) => (/[|&]/.test(s) ? `(${s})` : s);

  type Flat = { key: string; f: GoField; type: GoType; depth: number; tagged: boolean };
  /** Fields of embedded structs are promoted into the parent (encoding/json behavior) unless the embedded field has a json name. */
  const collect = (fields: GoField[], depth: number, seen: Set<string>): Flat[] => {
    const out: Flat[] = [];
    for (const f of fields) {
      const tag = jsonTag(f.tag);
      if (tag.skip) continue;
      if (!f.names.length) {
        const base = f.type.k === "ptr" ? f.type.elem : f.type;
        const name = base.k === "name" ? (base.name.split(".").pop() as string) : "";
        if (tag.name) {
          out.push({ key: tag.name, f, type: f.type, depth, tagged: true });
          continue;
        }
        const def = base.k === "name" ? byName.get(base.name) : undefined;
        if (def && def.type.k === "struct" && !seen.has(def.name)) {
          for (const x of collect(def.type.fields, depth + 1, new Set([...seen, def.name])))
            out.push(f.type.k === "ptr" && x.type.k !== "ptr" ? { ...x, type: { k: "ptr", elem: x.type } } : x);
          continue;
        }
        if (!isExported(name)) continue;
        if (base.k === "name" && base.name.includes("."))
          warnings.add(
            `Embedded ${base.name} is from another package; its fields aren't known, so it's included as a field named ${name}.`,
          );
        out.push({ key: name, f, type: f.type, depth, tagged: false });
        continue;
      }
      for (const n of f.names)
        if (isExported(n)) out.push({ key: tag.name ?? n, f, type: f.type, depth, tagged: Boolean(tag.name) });
    }
    return out;
  };
  /** Go's dominant-field rule: the shallowest field wins; at equal depth a single tagged field wins, otherwise all are dropped. */
  const flatten = (fields: GoField[]): Flat[] => {
    const all = collect(fields, 0, new Set());
    const keep = new Set<Flat>();
    for (const key of new Set(all.map((x) => x.key))) {
      const same = all.filter((x) => x.key === key);
      const min = Math.min(...same.map((x) => x.depth));
      const top = same.filter((x) => x.depth === min);
      const tagged = top.filter((x) => x.tagged);
      if (top.length === 1) keep.add(top[0] as Flat);
      else if (tagged.length === 1) keep.add(tagged[0] as Flat);
      else warnings.add(`Several embedded fields map to "${key}" at the same depth; encoding/json drops all of them.`);
    }
    return all.filter((x) => keep.has(x));
  };

  const body = (fields: GoField[], indent: string, close: string): string => {
    const lines = flatten(fields).map(({ key, f, type }) => {
      const tag = jsonTag(f.tag);
      const isPtr = type.k === "ptr";
      let t = tag.asString && type.k === "name" && (NUM.has(type.name) || type.name === "bool") ? "string" : ts(type, indent);
      if (tag.asString && isPtr && type.elem.k === "name" && (NUM.has(type.elem.name) || type.elem.name === "bool")) t = "string";
      let optional = tag.omitempty;
      if (isPtr) {
        if (o.pointers !== "optional" && !t.includes("null")) t = `${t} | null`;
        if (o.pointers !== "null") optional = true;
      }
      const doc = f.comment ? `${indent}/** ${f.comment.replace(/\*\//g, "* /").replace(/\n/g, " ")} */\n` : "";
      return `${doc}${indent}${tsKey(key)}${optional ? "?" : ""}: ${t};`;
    });
    return lines.length ? `{\n${lines.join("\n")}\n${close}}` : "{}";
  };

  const ex = o.exportKeyword ? "export " : "";
  return decls
    .map((d) => {
      const doc = d.comment ? `/** ${d.comment.replace(/\*\//g, "* /").replace(/\n/g, " ")} */\n` : "";
      typeParams = new Set(d.params);
      const params = d.params.length ? `<${d.params.join(", ")}>` : "";
      if (d.type.k === "struct" && o.style === "interface")
        return `${doc}${ex}interface ${d.name}${params} ${body(d.type.fields, "  ", "")}`;
      return `${doc}${ex}type ${d.name}${params} = ${ts(d.type, "")};`;
    })
    .join("\n\n");
}

export default defineTool({
  id: "go-struct-to-ts",
  name: "Go Struct to TypeScript",
  short: "Convert Go structs to TypeScript using encoding/json rules: tags, omitempty, embedding.",
  category: "json-data",
  keywords: [
    "go struct to typescript",
    "golang struct to ts",
    "convert go to typescript interface",
    "go json tags to typescript",
    "golang to typescript",
    "go struct converter",
  ],
  aliases: ["go2ts", "golang-to-ts"],
  runtime: "pure",
  input: z.object({
    go: z.string().describe("Go type declarations").meta({ widget: "code", lang: "go" }),
    style: z.enum(["interface", "type"]).default("interface").describe("Declare structs as"),
    pointers: z.enum(["optional", "null", "both"]).default("optional").describe("Pointer fields become"),
    int64: z.enum(["number", "string"]).default("number").describe("64-bit integers as"),
    exportKeyword: z.boolean().default(true).describe("Add export"),
  }),
  output: z.object({
    summary: z.string(),
    output: z.string(),
    warnings: z.array(z.string()),
  }),
  primary: "go",
  async run({ go, style, pointers, int64, exportKeyword }) {
    if (!go.trim())
      throw new ToolError("empty_input", "Paste Go type declarations.", {
        hint: 'For example: type User struct { ID int `json:"id"` }',
      });
    const decls = parseGo(go);
    if (!decls.length)
      throw new ToolError("no_types", "No type declarations found.", {
        hint: "The input needs at least one `type Name struct { … }` or `type Name string`.",
      });
    const warnings = new Set<string>();
    const output = convert(decls, { style, pointers, int64, exportKeyword }, warnings);
    if (int64 === "number" && /\b(u?int64|uint)\b/.test(go))
      warnings.add(
        "int64/uint64 values above 2^53 lose precision as JavaScript numbers; set 64-bit integers to string if your API sends large IDs as strings.",
      );
    const structs = decls.filter((d) => d.type.k === "struct").length;
    return {
      summary: `${decls.length} type${decls.length === 1 ? "" : "s"} converted (${structs} struct${structs === 1 ? "" : "s"})${warnings.size ? ` · ${warnings.size} note${warnings.size === 1 ? "" : "s"}` : ""}`,
      output: `${output}\n`,
      warnings: [...warnings],
    };
  },
  examples: [
    {
      name: "API model with tags and embedding",
      input: {
        go: `// Base fields shared by all models.
type Base struct {
	ID        string    \`json:"id"\`
	CreatedAt time.Time \`json:"created_at"\`
}

// User is an account.
type User struct {
	Base
	Email    string            \`json:"email"\`
	Name     *string           \`json:"name,omitempty"\` // display name
	Roles    []Role            \`json:"roles"\`
	Settings map[string]string \`json:"settings,omitempty"\`
	Password string            \`json:"-"\`
	internal int
}

type Role string`,
      },
      expect: {
        summary: "3 types converted (2 structs)",
        output: `/** Base fields shared by all models. */
export interface Base {
  id: string;
  created_at: string;
}

/** User is an account. */
export interface User {
  id: string;
  created_at: string;
  email: string;
  /** display name */
  name?: string;
  roles: Role[] | null;
  settings?: Record<string, string> | null;
}

export type Role = string;
`,
        warnings: [],
      },
    },
    {
      name: "Numbers as strings, nested struct",
      input: {
        go: 'type Order struct {\n\tID     int64   `json:"id,string"`\n\tAmount float64 `json:"amount"`\n\tItems  []struct {\n\t\tSKU string `json:"sku"`\n\t\tQty int    `json:"qty"`\n\t} `json:"items"`\n}',
        style: "type",
      },
      expect: (o: unknown) =>
        (o as { output: string }).output ===
        "export type Order = {\n  id: string;\n  amount: number;\n  items: {\n    sku: string;\n    qty: number;\n  }[] | null;\n};\n",
    },
  ],
  related: ["json-to-go-struct", "json-to-typescript", "openapi-to-ts", "json-to-zod"],
  seo: {
    title: "Go Struct to TypeScript - follows encoding/json rules",
    description:
      "Convert Go structs to TypeScript interfaces that match the JSON your Go API sends: json tags, omitempty, ignored fields, embedded structs, pointers and slices.",
    intro:
      "Paste Go type declarations and get TypeScript types that describe the JSON encoding/json actually produces, so your frontend types match your Go API.",
    body: `## Why "the JSON it produces" matters

A naive converter maps field names and types one to one. But what crosses the wire is decided by Go's \`encoding/json\`, and it has rules that change the shape:

- **json tags** rename fields: a \`CreatedAt\` field tagged \`json:"created_at"\` becomes \`created_at\`. Without a tag, the Go field name is used as is.
- \`json:"-"\` and **unexported fields** (lowercase names) are never sent, so they're left out.
- **omitempty** (and Go 1.24's **omitzero**) means the key can be missing, so the property is optional.
- **\`,string\`** sends numbers and booleans as JSON strings, so an \`int64\` tagged \`json:"id,string"\` becomes \`string\`.
- **Embedded structs** have their fields promoted into the parent object, unless the embedded field has its own json name.
- **nil slices and maps** encode as \`null\`, not \`[]\` or \`{}\`, so they're typed \`T[] | null\`. This is the most common source of "cannot read properties of null" bugs on the frontend.
- **\`[]byte\`** is encoded as a base64 string, and \`time.Time\` as an RFC 3339 string.

## Type mapping

All integer and float types become \`number\`, \`bool\` becomes \`boolean\`, \`interface{}\` and \`any\` become \`unknown\`, maps become \`Record<string, V>\` (integer keys are encoded as strings), and nested anonymous structs become inline object types. Common library types are handled: \`time.Time\`, \`json.RawMessage\`, \`uuid.UUID\` and \`decimal.Decimal\`. The \`sql.Null*\` family is a trap: those types have no JSON methods, so \`sql.NullString\` is sent as \`{"String": "...", "Valid": true}\`, not as a string or null; the output says so. Generic structs (Go 1.18+) become generic TypeScript types.

Pointer fields can be optional, \`| null\`, or both, depending on how your API encodes nil. Comments on types and fields become JSDoc, so editor tooltips show them.

## Large integers

JavaScript numbers are exact only up to 2^53. If your API sends int64 IDs larger than that, encode them with \`,string\` in Go, or set the 64-bit option here to \`number | string\`.`,
    faq: [
      {
        q: "Why is a Go slice typed as T[] | null?",
        a: "encoding/json encodes a nil slice as null, not []. Unless your Go code always initializes the slice, the frontend can receive null.",
      },
      {
        q: "How are embedded structs converted?",
        a: "Like encoding/json does: the embedded struct's fields are promoted into the parent object. If the embedded field has a json tag name, it becomes a nested property instead.",
      },
      {
        q: "Are types from other packages supported?",
        a: "Common ones like time.Time, uuid.UUID and the sql.Null types are. Others become unknown with a note; paste their definitions too to convert them.",
      },
    ],
  },
  since: "2026-12-05",
});
