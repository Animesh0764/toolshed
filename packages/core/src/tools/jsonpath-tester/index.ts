import { z } from "zod";
import { defineTool } from "../../define";
import { ToolError } from "../../errors";
import { normalized, parsePath, run } from "./jsonpath";

/** RFC 9535 Figure 1. */
export const BOOKSTORE = `{
  "store": {
    "book": [
      { "category": "reference", "author": "Nigel Rees", "title": "Sayings of the Century", "price": 8.95 },
      { "category": "fiction", "author": "Evelyn Waugh", "title": "Sword of Honour", "price": 12.99 },
      { "category": "fiction", "author": "Herman Melville", "title": "Moby Dick", "isbn": "0-553-21311-3", "price": 8.99 },
      { "category": "fiction", "author": "J. R. R. Tolkien", "title": "The Lord of the Rings", "isbn": "0-395-19395-8", "price": 22.99 }
    ],
    "bicycle": { "color": "red", "price": 399 }
  }
}`;

export default defineTool({
  id: "jsonpath-tester",
  name: "JSONPath Tester",
  short: "Run RFC 9535 JSONPath queries on JSON: filters, slices, recursive descent and functions.",
  category: "json-data",
  keywords: [
    "jsonpath tester",
    "jsonpath online",
    "jsonpath evaluator",
    "jsonpath filter",
    "rfc 9535",
    "json query",
    "jsonpath examples",
  ],
  aliases: ["jsonpath", "jpath"],
  runtime: "pure",
  input: z.object({
    path: z.string().describe("JSONPath query").meta({ widget: "text", placeholder: "$.store.book[?@.price < 10].title" }),
    data: z.string().describe("JSON document").meta({ widget: "code", lang: "json" }),
  }),
  output: z.object({
    summary: z.string(),
    result: z.string().describe("Matched values as a JSON array"),
    matches: z.array(z.object({ path: z.string(), value: z.string() })),
  }),
  primary: "path",
  async run({ path, data }) {
    if (!path.trim())
      throw new ToolError("empty_input", "Enter a JSONPath query.", { hint: "Queries start with $, for example $.items[*].id." });
    let doc: unknown;
    try {
      doc = JSON.parse(data);
    } catch {
      throw new ToolError("parse_error", "The document isn't valid JSON.", { hint: "Check it with the JSON formatter." });
    }
    const nodes = run(parsePath(path), { value: doc, path: [] }, doc);
    const show = (v: unknown) => {
      const s = JSON.stringify(v);
      return s.length > 120 ? `${s.slice(0, 117)}…` : s;
    };
    return {
      summary: `${nodes.length} match${nodes.length === 1 ? "" : "es"}`,
      result: JSON.stringify(
        nodes.map((n) => n.value),
        null,
        2,
      ),
      matches: nodes.slice(0, 500).map((n) => ({ path: normalized(n.path), value: show(n.value) })),
    };
  },
  examples: [
    {
      name: "Cheap books (filter)",
      input: { path: "$.store.book[?@.price < 10].title", data: BOOKSTORE },
      expect: {
        summary: "2 matches",
        result: '[\n  "Sayings of the Century",\n  "Moby Dick"\n]',
        matches: [
          { path: "$['store']['book'][0]['title']", value: '"Sayings of the Century"' },
          { path: "$['store']['book'][2]['title']", value: '"Moby Dick"' },
        ],
      },
    },
    {
      name: "All prices (recursive)",
      input: { path: "$..price", data: BOOKSTORE },
      expect: (o: unknown) => (o as { summary: string }).summary === "5 matches",
    },
    {
      name: "Last book (negative index)",
      input: { path: "$..book[-1].author", data: BOOKSTORE },
      expect: (o: unknown) => (o as { result: string }).result === '[\n  "J. R. R. Tolkien"\n]',
    },
  ],
  related: ["json-formatter", "json-diff", "json-schema-validator", "regex-tester"],
  references: [{ label: "RFC 9535: JSONPath", url: "https://www.rfc-editor.org/rfc/rfc9535" }],
  seo: {
    title: "JSONPath Tester — RFC 9535 queries, filters and slices",
    description:
      "Test JSONPath expressions against JSON in your browser: names, wildcards, recursive descent, slices, filters with comparisons, and length, count, match, search.",
    intro:
      "Type a JSONPath query and a JSON document to see every match with its normalized path. Implements RFC 9535, the JSONPath standard, including filters and functions.",
    body: `## What this tool does

JSONPath selects parts of a JSON document, the way XPath does for XML. It's used in API test tools (Postman, Karate, REST Assured), Kubernetes (\`kubectl get -o jsonpath\`), AWS Step Functions, logging pipelines and many configuration systems. This tester evaluates a query and lists each match with its **normalized path**, such as \`$['store']['book'][2]['title']\`, so you can see exactly where it came from.

## Syntax (RFC 9535)

- \`$\` is the root; \`.name\` or \`['name']\` selects a member; \`*\` selects all children.
- \`..\` searches all descendants: \`$..price\` finds every price at any depth.
- \`[0]\`, \`[-1]\` select array elements by index (negative counts from the end); \`[0,2]\` is a union.
- \`[start:end:step]\` slices arrays, like Python: \`[:2]\` is the first two, \`[::-1]\` reverses.
- \`[?expr]\` filters: \`@\` is the current element. Compare with \`== != < <= > >=\`, combine with \`&&\`, \`||\`, \`!\` and parentheses. \`[?@.isbn]\` keeps elements that have an \`isbn\`.
- Functions: \`length()\` of a string, array or object, \`count()\` of a query's results, \`match()\` (whole-string regex) and \`search()\` (substring regex), and \`value()\`.

## Dialects

Before RFC 9535 (2024), every library had its own JSONPath dialect based on Stefan Goessner's 2007 article. Common differences: older libraries write filters as \`[?(@.price < 10)]\` (the parentheses still work here), some support script expressions \`[(@.length-1)]\` (not standard; use \`[-1]\`), and Jayway/Java supports extra functions. \`kubectl\` uses its own template syntax around JSONPath, with \`{}\` braces.

## Comparisons follow the standard

Comparing different types is simply false, not an error: \`@.price < "10"\` matches nothing. A comparison with a missing member is false too, except \`==\` between two missing values. Strings compare by Unicode code point.

## From the terminal

\`toolshed jsonpath '$..id' --data @response.json --raw\` prints the matches as a JSON array for scripts.

## Privacy

Queries and documents stay in your browser.`,
    faq: [
      {
        q: "How do I filter an array in JSONPath?",
        a: "Use [?expression] with @ for the current element: $.items[?@.status == 'active']. Older libraries require parentheses, [?(@.status == 'active')], which also work here.",
      },
      {
        q: "What does .. mean in JSONPath?",
        a: "Recursive descent: $..id finds every id member at any depth in the document.",
      },
      {
        q: "How do I get the last element of an array?",
        a: "Use a negative index, $.items[-1], or a slice, $.items[-1:]. Both are standard in RFC 9535.",
      },
    ],
  },
  since: "2026-12-05",
});
