import { z } from "zod";
import { defineTool } from "../../define";
import { ToolError } from "../../errors";

/** Split an identifier or phrase into words: separators, camelCase humps, acronyms and digits. */
export function words(s: string): string[] {
  return s
    .replace(/(\p{Ll})(\p{Lu})/gu, "$1 $2") // fooBar
    .replace(/(\p{Ll}\d+)(\p{Lu})/gu, "$1 $2") // v2Api, a0A0
    .replace(/(\d)(\p{Lu}\p{Ll})/gu, "$1 $2") // HTTP2Server (but not A0A)
    .replace(/(\p{Lu}+)(\p{Lu}\p{Ll})/gu, "$1 $2") // XMLHttp → XML Http
    .split(/[^\p{L}\p{N}]+/u)
    .filter(Boolean);
}

const cap = (w: string) => w.charAt(0).toUpperCase() + w.slice(1).toLowerCase();

export const CASES = {
  camel: (ws: string[]) => ws.map((w, i) => (i ? cap(w) : w.toLowerCase())).join(""),
  pascal: (ws: string[]) => ws.map(cap).join(""),
  snake: (ws: string[]) => ws.map((w) => w.toLowerCase()).join("_"),
  constant: (ws: string[]) => ws.map((w) => w.toUpperCase()).join("_"),
  kebab: (ws: string[]) => ws.map((w) => w.toLowerCase()).join("-"),
  train: (ws: string[]) => ws.map(cap).join("-"),
  dot: (ws: string[]) => ws.map((w) => w.toLowerCase()).join("."),
  path: (ws: string[]) => ws.map((w) => w.toLowerCase()).join("/"),
  title: (ws: string[]) => ws.map(cap).join(" "),
  sentence: (ws: string[]) => ws.map((w, i) => (i ? w.toLowerCase() : cap(w))).join(" "),
  lower: (ws: string[]) => ws.map((w) => w.toLowerCase()).join(" "),
  upper: (ws: string[]) => ws.map((w) => w.toUpperCase()).join(" "),
} as const;
type CaseName = keyof typeof CASES;

const LABEL: Record<CaseName, string> = {
  camel: "camelCase",
  pascal: "PascalCase",
  snake: "snake_case",
  constant: "CONSTANT_CASE",
  kebab: "kebab-case",
  train: "Train-Case",
  dot: "dot.case",
  path: "path/case",
  title: "Title Case",
  sentence: "Sentence case",
  lower: "lower case",
  upper: "UPPER CASE",
};

export default defineTool({
  id: "case-converter",
  name: "Case Converter",
  short: "Convert names between camelCase, snake_case, kebab-case, PascalCase and more.",
  category: "text-regex",
  keywords: [
    "case converter",
    "camelcase to snake case",
    "snake case to camel case",
    "kebab case converter",
    "pascal case",
    "convert variable names",
    "title case converter",
  ],
  aliases: ["case", "camel", "snake", "kebab"],
  runtime: "pure",
  input: z.object({
    text: z
      .string()
      .describe("Text or identifiers (one per line)")
      .meta({ widget: "textarea", placeholder: "userAccountId\nXMLHttpRequest\nmax-retry-count" }),
    to: z
      .enum(Object.keys(CASES) as [CaseName, ...CaseName[]])
      .default("snake")
      .describe("Convert to"),
  }),
  output: z.object({
    summary: z.string(),
    result: z.string(),
    all: z.array(z.object({ case: z.string(), value: z.string() })).describe("The first line in every case"),
  }),
  primary: "text",
  async run({ text, to }) {
    if (!text.trim())
      throw new ToolError("empty_input", "Enter some text.", {
        hint: "Paste identifiers like userAccountId or phrases, one per line.",
      });
    const lines = text.split(/\r?\n/);
    const convert = (line: string) => {
      const indent = /^\s*/.exec(line)?.[0] ?? "";
      const ws = words(line);
      return ws.length ? indent + CASES[to](ws) : line;
    };
    const first = lines.find((l) => l.trim()) as string;
    const fw = words(first);
    const converted = lines.filter((l) => l.trim()).length;
    return {
      summary: `${converted} line${converted === 1 ? "" : "s"} → ${LABEL[to]}`,
      result: lines.map(convert).join("\n"),
      all: (Object.keys(CASES) as CaseName[]).map((c) => ({ case: LABEL[c], value: CASES[c](fw) })),
    };
  },
  examples: [
    {
      name: "Identifiers to snake_case",
      input: { text: "userAccountId\nXMLHttpRequest\nmax-retry-count\nHTTP2Server" },
      expect: {
        summary: "4 lines → snake_case",
        result: "user_account_id\nxml_http_request\nmax_retry_count\nhttp2_server",
        all: [
          { case: "camelCase", value: "userAccountId" },
          { case: "PascalCase", value: "UserAccountId" },
          { case: "snake_case", value: "user_account_id" },
          { case: "CONSTANT_CASE", value: "USER_ACCOUNT_ID" },
          { case: "kebab-case", value: "user-account-id" },
          { case: "Train-Case", value: "User-Account-Id" },
          { case: "dot.case", value: "user.account.id" },
          { case: "path/case", value: "user/account/id" },
          { case: "Title Case", value: "User Account Id" },
          { case: "Sentence case", value: "User account id" },
          { case: "lower case", value: "user account id" },
          { case: "UPPER CASE", value: "USER ACCOUNT ID" },
        ],
      },
    },
    {
      name: "Column names to camelCase",
      input: { text: "created_at\nORDER_TOTAL_INR\nshipping address line 1", to: "camel" },
      expect: (o: unknown) => (o as { result: string }).result === "createdAt\norderTotalInr\nshippingAddressLine1",
    },
  ],
  related: ["json-to-typescript", "json-to-go-struct", "regex-tester", "text-diff", "string-escape"],
  seo: {
    title: "Case Converter - camelCase, snake_case, kebab-case",
    description:
      "Convert variable names and text between camelCase, PascalCase, snake_case, CONSTANT_CASE, kebab-case, Title Case and more. Handles acronyms like XMLHttpRequest.",
    intro:
      "Paste identifiers or phrases, one per line, and convert them all to the case you need. Acronyms, digits and mixed separators are split into words correctly.",
    body: `## What this tool does

Different languages and systems use different naming conventions: JavaScript and Java use \`camelCase\` for variables and \`PascalCase\` for classes, Python and SQL use \`snake_case\`, environment variables use \`CONSTANT_CASE\`, URLs and CSS use \`kebab-case\`, and headers use \`Train-Case\`. Moving data between them means renaming fields constantly. This tool converts every line of your input to the case you choose and shows the first line in all twelve cases at once.

## Splitting into words

Conversion is only as good as the word splitting, and that's where naive converters go wrong. This one:

- splits on any separator: spaces, \`_\`, \`-\`, \`.\`, \`/\`
- splits camelCase humps: \`userAccountId\` → user, account, id
- keeps acronyms together: \`XMLHttpRequest\` → xml, http, request, not x, m, l…
- keeps digits with their word: \`HTTP2Server\` → http2, server; \`v2Api\` → v2, api
- works with non-English letters such as \`é\`, \`ß\` and \`ı\`

Each line is converted separately and keeps its indentation, so you can paste a list of column names, a block of constants or a set of JSON keys.

## Common conversions

- **API JSON to TypeScript**: \`created_at\` → \`createdAt\`
- **TypeScript to a database column**: \`orderTotal\` → \`order_total\`
- **Config key to an environment variable**: \`database.url\` → \`DATABASE_URL\`
- **Title to a URL slug**: "Shipping Address Line 1" → \`shipping-address-line-1\`

## Why not a regex replace?

A quick \`s/([A-Z])/_\\1/g\` turns \`XMLHttpRequest\` into \`_x_m_l_http_request\` and leaves \`max-retry\` untouched. Proper conversion needs word splitting first, then joining, which is what this tool does for every case.

## Notes

Converting is lossy: \`userID\` and \`user_id\` both become \`userId\` in camelCase, because the original capitalization of acronyms can't be recovered. Title Case here capitalizes every word; style guides that keep short words lowercase ("of", "the") need a manual pass.

## From the terminal

\`printf 'created_at\\nupdated_at' | toolshed case --to camel --raw\` prints \`createdAt\` and \`updatedAt\`, handy inside editor macros and shell scripts.`,
    faq: [
      {
        q: "What's the difference between camelCase and PascalCase?",
        a: "camelCase starts with a lowercase letter (userId); PascalCase capitalizes every word including the first (UserId). JavaScript uses camelCase for variables and PascalCase for classes and React components.",
      },
      {
        q: "How are acronyms handled?",
        a: "A run of capitals followed by a capitalized word is split before the last capital, so XMLHttpRequest becomes xml_http_request and IOError becomes io_error.",
      },
      {
        q: "What is CONSTANT_CASE used for?",
        a: "Constants and environment variables, such as MAX_RETRIES or DATABASE_URL. It's also called SCREAMING_SNAKE_CASE.",
      },
    ],
  },
  since: "2026-12-05",
});
