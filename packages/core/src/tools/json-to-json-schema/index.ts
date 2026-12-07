import { z } from "zod";
import { defineTool } from "../../define";
import { inferenceNotes, parseSamples, rootType, splitNull, type T } from "../../lib/infer";

interface Opts {
  formats: boolean;
  strict: boolean;
}

function schemaOf(t: T, o: Opts): Record<string, unknown> {
  const { nullable, base } = splitNull(t);
  const s = ((): Record<string, unknown> => {
    switch (base.kind) {
      case "string": {
        const f = o.formats
          ? (["date-time", "date", "uuid", "email", "uri"] as const).find((x) =>
              base.formats.has(x === "date-time" ? "datetime" : x === "uri" ? "url" : x),
            )
          : undefined;
        return { type: "string", ...(f ? { format: f } : {}) };
      }
      case "integer":
        return { type: "integer" };
      case "number":
        return { type: "number" };
      case "boolean":
        return { type: "boolean" };
      case "null":
        return { type: "null" };
      case "unknown":
        return {};
      case "array":
        return { type: "array", items: schemaOf(base.of, o) };
      case "object": {
        // Object.fromEntries defines own properties even for "__proto__" (assignment would set the prototype).
        const props = Object.fromEntries([...base.fields].map(([k, f]) => [k, schemaOf(f.type, o)]));
        const required = [...base.fields].filter(([, f]) => !f.optional).map(([k]) => k);
        return {
          type: "object",
          properties: props,
          ...(required.length ? { required } : {}),
          ...(o.strict ? { additionalProperties: false } : {}),
        };
      }
      case "union":
        return { anyOf: base.types.map((m) => schemaOf(m, o)) };
    }
  })();
  if (!nullable) return s;
  if (typeof s.type === "string") return { ...s, type: [s.type, "null"] };
  if (Object.keys(s).length === 0) return {};
  return { anyOf: [s, { type: "null" }] };
}

export default defineTool({
  id: "json-to-json-schema",
  name: "JSON to JSON Schema",
  short: "Generate a JSON Schema (2020-12) from JSON examples, with required, nullable and formats.",
  category: "json-data",
  keywords: [
    "json to json schema",
    "generate json schema",
    "json schema generator",
    "infer json schema",
    "json schema from example",
    "create schema from json",
  ],
  aliases: ["json2schema", "schema-gen"],
  runtime: "pure",
  input: z.object({
    text: z
      .string()
      .describe("JSON example(s)")
      .meta({ widget: "code", lang: "json", placeholder: '[{"id": 1, "email": "a@b.co"}, {"id": 2, "email": null}]' }),
    title: z.string().default("Root").describe("Schema title").meta({ widget: "text" }),
    formats: z.boolean().default(true).describe("Detect formats (email, uri, uuid, date-time)"),
    strict: z.boolean().default(false).describe("additionalProperties: false"),
  }),
  output: z.object({
    summary: z.string(),
    result: z.string(),
    warnings: z.array(z.string()),
  }),
  primary: "text",
  async run({ text, title, formats, strict }) {
    const { value, samples } = await parseSamples(text);
    const { type, isArray } = rootType(value, samples);
    const merged = samples > 1 || (Array.isArray(value) && value.length > 1);
    const body = schemaOf(type, { formats, strict });
    const schema = {
      $schema: "https://json-schema.org/draft/2020-12/schema",
      title,
      ...(isArray ? { type: "array", items: body } : body),
    };
    const props = type.kind === "object" ? type.fields.size : 0;
    return {
      summary: `Draft 2020-12 schema${props ? ` · ${props} top-level properties` : ""} · from ${merged ? `${Array.isArray(value) ? value.length : samples} samples` : "1 sample"}`,
      result: JSON.stringify(schema, null, 2),
      warnings: inferenceNotes(type, merged),
    };
  },
  examples: [
    {
      name: "From two samples",
      input: {
        text: '[{"id":1,"email":"asha@example.com","tags":["a"],"manager":null},{"id":2,"email":"ravi@example.com","tags":[],"manager":{"id":1}}]',
        title: "User",
      },
      expect: {
        summary: "Draft 2020-12 schema · 4 top-level properties · from 2 samples",
        result:
          '{\n  "$schema": "https://json-schema.org/draft/2020-12/schema",\n  "title": "User",\n  "type": "array",\n  "items": {\n    "type": "object",\n    "properties": {\n      "id": {\n        "type": "integer"\n      },\n      "email": {\n        "type": "string",\n        "format": "email"\n      },\n      "tags": {\n        "type": "array",\n        "items": {\n          "type": "string"\n        }\n      },\n      "manager": {\n        "type": [\n          "object",\n          "null"\n        ],\n        "properties": {\n          "id": {\n            "type": "integer"\n          }\n        },\n        "required": [\n          "id"\n        ]\n      }\n    },\n    "required": [\n      "id",\n      "email",\n      "tags",\n      "manager"\n    ]\n  }\n}',
        warnings: [],
      },
    },
    {
      name: "Single object, strict",
      input: { text: '{"sku":"A-1","price":12.5,"updated":"2026-12-10T09:30:00Z"}', strict: true },
      expect: (o: unknown) =>
        /"additionalProperties": false/.test((o as { result: string }).result) &&
        /"format": "date-time"/.test((o as { result: string }).result),
    },
  ],
  related: ["json-schema-validator", "json-to-typescript", "json-to-zod", "openapi-to-ts"],
  seo: {
    title: "JSON to JSON Schema Generator — draft 2020-12",
    description:
      "Generate a JSON Schema from example JSON in your browser. Merges samples to find required and nullable fields, detects formats, and outputs draft 2020-12.",
    intro:
      "Paste one or more JSON examples and get a JSON Schema that describes them: types, required properties, nullable fields, arrays and formats such as email and date-time.",
    body: `## What this tool does

Writing a JSON Schema by hand for a large API response is slow. This tool infers one from examples: each property's type, nested objects and arrays, which properties are \`required\`, which can be \`null\` (\`"type": ["string", "null"]\`), and \`format\` for strings that were emails, URIs, UUIDs, dates or date-times in every sample. The output is draft 2020-12, the version used by OpenAPI 3.1.

## Better with several samples

From a single example, every property looks required and nothing looks nullable. Paste a JSON array of records (a list endpoint's response) or several documents one per line, and the samples are merged: a property missing from any sample is left out of \`required\`, \`null\` in any sample makes it nullable, and conflicting types become \`anyOf\`.

## What to refine afterwards

Inference describes your examples, not your intent, so the schema is a starting point. Typical edits: add \`enum\` for status fields, \`minimum\`/\`maximum\` for numbers, \`pattern\` for IDs, \`minItems\` for arrays, and descriptions. Empty arrays and always-null properties have no type information and are flagged. Turn on **additionalProperties: false** to reject unknown fields, useful for configuration files, risky for API responses that may grow.

## Integers vs numbers

Properties that were whole numbers in every sample become \`integer\`. If a price was \`499\` in your examples but can be \`499.5\`, change it to \`number\`.

## Using the schema

Validate data with the JSON Schema validator, generate types with tools like json-schema-to-typescript, or paste it into an OpenAPI 3.1 document's \`components.schemas\`.

## Tested against a validator

The test suite generates schemas from random JSON values and checks, with a real JSON Schema validator, that every schema accepts the data it was inferred from, and that it rejects data with a wrong type, a missing required property or an unexpected field in strict mode.

## Privacy

Inference runs in your browser; your data isn't uploaded.`,
    faq: [
      {
        q: "How do I generate a JSON Schema from JSON?",
        a: "Paste a few representative examples. The tool infers types, required and nullable fields and formats, and outputs a draft 2020-12 schema you can refine.",
      },
      {
        q: "Why are all my fields required?",
        a: "With one example there's no evidence that a field is optional. Paste several examples, including ones where optional fields are missing.",
      },
      {
        q: "Which draft does the output use?",
        a: "Draft 2020-12, declared in $schema. It's compatible with OpenAPI 3.1 and modern validators.",
      },
    ],
  },
  since: "2026-12-05",
});
