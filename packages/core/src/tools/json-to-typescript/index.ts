import { z } from "zod";
import { defineTool } from "../../define";
import { inferenceNotes, parseSamples, rootType } from "../../lib/infer";
import { emitTs } from "./emit";

export default defineTool({
  id: "json-to-typescript",
  name: "JSON to TypeScript",
  short: "Generate TypeScript interfaces from JSON examples, with optional and nullable fields.",
  category: "json-data",
  keywords: [
    "json to typescript",
    "json to ts interface",
    "generate typescript types from json",
    "json to type",
    "typescript interface generator",
    "api response to typescript",
  ],
  aliases: ["json2ts", "json-to-ts", "ts-types"],
  runtime: "pure",
  input: z.object({
    text: z
      .string()
      .describe("JSON example(s)")
      .meta({ widget: "code", lang: "json", placeholder: '{"id": 1, "name": "Asha", "tags": ["admin"]}' }),
    rootName: z
      .string()
      .regex(/^[A-Za-z_$][A-Za-z0-9_$]*$/, "Must be a valid identifier")
      .default("Root")
      .describe("Root type name"),
    style: z.enum(["interface", "type"]).default("interface").describe("Declare as"),
    readonly: z.boolean().default(false).describe("readonly properties"),
    exported: z.boolean().default(true).describe("export each type"),
  }),
  output: z.object({
    summary: z.string(),
    result: z.string(),
    warnings: z.array(z.string()),
  }),
  primary: "text",
  async run({ text, rootName, style, readonly, exported }) {
    const { value, samples } = await parseSamples(text);
    const { type, isArray } = rootType(value, samples);
    const merged = samples > 1 || (Array.isArray(value) && value.length > 1);
    const { code, count } = emitTs(type, isArray, { rootName, style, readonly, exported });
    return {
      summary: `${count} type${count === 1 ? "" : "s"} from ${merged ? `${Array.isArray(value) ? value.length : samples} samples` : "1 sample"}`,
      result: code,
      warnings: inferenceNotes(type, merged),
    };
  },
  examples: [
    {
      name: "API response",
      input: {
        text: '{"id":42,"email":"asha@example.com","name":"Asha Rao","roles":["admin","billing"],"address":{"city":"Pune","pincode":"411001"},"lastLoginAt":null}',
      },
      expect: {
        summary: "2 types from 1 sample",
        result:
          "export interface Root {\n  id: number;\n  email: string;\n  name: string;\n  roles: string[];\n  address: Address;\n  lastLoginAt: null;\n}\n\nexport interface Address {\n  city: string;\n  pincode: string;\n}",
        warnings: [
          "Always null in the sample, so the real type is unknown: $.lastLoginAt.",
          "Inferred from one object. Paste several examples (a JSON array, or one per line) to detect optional fields.",
        ],
      },
    },
    {
      name: "Array of objects: optional and nullable fields",
      input: {
        text: '[{"id":1,"title":"Ship it","assignee":{"id":7,"name":"Ravi"},"labels":[{"name":"p0","color":"red"}]},{"id":2,"title":"Docs","assignee":null,"labels":[],"dueDate":"2026-12-31"}]',
        rootName: "Issue",
      },
      expect: {
        summary: "4 types from 2 samples",
        result:
          "export type IssueList = Issue[];\n\nexport interface Issue {\n  id: number;\n  title: string;\n  assignee: Assignee | null;\n  labels: Label[];\n  dueDate?: string;\n}\n\nexport interface Assignee {\n  id: number;\n  name: string;\n}\n\nexport interface Label {\n  name: string;\n  color: string;\n}",
        warnings: [],
      },
    },
  ],
  related: ["json-to-zod", "json-to-go-struct", "json-formatter", "openapi-to-ts", "yaml-json"],
  seo: {
    title: "JSON to TypeScript - interfaces from API responses",
    description:
      "Paste JSON and get TypeScript interfaces or type aliases. Merges several samples to find optional and nullable fields, and names nested types for you.",
    intro:
      "Paste an API response or any JSON and get TypeScript types for it. Paste several examples to detect which fields are optional or nullable. Nothing leaves your browser.",
    body: `## What this tool does

It reads JSON and writes TypeScript declarations that describe it: one \`interface\` (or \`type\` alias) per object shape, named after the property that holds it. Nested objects become their own named types, arrays of objects get a singular name (\`labels\` → \`Label\`, \`addresses\` → \`Address\`), and objects with exactly the same shape share one declaration instead of being duplicated.

## Optional vs nullable

One example can't tell you which fields are optional, so the tool **merges multiple samples**:

- A field missing from some samples becomes **optional** (\`dueDate?: string\`).
- A field that is \`null\` in some samples becomes **nullable** (\`assignee: Assignee | null\`).
- A field with different types across samples becomes a **union** (\`string | number\`), and the tool lists those so you can check them.

Paste a JSON array of objects (a typical list endpoint) and every element is merged automatically. You can also paste several JSON documents one per line (NDJSON), for example a few log lines or webhook payloads.

## What to check afterwards

Inference only knows what's in the sample, so the tool tells you where it had to guess:

- **Empty arrays** have no element type and are typed \`unknown[]\`.
- **Fields that are always \`null\`** are typed \`null\`; the real type is whatever the API returns when it's set.
- Numbers are \`number\`. JSON doesn't distinguish integers, and IDs larger than 2^53 lose precision in JavaScript anyway, so consider \`string\` for big IDs.
- Date strings stay \`string\`. JSON has no date type, and \`JSON.parse\` won't create \`Date\` objects.

## Options

Choose \`interface\` or \`type\`, mark properties \`readonly\`, rename the root type, and drop the \`export\` keyword if you're pasting into a single file. Property names that aren't valid identifiers, like \`"content-type"\`, are quoted.

## Validate at runtime too

TypeScript types disappear at runtime, so they don't protect you from an API that changes shape. To validate responses, generate a **zod** schema from the same JSON with the JSON to Zod tool and infer the type from it.

## From the terminal

\`curl -s https://api.example.com/users | toolshed json2ts - --root-name User --raw > user.ts\``,
    faq: [
      {
        q: "Should I use interface or type?",
        a: "For object shapes they're nearly interchangeable. Interfaces can be extended and merged and give clearer error messages; type aliases can express unions and mapped types. Pick whichever your codebase uses.",
      },
      {
        q: "How do I get optional fields?",
        a: "Paste more than one example: a JSON array of objects, or one JSON object per line. Fields missing from any sample are marked optional with ?.",
      },
      {
        q: "Why is a field typed as null?",
        a: "It was null in every sample, so the tool can't know its real type. Replace null with the actual type, for example string | null.",
      },
    ],
  },
  since: "2026-12-05",
});
