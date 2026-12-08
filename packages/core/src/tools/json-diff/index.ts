import { z } from "zod";
import { defineTool } from "../../define";
import { ToolError } from "../../errors";
import { type ArrayMode, diff } from "./diff";

async function parse(text: string, side: "left" | "right"): Promise<unknown> {
  if (!text.trim())
    throw new ToolError("empty_input", `The ${side} JSON is empty.`, { hint: "Paste a JSON document on both sides." });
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
      `The ${side} JSON is invalid${
        e
          ? `: ${printParseErrorCode(e.error)
              .replace(/([a-z])([A-Z])/g, "$1 $2")
              .toLowerCase()}`
          : ""
      }.`,
      {
        hint: `Fix the ${side} side first; the JSON formatter shows the exact problem.`,
        ...(e && side === "left" ? { line: before.split("\n").length, column: e.offset - before.lastIndexOf("\n") } : {}),
      },
    );
  }
}

const show = (v: unknown) => {
  const s = JSON.stringify(v);
  return s === undefined ? "" : s.length > 120 ? `${s.slice(0, 117)}…` : s;
};

export default defineTool({
  id: "json-diff",
  name: "JSON Diff",
  short: "Compare two JSON documents, ignoring key order, and get the changes as a JSON Patch.",
  category: "json-data",
  keywords: [
    "json diff",
    "compare json",
    "json compare online",
    "json difference",
    "json patch generator",
    "diff two json files",
    "rfc 6902",
  ],
  aliases: ["jsondiff", "json-compare"],
  runtime: "pure",
  input: z.object({
    left: z
      .string()
      .describe("Original JSON (left)")
      .meta({ widget: "code", lang: "json", placeholder: '{"name": "api", "replicas": 2}' }),
    right: z
      .string()
      .describe("Changed JSON (right)")
      .meta({ widget: "code", lang: "json", placeholder: '{"name": "api", "replicas": 3}' }),
    arrays: z
      .enum(["index", "key", "unordered"])
      .default("index")
      .describe("Compare arrays by position, by a key field, or ignoring order"),
    arrayKey: z
      .string()
      .default("id")
      .describe("Key field that identifies array items")
      .meta({ widget: "text", showWhen: { arrays: ["key"] } }),
  }),
  output: z.object({
    summary: z.string(),
    identical: z.boolean(),
    changes: z.array(
      z.object({ op: z.enum(["added", "removed", "changed"]), path: z.string(), left: z.string(), right: z.string() }),
    ),
    patch: z.string().describe("RFC 6902 JSON Patch that turns left into right"),
    counts: z.object({ added: z.number(), removed: z.number(), changed: z.number() }),
  }),
  primary: "left",
  async run({ left, right, arrays, arrayKey }) {
    const a = await parse(left, "left");
    const b = await parse(right, "right");
    const { changes, patch } = diff(a, b, arrays as ArrayMode, arrayKey);
    const counts = { added: 0, removed: 0, changed: 0 };
    for (const c of changes) counts[c.op]++;
    const parts = (["added", "removed", "changed"] as const).filter((k) => counts[k]).map((k) => `${counts[k]} ${k}`);
    return {
      summary: changes.length
        ? `${changes.length} difference${changes.length === 1 ? "" : "s"}: ${parts.join(", ")}`
        : `Identical (key order${arrays === "unordered" ? " and array order" : ""} ignored)`,
      identical: changes.length === 0,
      changes: changes.map((c) => ({ op: c.op, path: c.path, left: show(c.left), right: show(c.right) })),
      patch: JSON.stringify(patch, null, 2),
      counts,
    };
  },
  examples: [
    {
      name: "Config change",
      input: {
        left: '{"service":"api","replicas":2,"env":{"LOG_LEVEL":"info","REGION":"ap-south-1"},"ports":[80,443]}',
        right:
          '{"env":{"REGION":"ap-south-1","LOG_LEVEL":"debug","FEATURE_X":"on"},"service":"api","replicas":3,"ports":[80,443]}',
      },
      expect: {
        summary: "3 differences: 1 added, 2 changed",
        identical: false,
        changes: [
          { op: "changed", path: "$.replicas", left: "2", right: "3" },
          { op: "changed", path: "$.env.LOG_LEVEL", left: '"info"', right: '"debug"' },
          { op: "added", path: "$.env.FEATURE_X", left: "", right: '"on"' },
        ],
        patch:
          '[\n  {\n    "op": "replace",\n    "path": "/replicas",\n    "value": 3\n  },\n  {\n    "op": "replace",\n    "path": "/env/LOG_LEVEL",\n    "value": "debug"\n  },\n  {\n    "op": "add",\n    "path": "/env/FEATURE_X",\n    "value": "on"\n  }\n]',
        counts: { added: 1, removed: 0, changed: 2 },
      },
    },
    {
      name: "Arrays matched by id",
      input: {
        left: '{"items":[{"id":1,"qty":2},{"id":2,"qty":1},{"id":3,"qty":5}]}',
        right: '{"items":[{"id":3,"qty":5},{"id":1,"qty":4},{"id":4,"qty":1}]}',
        arrays: "key",
      },
      expect: {
        summary: "3 differences: 1 added, 1 removed, 1 changed",
        identical: false,
        changes: [
          { op: "changed", path: "$.items[id=1].qty", left: "2", right: "4" },
          { op: "removed", path: "$.items[id=2]", left: '{"id":2,"qty":1}', right: "" },
          { op: "added", path: "$.items[id=4]", left: "", right: '{"id":4,"qty":1}' },
        ],
        patch:
          '[\n  {\n    "op": "replace",\n    "path": "/items/0/qty",\n    "value": 4\n  },\n  {\n    "op": "remove",\n    "path": "/items/1"\n  },\n  {\n    "op": "add",\n    "path": "/items/-",\n    "value": {\n      "id": 4,\n      "qty": 1\n    }\n  }\n]',
        counts: { added: 1, removed: 1, changed: 1 },
      },
    },
  ],
  related: ["json-formatter", "text-diff", "yaml-json", "env-diff"],
  seo: {
    title: "JSON Diff - compare JSON and get a JSON Patch",
    description:
      "Compare two JSON documents in your browser. Ignores key order, matches array items by position, key or content, and outputs an RFC 6902 JSON Patch.",
    intro:
      "Paste two JSON documents to see exactly what was added, removed and changed, with a JSONPath for each change and a JSON Patch that turns the left side into the right.",
    body: `## What this tool does

A text diff of two JSON files is noisy: reordered keys, different indentation and a moved array element all show up as changes. This tool parses both documents and compares their **values**, so it only reports real differences, each with its path (\`$.env.LOG_LEVEL\`) and the old and new values.

## Arrays

How array changes should be reported depends on what the array means:

- **By position** (default): element 0 is compared with element 0, and so on. Right for ordered data such as coordinates, steps or command arguments.
- **By key**: elements are matched by a field such as \`id\`, \`name\` or \`sku\`, wherever they are in the array. Right for lists of records, like API resources or Kubernetes containers, where order doesn't matter but identity does. Changes are reported as \`$.items[id=1].qty\`.
- **Ignoring order**: elements are matched by identical content, as a multiset. Right for tag lists and sets.

## JSON Patch output

The changes are also written as an **RFC 6902 JSON Patch**, a list of \`add\`, \`remove\` and \`replace\` operations that turns the left document into the right one. You can send it to APIs that accept \`application/json-patch+json\` (Kubernetes \`kubectl patch --type=json\`, Azure, many REST APIs), store it as an audit record, or apply it with any JSON Patch library. Removals are ordered from the end of each array so indices stay valid while the patch is applied. The test suite applies every generated patch and checks that the result equals the right-hand document.

## Semantics

- Key order never matters, as in JSON itself.
- Numbers are compared by value: \`1\`, \`1.0\` and \`1e0\` are equal.
- A value that changes type (string to number, object to array) is reported as one change.
- Very large integers lose precision when parsed in JavaScript; if your documents contain IDs above 2^53, compare them as strings.

## From the terminal

\`toolshed json-diff @old.json --right @new.json --json\` gives machine-readable changes; \`--raw\` prints only the JSON Patch.`,
    faq: [
      {
        q: "Does key order matter when comparing JSON?",
        a: 'No. JSON objects are unordered, so {"a":1,"b":2} and {"b":2,"a":1} are identical. This tool compares values, not text.',
      },
      {
        q: "How are arrays compared?",
        a: "By position by default. Choose 'key' to match objects by a field such as id, or 'unordered' to treat the array as a set, so moving an element isn't reported as a change.",
      },
      {
        q: "What is JSON Patch?",
        a: "RFC 6902 defines a JSON format for a list of operations (add, remove, replace, move, copy, test) that transform one document into another. This tool generates add, remove and replace operations.",
      },
    ],
  },
  since: "2026-12-05",
});
