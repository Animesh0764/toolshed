import { z } from "zod";
import { defineTool } from "../../define";
import { ToolError } from "../../errors";
import { cjsInterop } from "../../lib/interop";
import { stringifySafe } from "../../lib/yaml-safe";

type YamlMod = typeof import("yaml");

const isObj = (v: unknown): v is Record<string, unknown> =>
  typeof v === "object" && v !== null && !Array.isArray(v) && !(v instanceof Date);

/** Paths whose value differs between two parses (YAML 1.1 vs 1.2 semantics). */
function differences(a: unknown, b: unknown, path: string, out: { path: string; v12: unknown; v11: unknown }[]) {
  if (Array.isArray(a) && Array.isArray(b)) {
    for (let i = 0; i < a.length; i++) differences(a[i], b[i], `${path}[${i}]`, out);
    return;
  }
  if (isObj(a) && isObj(b)) {
    for (const k of Object.keys(a))
      differences(a[k], b[k], /^[A-Za-z_][\w-]*$/.test(k) ? `${path}.${k}` : `${path}[${JSON.stringify(k)}]`, out);
    return;
  }
  const norm = (v: unknown) =>
    v instanceof Date ? `date:${v.toISOString()}` : typeof v === "bigint" ? `n:${v}` : JSON.stringify(v);
  if (norm(a) !== norm(b)) out.push({ path, v12: a, v11: b });
}

const fmt = (v: unknown) =>
  v instanceof Date
    ? `a timestamp (${v.toISOString()})`
    : typeof v === "string"
      ? `the string "${v}"`
      : typeof v === "bigint"
        ? String(v)
        : JSON.stringify(v);

/** JSON.stringify that writes BigInts as exact digits (JSON.rawJSON where available). */
function toJson(v: unknown, indent: number | string): { text: string; lossy: boolean } {
  let lossy = false;
  const raw = (JSON as unknown as { rawJSON?: (s: string) => unknown }).rawJSON;
  const text = JSON.stringify(
    v,
    (_k, x) => {
      if (typeof x !== "bigint") return x;
      if (raw) return raw(x.toString());
      lossy = true;
      return Number(x);
    },
    indent,
  );
  return { text, lossy };
}

function yamlError(e: { message: string; linePos?: [{ line: number; col: number }, ...unknown[]] }, what: string): ToolError {
  const pos = e.linePos?.[0];
  return new ToolError(
    "parse_error",
    `Invalid ${what}: ${e.message.split("\n")[0]?.replace(/ at line \d+, column \d+:?$/, "")}.`,
    {
      hint:
        what === "YAML"
          ? "Check indentation (spaces only, no tabs) and that every key has a colon followed by a space."
          : "Use the JSON formatter to see the exact problem.",
      ...(pos ? { line: pos.line, column: pos.col } : {}),
    },
  );
}

export default defineTool({
  id: "yaml-json",
  name: "YAML ↔ JSON Converter",
  short: "Convert YAML to JSON and back, with multi-document support and YAML 1.1 warnings.",
  category: "json-data",
  keywords: [
    "yaml to json",
    "json to yaml",
    "yaml converter",
    "convert yaml to json online",
    "yaml validator",
    "yaml norway problem",
    "kubernetes yaml to json",
  ],
  aliases: ["yaml", "yaml2json", "json2yaml", "yml"],
  runtime: "pure",
  input: z.object({
    text: z
      .string()
      .describe("YAML or JSON")
      .meta({ widget: "code", lang: "yaml", placeholder: "apiVersion: apps/v1\nkind: Deployment" }),
    direction: z
      .enum(["auto", "yaml-to-json", "json-to-yaml"])
      .default("auto")
      .describe("Direction (auto: JSON input becomes YAML)"),
    indent: z.enum(["2", "4"]).default("2").describe("Indentation"),
    yamlVersion: z.enum(["1.2", "1.1"]).default("1.2").describe("Read YAML as version (1.1 = PyYAML, Go yaml.v2)"),
    splitDocuments: z.boolean().default(false).describe("JSON array → one YAML document per element"),
  }),
  output: z.object({
    summary: z.string(),
    direction: z.enum(["yaml-to-json", "json-to-yaml"]),
    result: z.string(),
    documents: z.number(),
    warnings: z.array(z.string()),
  }),
  primary: "text",
  async run({ text, direction, indent, yamlVersion, splitDocuments }) {
    if (!text.trim())
      throw new ToolError("empty_input", "Input is empty.", {
        hint: "Paste YAML to convert to JSON, or JSON to convert to YAML.",
      });
    const YAML: YamlMod = cjsInterop(await import("yaml"));
    const n = Number(indent);
    let dir = direction;
    if (dir === "auto") {
      const t = text.trim();
      let isJson = false;
      if (/^[[{"]/.test(t)) {
        try {
          JSON.parse(t);
          isJson = true;
        } catch {
          /* YAML flow syntax, or broken JSON: treat as YAML */
        }
      }
      dir = isJson ? "json-to-yaml" : "yaml-to-json";
    }

    if (dir === "json-to-yaml") {
      let value: unknown;
      try {
        value = JSON.parse(text);
      } catch {
        const d = YAML.parseDocument(text, { version: "1.2" });
        throw d.errors[0]
          ? yamlError(d.errors[0] as never, "JSON")
          : new ToolError("parse_error", "Invalid JSON.", { hint: "Use the JSON formatter to see the exact problem." });
      }
      // Stringify with the 1.1 schema: strings like no, on, 0755 and 1:20 get quoted,
      // so every YAML parser (1.1 or 1.2) reads the output back as the same JSON.
      const docs = splitDocuments && Array.isArray(value) ? value : [value];
      const result = docs.map((d, i) => stringifySafe(YAML, d, { indent: n, trim: i === docs.length - 1 })).join("---\n");
      return {
        summary: `JSON → YAML${docs.length > 1 ? ` · ${docs.length} documents` : ""}`,
        direction: "json-to-yaml" as const,
        result,
        documents: docs.length,
        warnings: [],
      };
    }

    const docs12 = YAML.parseAllDocuments(text, { version: yamlVersion, intAsBigInt: true, merge: true });
    if (!Array.isArray(docs12)) throw new ToolError("parse_error", "Invalid YAML.");
    for (const d of docs12) if (d.errors[0]) throw yamlError(d.errors[0] as never, "YAML");
    const warnings: string[] = [];
    for (const d of docs12) for (const w of d.warnings) warnings.push(w.message.split("\n")[0] as string);
    const values = docs12.map((d) => d.toJS({ maxAliasCount: 1000 }));

    // Compare with the other YAML version's reading.
    const other = yamlVersion === "1.2" ? "1.1" : "1.2";
    const docsOther = YAML.parseAllDocuments(text, { version: other, intAsBigInt: true, merge: true });
    if (Array.isArray(docsOther)) {
      const diffs: { path: string; v12: unknown; v11: unknown }[] = [];
      docsOther.forEach((d, i) => {
        if (!d.errors.length) differences(values[i], d.toJS({ maxAliasCount: 1000 }), docs12.length > 1 ? `$[${i}]` : "$", diffs);
      });
      for (const df of diffs.slice(0, 8))
        warnings.push(
          `${df.path}: read as ${fmt(df.v12)} in YAML ${yamlVersion}, but as ${fmt(df.v11)} in YAML ${other}${other === "1.1" ? " (PyYAML, Go yaml.v2, older Ruby)" : ""}. Quote it to be unambiguous.`,
        );
      if (diffs.length > 8) warnings.push(`…and ${diffs.length - 8} more values that YAML 1.1 and 1.2 read differently.`);
    }

    let dateFound = false;
    const walkDates = (v: unknown): unknown => {
      if (v instanceof Date) {
        dateFound = true;
        return v.toISOString();
      }
      if (Array.isArray(v)) return v.map(walkDates);
      if (isObj(v)) return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, walkDates(x)]));
      return v;
    };
    const out = values.map(walkDates);
    if (dateFound) warnings.push("YAML 1.1 timestamps were converted to ISO 8601 strings; JSON has no date type.");
    const value = out.length === 1 ? out[0] : out;
    const { text: json, lossy } = toJson(value ?? null, n);
    if (lossy) warnings.push("An integer is larger than 2^53 and lost precision; this browser lacks JSON.rawJSON.");
    return {
      summary: `YAML ${yamlVersion} → JSON${out.length > 1 ? ` · ${out.length} documents as an array` : ""}`,
      direction: "yaml-to-json" as const,
      result: json,
      documents: out.length,
      warnings,
    };
  },
  examples: [
    {
      name: "Kubernetes manifest to JSON",
      input: {
        text: "apiVersion: apps/v1\nkind: Deployment\nmetadata:\n  name: api\n  labels: &labels\n    app: api\nspec:\n  replicas: 3\n  selector:\n    matchLabels: *labels\n  template:\n    metadata:\n      labels: *labels\n    spec:\n      containers:\n        - name: api\n          image: ghcr.io/acme/api:1.4.2\n          ports:\n            - containerPort: 8080\n",
      },
      expect: (o: unknown) => {
        const out = o as { result: string; warnings: string[]; documents: number };
        const v = JSON.parse(out.result);
        return (
          out.documents === 1 &&
          v.spec.selector.matchLabels.app === "api" &&
          v.spec.template.spec.containers[0].ports[0].containerPort === 8080 &&
          out.warnings.length === 0
        );
      },
    },
    {
      name: "The Norway problem",
      input: { text: "country: no\nenabled: on\nmode: 0755\nduration: 1:30\n" },
      expect: {
        summary: "YAML 1.2 → JSON",
        direction: "yaml-to-json",
        result: '{\n  "country": "no",\n  "enabled": "on",\n  "mode": 755,\n  "duration": "1:30"\n}',
        documents: 1,
        warnings: [
          '$.country: read as the string "no" in YAML 1.2, but as false in YAML 1.1 (PyYAML, Go yaml.v2, older Ruby). Quote it to be unambiguous.',
          '$.enabled: read as the string "on" in YAML 1.2, but as true in YAML 1.1 (PyYAML, Go yaml.v2, older Ruby). Quote it to be unambiguous.',
          "$.mode: read as 755 in YAML 1.2, but as 493 in YAML 1.1 (PyYAML, Go yaml.v2, older Ruby). Quote it to be unambiguous.",
          '$.duration: read as the string "1:30" in YAML 1.2, but as 90 in YAML 1.1 (PyYAML, Go yaml.v2, older Ruby). Quote it to be unambiguous.',
        ],
      },
    },
    {
      name: "JSON to YAML (portable quoting)",
      input: { text: '{"name":"api","country":"no","mode":"0755","ports":[80,443],"env":{"DEBUG":"true"}}' },
      expect: {
        summary: "JSON → YAML",
        direction: "json-to-yaml",
        result: 'name: api\ncountry: "no"\nmode: "0755"\nports:\n  - 80\n  - 443\nenv:\n  DEBUG: "true"',
        documents: 1,
        warnings: [],
      },
    },
  ],
  related: ["json-formatter", "json-diff", "json-to-typescript", "env-converter", "docker-run-to-compose"],
  seo: {
    title: "YAML to JSON Converter - and JSON to YAML",
    description:
      "Convert YAML to JSON or JSON to YAML in your browser. Handles multi-document YAML, anchors and big integers, and warns about values YAML 1.1 reads differently.",
    intro:
      "Paste YAML to get JSON, or JSON to get YAML. The direction is detected automatically, errors point to the line and column, and values that change meaning between YAML versions are flagged.",
    body: `## What this tool does

It converts **YAML to JSON** and **JSON to YAML**. Paste either one: valid JSON is converted to YAML, and anything else is parsed as YAML. Anchors and aliases (\`&labels\` / \`*labels\`) are expanded, multi-document YAML separated by \`---\` becomes a JSON array, and duplicate keys and indentation mistakes are reported with their line and column.

## The YAML 1.1 problem

YAML 1.2 (2009) changed how unquoted values are read, but many widely used parsers still follow YAML 1.1: PyYAML, Go's \`gopkg.in/yaml.v2\` and older Ruby. The same file can mean different things depending on which program reads it:

| Value | YAML 1.2 | YAML 1.1 |
| --- | --- | --- |
| \`no\`, \`off\`, \`n\` | string | \`false\` |
| \`yes\`, \`on\`, \`y\` | string | \`true\` |
| \`0755\` | 755 | 493 (octal) |
| \`1:30\` | string | 90 (base 60) |
| \`2026-12-10\` | string | timestamp |

This is the "Norway problem": a list of country codes where \`NO\` turns into \`false\`. When converting YAML to JSON, the tool parses your input with **both** versions and warns about every value they disagree on, with its path, so you can quote it. You can also choose which version's rules produce the JSON.

## Portable YAML output

When converting JSON to YAML, strings that any YAML version could misread (\`"no"\`, \`"on"\`, \`"0755"\`, \`"1:30"\`, \`"true"\`) are quoted, so the output reads back as the same data in every parser. Use **one document per element** to turn a JSON array into a multi-document YAML stream, the format \`kubectl apply -f\` accepts.

## Errors, duplicates and merge keys

YAML is indentation-sensitive and doesn't allow tabs for indentation, so most errors come from a misaligned line or a missing space after a colon. Errors are reported with their line and column. **Duplicate keys** are treated as errors: the YAML spec forbids them, but many parsers silently keep the last value, which hides configuration mistakes. **Merge keys** (\`<<: *defaults\`), common in docker-compose and CI files, are expanded, with keys written next to the merge overriding the merged ones.

## Big numbers

Integers larger than 2^53 are kept exact in the JSON output instead of being rounded, which matters for IDs and Snowflake-style keys.

## From the terminal

\`toolshed yaml @deployment.yaml --raw > deployment.json\` converts a file, and \`cat config.json | toolshed yaml - --raw\` goes the other way.`,
    faq: [
      {
        q: "Why did 'no' become false?",
        a: 'In YAML 1.1, unquoted yes/no/on/off/y/n are booleans. YAML 1.2 dropped that rule, but many parsers (PyYAML, Go yaml.v2) still follow 1.1. Quote the value ("no") to make it a string everywhere.',
      },
      {
        q: "Is JSON valid YAML?",
        a: "Yes, almost always: YAML 1.2 is a superset of JSON. That's why this tool treats valid JSON input as a request to convert to YAML.",
      },
      {
        q: "How are multiple YAML documents converted?",
        a: "Documents separated by --- become elements of a JSON array. In the other direction, turn on 'one document per element' to split a JSON array into separate YAML documents.",
      },
      {
        q: "Are comments preserved?",
        a: "No. JSON has no comments, so they're dropped when converting YAML to JSON and can't be recreated in the other direction.",
      },
    ],
  },
  since: "2026-12-05",
});
