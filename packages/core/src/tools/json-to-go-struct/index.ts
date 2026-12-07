import { z } from "zod";
import { defineTool } from "../../define";
import { inferenceNotes, parseSamples, rootType } from "../../lib/infer";
import { emitGo } from "./emit";

export default defineTool({
  id: "json-to-go-struct",
  name: "JSON to Go Struct",
  short: "Generate Go structs with json tags from JSON examples, gofmt-formatted.",
  category: "json-data",
  keywords: [
    "json to go",
    "json to go struct",
    "golang struct generator",
    "json tags go",
    "generate go struct from json",
    "json to golang",
  ],
  aliases: ["json2go", "go-struct"],
  runtime: "pure",
  input: z.object({
    text: z
      .string()
      .describe("JSON example(s)")
      .meta({ widget: "code", lang: "json", placeholder: '{"user_id": 1, "api_key": "…"}' }),
    rootName: z
      .string()
      .regex(/^[A-Za-z_][A-Za-z0-9_]*$/, "Must be a valid identifier")
      .default("Root")
      .describe("Root struct name"),
    omitempty: z.boolean().default(true).describe("omitempty on optional fields"),
    pointers: z.boolean().default(true).describe("Pointers for nullable fields"),
    intType: z.enum(["int64", "int", "float64"]).default("int64").describe("Type for whole numbers"),
    timeType: z.boolean().default(false).describe("time.Time for RFC 3339 timestamps"),
  }),
  output: z.object({
    summary: z.string(),
    result: z.string(),
    warnings: z.array(z.string()),
  }),
  primary: "text",
  async run({ text, rootName, omitempty, pointers, intType, timeType }) {
    const { value, samples } = await parseSamples(text);
    const { type, isArray } = rootType(value, samples);
    const merged = samples > 1 || (Array.isArray(value) && value.length > 1);
    const { code, count } = emitGo(type, isArray, { rootName, omitempty, pointers, intType, timeType });
    const warnings = inferenceNotes(type, merged).map((w) =>
      w.replace(/typed as unknown/, "typed as any").replace(/the real type is unknown/, "they're typed as any"),
    );
    return {
      summary: `${count} type${count === 1 ? "" : "s"} from ${merged ? `${Array.isArray(value) ? value.length : samples} samples` : "1 sample"}`,
      result: code,
      warnings,
    };
  },
  examples: [
    {
      name: "Webhook payload",
      input: {
        text: '{"event_id":"evt_123","type":"order.paid","created_at":"2026-12-10T09:30:00Z","order":{"id":9001,"total_amount":499.5,"currency":"INR","customer_url":"https://shop.example/c/42","items":[{"sku":"A-1","qty":2}]}}',
        rootName: "Event",
      },
      expect: {
        summary: "3 types from 1 sample",
        result:
          'type Event struct {\n\tEventID   string `json:"event_id"`\n\tType      string `json:"type"`\n\tCreatedAt string `json:"created_at"`\n\tOrder     Order  `json:"order"`\n}\n\ntype Order struct {\n\tID          int64   `json:"id"`\n\tTotalAmount float64 `json:"total_amount"`\n\tCurrency    string  `json:"currency"`\n\tCustomerURL string  `json:"customer_url"`\n\tItems       []Item  `json:"items"`\n}\n\ntype Item struct {\n\tSku string `json:"sku"`\n\tQty int64  `json:"qty"`\n}',
        warnings: ["Inferred from one object. Paste several examples (a JSON array, or one per line) to detect optional fields."],
      },
    },
    {
      name: "Optional and nullable fields, time.Time",
      input: {
        text: '[{"id":1,"name":"Asha","manager_id":null,"joined_at":"2024-01-15T10:00:00+05:30"},{"id":2,"name":"Ravi","manager_id":1,"joined_at":"2025-06-01T09:00:00Z","nickname":"rv"}]',
        rootName: "Employee",
        timeType: true,
      },
      expect: {
        summary: "2 types from 2 samples",
        result:
          'import "time"\n\ntype EmployeeList []Employee\n\ntype Employee struct {\n\tID        int64     `json:"id"`\n\tName      string    `json:"name"`\n\tManagerID *int64    `json:"manager_id"`\n\tJoinedAt  time.Time `json:"joined_at"`\n\tNickname  string    `json:"nickname,omitempty"`\n}',
        warnings: [],
      },
    },
  ],
  related: ["json-to-typescript", "json-to-zod", "json-formatter", "yaml-json"],
  seo: {
    title: "JSON to Go Struct — generate Go types with json tags",
    description:
      "Convert JSON to Go structs with json tags in your browser. Go-style names (ID, URL), omitempty for optional fields, pointers for nulls, gofmt-aligned output.",
    intro:
      "Paste JSON and get Go struct definitions with json tags, ready for encoding/json. Paste several examples to find optional and nullable fields. Nothing leaves your browser.",
    body: `## What this tool does

It reads JSON and writes Go \`struct\` types with \`json:"…"\` tags so \`json.Unmarshal\` maps each key to a field. Nested objects become their own named structs, arrays of objects get a singular name (\`items\` → \`Item\`), and structs with identical fields are shared. The output is already formatted the way \`gofmt\` formats it, with aligned columns.

## Go naming

Field names are exported PascalCase following the Go code review conventions for initialisms: \`user_id\` → \`UserID\`, \`api_url\` → \`APIURL\`, \`http_status\` → \`HTTPStatus\`, \`uuid\` → \`UUID\`. The original key always goes in the tag, so names can be idiomatic without changing the wire format. Keys that would produce the same Go name get a numeric suffix rather than silently colliding.

## Optional and null fields

Paste several examples (a JSON array, or one document per line) so the tool can tell which fields are sometimes missing or \`null\`:

- **Optional** fields get \`,omitempty\`, so a zero value isn't written back when you marshal.
- **Nullable** fields become **pointers** (\`*int64\`, \`*Manager\`), which is the only way to tell \`null\` (or missing) apart from a zero value like \`0\` or \`""\`. Turn pointers off if you don't need that distinction.

Fields that are \`null\` in every sample, empty arrays and fields with mixed types become \`any\`, and the tool lists them so you can choose real types.

## Numbers and times

JSON numbers become \`int64\` when every sample was a whole number and \`float64\` otherwise. You can switch whole numbers to \`int\` or \`float64\`. Note that \`int64\` fails to unmarshal \`1.5\`, so check money and ratio fields: a price that happened to be \`499\` may be \`499.5\` tomorrow.

With **time.Time** on, strings that were RFC 3339 timestamps in every sample become \`time.Time\`, which \`encoding/json\` parses automatically, and the \`time\` import is added.

## Tested with the Go toolchain

The test suite runs the output through \`gofmt\` (it must be unchanged) and unmarshals the original samples into the generated structs with unknown fields disallowed.

## From the terminal

\`curl -s https://api.example.com/orders/1 | toolshed json2go - --root-name Order --raw > order.go\` (add a \`package\` line).`,
    faq: [
      {
        q: "Why are nullable fields pointers?",
        a: "A plain int64 can't represent null: encoding/json leaves it at 0, so you can't tell null from 0. A *int64 is nil for null. If the difference doesn't matter to you, turn pointers off.",
      },
      {
        q: "What does omitempty do?",
        a: 'When marshaling, fields with a zero value (0, "", false, nil, empty slice) are left out of the JSON. It\'s applied to fields that were missing in some samples.',
      },
      {
        q: "Why is a field typed any?",
        a: "Its type couldn't be inferred: it was null in every sample, an empty array, or had different types in different samples. Replace any with the real type.",
      },
    ],
  },
  since: "2026-12-05",
});
