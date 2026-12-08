import { z } from "zod";
import { defineTool } from "../../define";
import { inferenceNotes, parseSamples, rootType } from "../../lib/infer";
import { emitZod } from "./emit";

export default defineTool({
  id: "json-to-zod",
  name: "JSON to Zod Schema",
  short: "Generate a zod schema (v4 or v3) and inferred TypeScript types from JSON examples.",
  category: "json-data",
  keywords: [
    "json to zod",
    "zod schema generator",
    "generate zod schema from json",
    "json to zod v4",
    "zod from api response",
    "runtime validation typescript",
  ],
  aliases: ["json2zod", "zod"],
  runtime: "pure",
  input: z.object({
    text: z
      .string()
      .describe("JSON example(s)")
      .meta({ widget: "code", lang: "json", placeholder: '{"id": 1, "email": "asha@example.com"}' }),
    rootName: z
      .string()
      .regex(/^[A-Za-z_$][A-Za-z0-9_$]*$/, "Must be a valid identifier")
      .default("Root")
      .describe("Root schema name"),
    zodVersion: z.enum(["4", "3"]).default("4").describe("Zod version"),
    formats: z.boolean().default(true).describe("Detect formats (email, URL, UUID, ISO dates)"),
    integers: z.boolean().default(false).describe("Use .int() for whole numbers"),
    strict: z.boolean().default(false).describe("Reject unknown keys (strict objects)"),
  }),
  output: z.object({
    summary: z.string(),
    result: z.string(),
    warnings: z.array(z.string()),
  }),
  primary: "text",
  async run({ text, rootName, zodVersion, formats, integers, strict }) {
    const { value, samples } = await parseSamples(text);
    const { type, isArray } = rootType(value, samples);
    const merged = samples > 1 || (Array.isArray(value) && value.length > 1);
    const { code, count } = emitZod(type, isArray, { rootName, version: zodVersion, formats, integers, strict });
    return {
      summary: `${count} schema${count === 1 ? "" : "s"} for zod ${zodVersion} from ${merged ? `${Array.isArray(value) ? value.length : samples} samples` : "1 sample"}`,
      result: code,
      warnings: inferenceNotes(type, merged),
    };
  },
  examples: [
    {
      name: "API response with formats",
      input: {
        text: '{"id":"0b6f8e2a-7c1d-4f3a-9b2e-5d4c3b2a1f00","email":"asha@example.com","website":"https://asha.dev","createdAt":"2026-12-10T09:30:00Z","plan":{"name":"pro","seats":5}}',
        rootName: "User",
      },
      expect: {
        summary: "2 schemas for zod 4 from 1 sample",
        result:
          'import { z } from "zod";\n\nexport const PlanSchema = z.object({\n  name: z.string(),\n  seats: z.number(),\n});\nexport type Plan = z.infer<typeof PlanSchema>;\n\nexport const UserSchema = z.object({\n  id: z.uuid(),\n  email: z.email(),\n  website: z.url(),\n  createdAt: z.iso.datetime({ offset: true }),\n  plan: PlanSchema,\n});\nexport type User = z.infer<typeof UserSchema>;',
        warnings: ["Inferred from one object. Paste several examples (a JSON array, or one per line) to detect optional fields."],
      },
    },
    {
      name: "List endpoint, zod 3",
      input: {
        text: '[{"sku":"A-1","price":499,"tags":["new"],"discount":null},{"sku":"B-2","price":12.5,"tags":[],"discount":0.1,"stock":3}]',
        rootName: "Product",
        zodVersion: "3",
      },
      expect: {
        summary: "2 schemas for zod 3 from 2 samples",
        result:
          'import { z } from "zod"; // zod 3\n\nexport const ProductSchema = z.object({\n  sku: z.string(),\n  price: z.number(),\n  tags: z.array(z.string()),\n  discount: z.number().nullable(),\n  stock: z.number().optional(),\n});\nexport type Product = z.infer<typeof ProductSchema>;\n\nexport const ProductListSchema = z.array(ProductSchema);\nexport type ProductList = z.infer<typeof ProductListSchema>;',
        warnings: [],
      },
    },
  ],
  related: ["json-to-typescript", "json-to-go-struct", "json-formatter", "openapi-to-ts"],
  seo: {
    title: "JSON to Zod - generate zod schemas from JSON",
    description:
      "Turn JSON examples into zod schemas with inferred TypeScript types. Supports zod 4 and 3, optional and nullable fields, and email, URL, UUID and date formats.",
    intro:
      "Paste JSON, such as an API response, and get a zod schema that validates it plus the TypeScript type inferred from the schema. Paste several examples to detect optional and nullable fields.",
    body: `## What this tool does

It reads one or more JSON examples and writes a [zod](https://zod.dev) schema for each object shape, followed by \`export type X = z.infer<typeof XSchema>\`, so the runtime validator and the static type can't drift apart. Nested objects become their own named schemas, defined before the schemas that use them, and identical shapes share one schema.

## Why zod instead of plain types

TypeScript types are erased at compile time, so \`const user = (await res.json()) as User\` trusts the API completely. A zod schema checks the data at runtime: \`UserSchema.parse(await res.json())\` throws a precise error the moment a field is missing or has the wrong type, instead of failing later with \`undefined is not a function\`. Use \`safeParse\` when you want to handle the error yourself.

## Optional, nullable and unions

From a single example, every field is required. Paste several examples (a JSON array, or one JSON document per line) and the tool merges them:

- missing in some samples → \`.optional()\`
- \`null\` in some samples → \`.nullable()\`
- different types → \`z.union([...])\`

Fields that were \`null\` in every sample become \`z.null()\`, and empty arrays become \`z.array(z.unknown())\`. The tool lists both so you can fill in the real types.

## Formats

With format detection on, strings that look like an **email**, **URL**, **UUID**, **ISO date-time** or **ISO date** in every sample get the matching validator: \`z.email()\`, \`z.url()\`, \`z.uuid()\`, \`z.iso.datetime({ offset: true })\` and \`z.iso.date()\` in zod 4, or the \`z.string().email()\` style in zod 3. Turn it off if a field only happens to look like a URL in your sample.

## Zod 4 vs zod 3

Zod 4 moved string formats to top-level functions (\`z.email()\`) and added \`z.strictObject()\`. Pick the version your project uses; the output uses only APIs that exist in it. With **strict** on, objects reject unknown keys, which catches typos in configuration files but breaks when an API adds fields, so it's off by default.

## Numbers

Numbers become \`z.number()\`. Turn on **integers** to add \`.int()\` for fields that were whole numbers in every sample, but check them: a price of \`499\` in one sample may be \`12.5\` in the next.

## Tested against real zod

The test suite evaluates the generated schemas with zod itself and checks that they accept the sample they were generated from, including for randomly generated JSON.`,
    faq: [
      {
        q: "How do I use the generated schema?",
        a: "Paste it into a .ts file in a project that has zod installed, then call UserSchema.parse(data) to validate and get typed data, or UserSchema.safeParse(data) to get a success flag and error details without throwing.",
      },
      {
        q: "Can it generate zod 3 code?",
        a: "Yes. Set the zod version to 3 and formats use z.string().email() and friends, and strict objects use .strict().",
      },
      {
        q: "Why are some fields z.null() or z.unknown()?",
        a: "The sample didn't contain enough information: the field was null every time, or the array was empty. Replace them with the real type, for example z.string().nullable().",
      },
    ],
  },
  since: "2026-12-05",
});
