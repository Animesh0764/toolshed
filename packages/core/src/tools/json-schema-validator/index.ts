import { z } from "zod";
import { defineTool } from "../../define";
import { ToolError } from "../../errors";

const DRAFTS = { "2020-12": "2020-12", "2019-09": "2019-09", "7": "7", "4": "4" } as const;
type Draft = keyof typeof DRAFTS;

async function parse(text: string, what: string): Promise<unknown> {
  try {
    return JSON.parse(text);
  } catch {
    const { parse: p, printParseErrorCode } = await import("jsonc-parser");
    const errors: import("jsonc-parser").ParseError[] = [];
    p(text, errors, { disallowComments: true, allowTrailingComma: false });
    const e = errors[0];
    const before = e ? text.slice(0, e.offset) : "";
    throw new ToolError(
      "parse_error",
      `The ${what} isn't valid JSON${
        e
          ? `: ${printParseErrorCode(e.error)
              .replace(/([a-z])([A-Z])/g, "$1 $2")
              .toLowerCase()}`
          : ""
      }.`,
      {
        hint: `Fix the ${what} first; the JSON formatter shows the exact problem.`,
        ...(e && what === "data" ? { line: before.split("\n").length, column: e.offset - before.lastIndexOf("\n") } : {}),
      },
    );
  }
}

function detectDraft(schema: unknown): Draft | undefined {
  const s = (schema as { $schema?: string })?.$schema ?? "";
  if (/2020-12/.test(s)) return "2020-12";
  if (/2019-09/.test(s)) return "2019-09";
  if (/draft-07/.test(s)) return "7";
  if (/draft-04/.test(s)) return "4";
  if (/draft-06/.test(s)) return "7";
  return undefined;
}

const pointerToPath = (p: string) =>
  p
    .replace(/^#/, "")
    .split("/")
    .slice(1)
    .map((x) => x.replace(/~1/g, "/").replace(/~0/g, "~"));

export default defineTool({
  id: "json-schema-validator",
  name: "JSON Schema Validator",
  short: "Validate JSON against a JSON Schema (draft 4 to 2020-12), with each error's path and line.",
  category: "json-data",
  keywords: [
    "json schema validator",
    "validate json against schema",
    "json schema online",
    "json schema 2020-12",
    "draft-07 validator",
    "json schema errors",
    "openapi schema validation",
  ],
  aliases: ["jsonschema", "schema-validate"],
  runtime: "pure",
  input: z.object({
    data: z
      .string()
      .describe("JSON to validate")
      .meta({ widget: "code", lang: "json", placeholder: '{"id": 1, "email": "asha@example.com"}' }),
    schema: z
      .string()
      .describe("JSON Schema")
      .meta({ widget: "code", lang: "json", placeholder: '{"type": "object", "required": ["id"]}' }),
    draft: z.enum(["auto", "2020-12", "2019-09", "7", "4"]).default("auto").describe("Draft (auto reads $schema)"),
    formats: z.boolean().default(true).describe("Check format (email, uri, date-time…)"),
  }),
  output: z.object({
    summary: z.string(),
    valid: z.boolean(),
    errors: z.array(z.object({ path: z.string(), line: z.number().nullable(), keyword: z.string(), message: z.string() })),
    warnings: z.array(z.string()),
  }),
  primary: "data",
  async run({ data, schema, draft, formats }) {
    if (!data.trim())
      throw new ToolError("empty_input", "Paste the JSON to validate.", {
        hint: "Put the data on the left and the schema in the schema field.",
      });
    if (!schema.trim())
      throw new ToolError("empty_schema", "Paste a JSON Schema.", {
        hint: 'For example {"type": "object", "required": ["id"]}.',
      });
    const value = await parse(data, "data");
    const sch = await parse(schema, "schema");
    if (typeof sch !== "object" && typeof sch !== "boolean")
      throw new ToolError("invalid_schema", "A JSON Schema must be an object (or true/false).");
    const warnings: string[] = [];
    const detected = detectDraft(sch);
    const d: Draft = draft === "auto" ? (detected ?? "2020-12") : draft;
    if (draft === "auto" && !detected) warnings.push("No $schema keyword; validated as draft 2020-12.");
    if (draft !== "auto" && detected && detected !== draft)
      warnings.push(`The schema declares draft ${detected} but you chose ${draft}.`);
    const { Validator } = await import("@cfworker/json-schema");
    let result: {
      valid: boolean;
      errors: { instanceLocation: string; keyword: string; keywordLocation: string; error: string }[];
    };
    try {
      const v = new Validator(sch as never, DRAFTS[d], false);
      if (!formats) {
        // cfworker checks formats by default; strip them for a structure-only check.
        const strip = (n: unknown): unknown =>
          Array.isArray(n)
            ? n.map(strip)
            : n && typeof n === "object"
              ? Object.fromEntries(
                  Object.entries(n)
                    .filter(([k]) => k !== "format")
                    .map(([k, x]) => [k, strip(x)]),
                )
              : n;
        result = new Validator(strip(sch) as never, DRAFTS[d], false).validate(value) as never;
      } else result = v.validate(value) as never;
    } catch (e) {
      throw new ToolError("invalid_schema", `The schema can't be used: ${(e as Error).message}`, {
        hint: "Check $ref targets and keyword spelling.",
      });
    }
    // Keep the most specific errors: drop wrapper errors whose location has a deeper error.
    const errs = result.errors;
    const specific = errs.filter((e) => !errs.some((o) => o !== e && o.keywordLocation.startsWith(`${e.keywordLocation}/`)));
    const { parseTree, findNodeAtLocation } = await import("jsonc-parser");
    const tree = parseTree(data);
    const lineOf = (ptr: string) => {
      const node = tree
        ? findNodeAtLocation(
            tree,
            pointerToPath(ptr).map((p) => (/^\d+$/.test(p) ? Number(p) : p)),
          )
        : undefined;
      return node ? data.slice(0, node.offset).split("\n").length : null;
    };
    const errors = specific.map((e) => ({
      path: e.instanceLocation.replace(/^#/, "") || "/",
      line: lineOf(e.instanceLocation),
      keyword: e.keyword,
      message: e.error,
    }));
    if (/"\$ref"\s*:\s*"https?:/.test(schema))
      warnings.push("Remote $refs aren't fetched (no network requests); inline or bundle referenced schemas.");
    return {
      summary: result.valid ? `Valid against draft ${d}` : `${errors.length} error${errors.length === 1 ? "" : "s"} (draft ${d})`,
      valid: result.valid,
      errors,
      warnings,
    };
  },
  examples: [
    {
      name: "Invalid user",
      input: {
        data: '{\n  "id": "42",\n  "email": "asha at example.com",\n  "roles": ["admin", "owner"],\n  "age": -3\n}',
        schema:
          '{\n  "$schema": "https://json-schema.org/draft/2020-12/schema",\n  "type": "object",\n  "required": ["id", "email", "name"],\n  "properties": {\n    "id": {"type": "integer"},\n    "email": {"type": "string", "format": "email"},\n    "roles": {"type": "array", "items": {"enum": ["admin", "member"]}},\n    "age": {"type": "integer", "minimum": 0}\n  },\n  "additionalProperties": false\n}',
      },
      expect: (o: unknown) => {
        const out = o as { valid: boolean; errors: { path: string; keyword: string; line: number | null }[] };
        const k = out.errors.map((e) => `${e.path}:${e.keyword}`);
        return (
          !out.valid &&
          k.includes("/id:type") &&
          k.includes("/email:format") &&
          k.includes("/roles/1:enum") &&
          k.includes("/age:minimum") &&
          k.includes("/:required") &&
          out.errors.find((e) => e.path === "/age")?.line === 5
        );
      },
    },
    {
      name: "Valid (draft-07)",
      input: {
        data: '{"sku": "A-1", "qty": 2}',
        schema:
          '{"$schema": "http://json-schema.org/draft-07/schema#", "type": "object", "properties": {"qty": {"type": "integer", "minimum": 1}}}',
      },
      expect: { summary: "Valid against draft 7", valid: true, errors: [], warnings: [] },
    },
  ],
  related: ["json-formatter", "json-to-json-schema", "json-to-zod", "openapi-to-ts", "yaml-json"],
  references: [
    { label: "JSON Schema specification", url: "https://json-schema.org/specification" },
    { label: "@cfworker/json-schema", url: "https://github.com/cfworker/cfworker/tree/main/packages/json-schema" },
  ],
  seo: {
    title: "JSON Schema Validator - draft 2020-12, 2019-09, 7 and 4",
    description:
      "Validate JSON against a JSON Schema in your browser. Supports drafts 4, 7, 2019-09 and 2020-12, checks formats, and lists each error with its path and line.",
    intro:
      "Paste your JSON and a JSON Schema to check one against the other. Every error is shown with the path and line in your data, the failing keyword and a plain message.",
    body: `## What this tool does

It validates a JSON document against a JSON Schema and lists every violation: wrong types, missing required properties, values outside \`minimum\`/\`maximum\`, strings that don't match a \`pattern\` or \`format\`, unexpected properties under \`additionalProperties: false\`, enum mismatches, array length and uniqueness rules, and the combinators \`allOf\`, \`anyOf\`, \`oneOf\` and \`not\`. Each error shows the **JSON Pointer path** into your data (\`/roles/1\`), the **line number**, and the keyword that failed.

## Drafts

Drafts 4, 7, 2019-09 and 2020-12 are supported. With **auto**, the draft is read from the schema's \`$schema\` URI; without one, 2020-12 is used. The differences matter: 2019-09 replaced \`definitions\` with \`$defs\` and \`dependencies\` with \`dependentRequired\`/\`dependentSchemas\`, and 2020-12 replaced array-form \`items\` with \`prefixItems\`. OpenAPI 3.1 uses 2020-12; OpenAPI 3.0 uses its own dialect close to draft 4/5.

## Only the useful errors

Validators report a chain of errors for one problem ("property id does not match schema", then "type is string, expected integer"). The tool keeps the most specific error in each chain, so you see one line per actual problem.

## Formats

\`format\` checks (\`email\`, \`uri\`, \`date-time\`, \`uuid\`, \`ipv4\`…) are on by default. The specification makes them optional, and many validators skip them, so turn them off to see what a format-agnostic validator would accept.

## Safe in the browser

The validator interprets the schema instead of compiling it into JavaScript with \`new Function\`, as Ajv does, so it runs under this site's strict Content-Security-Policy. Remote \`$ref\`s aren't fetched; local \`$ref\`s and \`$defs\` work.

## Generating a schema

No schema yet? The JSON to JSON Schema tool infers a starting schema from example data; tighten it with \`required\`, \`enum\`, \`minimum\` and \`pattern\`, then validate new payloads here.

## Privacy

Data and schemas stay in your browser; nothing is uploaded or logged.`,
    faq: [
      {
        q: "Which JSON Schema draft should I use?",
        a: "2020-12 for new schemas and OpenAPI 3.1. Draft-07 is still common in tools and editors. Declare it with $schema so validators agree.",
      },
      {
        q: "Why does my invalid email pass in other validators?",
        a: "format is an annotation by default in the spec, and many validators don't enforce it unless configured to. This tool checks formats unless you turn that off.",
      },
      {
        q: "How do I reject unknown properties?",
        a: 'Add "additionalProperties": false to the object schema. With allOf compositions in 2019-09 and later, use unevaluatedProperties: false instead.',
      },
    ],
  },
  since: "2026-12-05",
});
