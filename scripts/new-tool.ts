/** pnpm new:tool <slug> --category <c> --runtime pure|network|browser [--sensitive] [--heavy] */
import { existsSync, mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { parseArgs } from "node:util";
import { CATEGORY_IDS } from "../packages/core/src/categories";
import { TOOLS_DIR } from "./lib";

const { values, positionals } = parseArgs({
  allowPositionals: true,
  options: {
    category: { type: "string" },
    runtime: { type: "string", default: "pure" },
    sensitive: { type: "boolean" },
    heavy: { type: "boolean" },
  },
});
const slug = positionals[0];
const fail = (m: string) => {
  console.error(m);
  process.exit(2);
};
if (!slug || !/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(slug))
  fail("usage: pnpm new:tool <kebab-slug> --category <c> --runtime pure|network|browser [--sensitive] [--heavy]");
const category = values.category ?? "";
if (!CATEGORY_IDS.includes(category as never)) fail(`--category must be one of: ${CATEGORY_IDS.join(", ")}`);
if (!["pure", "network", "browser"].includes(values.runtime ?? "")) fail("--runtime must be pure, network or browser");
const dir = join(TOOLS_DIR, slug as string);
if (existsSync(dir)) fail(`${dir} already exists`);

const name = (slug as string)
  .split("-")
  .map((w) => w[0]?.toUpperCase() + w.slice(1))
  .join(" ");
const today = new Date().toISOString().slice(0, 10);
const security = category === "security";

mkdirSync(dir, { recursive: true });
writeFileSync(
  join(dir, "index.ts"),
  `import { z } from "zod";
import { defineTool } from "../../define";
import { ToolError } from "../../errors";

export default defineTool({
  id: "${slug}",
  name: "${name}", // TODO: the name people search for
  short: "TODO: one line, ≤ 90 chars",
  category: "${category}",
  keywords: ["TODO", "at", "least", "five", "keywords"],
  aliases: [],
  runtime: "${values.runtime}",${values.sensitive ? "\n  sensitive: true," : ""}${values.heavy ? "\n  heavy: true," : ""}
  input: z.object({
    // .describe() text is user-facing: form label, CLI help and MCP schema.
    // Don't name a field json/raw/help/version (reserved CLI flags).
    text: z.string().describe("TODO: describe the input").meta({ widget: "code" }),
  }),
  output: z.object({
    summary: z.string(), // human layer for agents and people
    // TODO: raw data fields. For validators: valid: z.boolean(), reasons: z.array(z.string())
  }),
  primary: "text",
  async run({ text }, ctx) {
    // Pure: no window/document/localStorage/process/fs. Time: ctx.now(). Randomness: ctx.random(n).
    // Heavy libraries: const { x } = await import("lib") here, never at the top of the file.
    if (!text.trim()) throw new ToolError("empty_input", "Input is empty.", { hint: "TODO: what to paste" });
    void ctx;
    return { summary: "TODO" };
  },
  examples: [
    // ≥ 2 with an exact \`expect\` (golden tests run with ctx.now = 2026-12-10T00:00:00Z).
    { name: "TODO first example (default demo)", input: { text: "TODO" }, expect: { summary: "TODO" } },
    { name: "TODO second example", input: { text: "TODO" }, expect: { summary: "TODO" } },
  ],
  related: [], // ≥ 3 ids, shipped or in docs/BACKLOG.md
${security ? '  references: [{ label: "TODO RFC / provider doc", url: "https://TODO" }],\n' : ""}  seo: {
    title: "TODO ≤ 60 chars",
    description: "TODO 120–160 chars",
    intro: "TODO 1–2 sentences above the fold.",
    body: \`TODO ≥ 300 words of specific, accurate markdown. No filler, no claims the tool doesn't back up.\`,
    faq: [
      { q: "TODO?", a: "TODO" },
      { q: "TODO?", a: "TODO" },
      { q: "TODO?", a: "TODO" },
    ],
  },
  since: "${today}",
});
`,
);
writeFileSync(
  join(dir, `${slug}.test.ts`),
  `import { describe, expect, it } from "vitest";
import { createFixedContext } from "../../context";
import { runTool } from "../../run";
import tool from "./index";

const run = (input: Record<string, unknown>) => runTool(tool, input, createFixedContext());

describe("${slug}", () => {
  it("rejects empty input with a hint", async () => {
    const r = await run({ text: "" });
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.error.hint).toBeTruthy();
  });
  // TODO: unicode, huge input, malformed input, and round-trip properties (fast-check) where they apply.
});
`,
);
if (security) {
  writeFileSync(
    join(dir, "vectors.ts"),
    `/**
 * External test vectors, copied verbatim from the cited source.
 * Never change an expected value to make a test pass: find the bug.
 */
export const VECTORS: { name: string; source: string; input: unknown; expected: unknown }[] = [
  // { name: "RFC XXXX §Y case 1", source: "https://www.rfc-editor.org/rfc/rfcXXXX#section-Y", input: {...}, expected: ... },
];
`,
  );
}
console.log(`Scaffolded packages/core/src/tools/${slug}/ (index.ts, ${slug}.test.ts${security ? ", vectors.ts" : ""}).
Next: implement run → examples → tests${security ? " → vectors" : ""} → seo → related, then: pnpm verify:tool ${slug}`);
