import { z } from "zod";
import { defineTool } from "../../define";
import { ToolError } from "../../errors";
import { cjsInterop } from "../../lib/interop";
import { convertSpec } from "./convert";
import { SAMPLE_SPEC } from "./sample";

export default defineTool({
  id: "openapi-to-ts",
  name: "OpenAPI to TypeScript",
  short: "TypeScript types from an OpenAPI 3.0/3.1 spec, including request and response types.",
  category: "api",
  keywords: [
    "openapi to typescript",
    "swagger to typescript",
    "openapi typescript generator",
    "openapi types",
    "generate types from openapi",
    "openapi 3.1 typescript",
  ],
  aliases: ["openapi", "oas2ts", "swagger-ts"],
  runtime: "pure",
  input: z.object({
    spec: z
      .string()
      .describe("OpenAPI document (YAML or JSON)")
      .meta({ widget: "code", lang: "yaml", placeholder: "openapi: 3.1.0\ninfo: …" }),
    operations: z.boolean().default(true).describe("Also generate params, body and response types per operation"),
  }),
  output: z.object({
    summary: z.string(),
    result: z.string(),
    warnings: z.array(z.string()),
  }),
  primary: "spec",
  async run({ spec, operations }) {
    if (!spec.trim())
      throw new ToolError("empty_input", "Paste an OpenAPI document.", {
        hint: "YAML or JSON starting with openapi: 3.0.x or 3.1.x.",
      });
    let d: unknown;
    if (spec.trim().startsWith("{")) {
      try {
        d = JSON.parse(spec);
      } catch {
        throw new ToolError("parse_error", "The document starts with { but isn't valid JSON.", {
          hint: "Check it with the JSON formatter, or paste YAML.",
        });
      }
    } else {
      const YAML = cjsInterop(await import("yaml"));
      const parsed = YAML.parseDocument(spec, { merge: true });
      const e = parsed.errors[0];
      if (e)
        throw new ToolError(
          "parse_error",
          `Invalid YAML: ${e.message.split("\n")[0]?.replace(/ at line \d+, column \d+:?$/, "")}.`,
          {
            hint: "Check indentation and quoting.",
            ...(e.linePos?.[0] ? { line: e.linePos[0].line, column: e.linePos[0].col } : {}),
          },
        );
      d = parsed.toJS({ maxAliasCount: 1000 });
    }
    if (!d || typeof d !== "object")
      throw new ToolError("not_openapi", "This isn't an OpenAPI document.", {
        hint: "Paste the whole spec, starting with openapi: 3.x.",
      });
    const r = convertSpec(d as never, { operations });
    return {
      summary: `${r.schemas} schema${r.schemas === 1 ? "" : "s"}${operations ? `, ${r.operations} operation${r.operations === 1 ? "" : "s"}` : ""}`,
      result: r.code,
      warnings: r.warnings,
    };
  },
  examples: [
    {
      name: "Orders API (3.1)",
      input: { spec: SAMPLE_SPEC },
      expect: (o: unknown) => {
        const out = o as { summary: string; result: string };
        return (
          out.summary === "4 schemas, 2 operations" &&
          out.result.includes('export type Status = "pending" | "paid" | "shipped" | "cancelled";') &&
          out.result.includes("export type Order = NewOrder & {") &&
          out.result.includes("note?: string | null;") &&
          out.result.includes("export type GetOrderResponse = Order;") &&
          out.result.includes('expand?: ("items" | "customer")[];')
        );
      },
    },
    {
      name: "Schemas only (3.0 nullable)",
      input: {
        spec: '{"openapi":"3.0.3","info":{"title":"Users","version":"1"},"paths":{},"components":{"schemas":{"User":{"type":"object","required":["id"],"properties":{"id":{"type":"integer"},"email":{"type":"string","nullable":true},"tags":{"type":"array","items":{"type":"string"}},"meta":{"type":"object","additionalProperties":{"type":"string"}}}}}}}',
        operations: false,
      },
      expect: {
        summary: "1 schema",
        result:
          "// Generated from Users 1 (OpenAPI 3.0.3)\n\nexport interface User {\n  id: number;\n  email?: string | null;\n  tags?: string[];\n  meta?: {\n    [key: string]: string;\n  };\n}",
        warnings: [],
      },
    },
  ],
  related: ["json-to-typescript", "json-to-zod", "yaml-json", "http-status", "curl-converter"],
  seo: {
    title: "OpenAPI to TypeScript — types from your API spec",
    description:
      "Generate TypeScript interfaces from an OpenAPI 3.0 or 3.1 document in your browser: component schemas plus path, query, body and response types per operation.",
    intro:
      "Paste an OpenAPI spec in YAML or JSON to get TypeScript types for every schema, and for each operation's parameters, request body and response. Nothing is uploaded.",
    body: `## What this tool does

It reads an OpenAPI 3.0 or 3.1 document and writes TypeScript declarations:

- one \`interface\` or \`type\` per entry in \`components.schemas\`, with descriptions as JSDoc comments
- for each operation (named after its \`operationId\`): \`…PathParams\`, \`…QueryParams\` and \`…HeaderParams\` interfaces, a \`…Body\` type for the JSON request body, and a \`…Response\` type for the 2xx responses

So \`getOrder\` produces \`GetOrderPathParams\`, \`GetOrderQueryParams\` and \`GetOrderResponse\`, ready to type a fetch wrapper.

## Schema mapping

- \`$ref: "#/components/schemas/X"\` → \`X\`; other local refs (parameters, responses, request bodies) are resolved inline
- \`allOf\` → intersection (\`A & B\`), \`oneOf\` / \`anyOf\` → union (\`A | B\`)
- \`enum\` and \`const\` → literal types (\`"pending" | "paid"\`)
- \`required\` → required properties; everything else is optional (\`?\`)
- nullability from OpenAPI 3.0 (\`nullable: true\`) and 3.1 (\`type: [string, "null"]\`) → \`| null\`
- \`additionalProperties\` → an index signature; \`format: binary\` → \`Blob\`; \`readOnly\` → \`readonly\`; tuples (\`prefixItems\`) → tuple types
- integers and numbers → \`number\` (formats like \`int64\` don't change the TypeScript type, but watch out for IDs above 2^53 in JSON)

## Limits

External \`$ref\`s to other files or URLs aren't fetched (the tool makes no network requests) and are typed \`unknown\` with a warning; bundle your spec first. Swagger 2.0 documents need converting to OpenAPI 3 first. Discriminators are represented by the \`oneOf\` union; add a literal \`const\` to each variant to get a discriminated union TypeScript can narrow.

## Tested with the TypeScript compiler

The test suite compiles the generated declarations with \`tsc\` in strict mode and type-checks sample values against them, so the output is always valid TypeScript.

## Privacy

Internal API specs describe systems you may not want to publish. Parsing and generation happen in your browser; nothing is uploaded or logged.

## From the terminal

\`toolshed openapi @openapi.yaml --raw > src/api-types.ts\` regenerates types in a build step. Use \`--no-operations\` for schemas only.`,
    faq: [
      {
        q: "How do I generate TypeScript types from Swagger?",
        a: "For OpenAPI 3.0 and 3.1, paste the spec here. Swagger 2.0 must be converted to OpenAPI 3 first, for example with swagger2openapi or the Swagger Editor's conversion.",
      },
      {
        q: "Why are some types unknown?",
        a: "The schema had no type information, or a $ref pointed to another file or URL, which this tool doesn't fetch. Bundle the spec into one file (for example with redocly bundle) and paste that.",
      },
      {
        q: "Does it generate an API client?",
        a: "No, only types, so it works with whatever HTTP client you use. The …PathParams, …QueryParams, …Body and …Response types are meant to type a small wrapper around fetch or axios.",
      },
    ],
  },
  since: "2026-12-05",
});
