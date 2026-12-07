import { describe, expect, it } from "vitest";
import { createFixedContext } from "../../context";
import { runTool } from "../../run";
import tool from "./index";

type Out = { formatted: string; warnings: string[]; stats: { maxDepth: number; types: number } };
const run = (graphql: string, mode = "format") => runTool(tool, { graphql, mode }, createFixedContext());
const out = async (g: string, mode = "format") => {
  const r = await run(g, mode);
  if (!r.ok) throw new Error(r.error.message);
  return r.output as Out;
};

describe("graphql-formatter", () => {
  it("rejects empty input with a hint", async () => {
    const r = await run("  ");
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.error.hint).toBeTruthy();
  });

  it("syntax errors carry line and column", async () => {
    const r = await run("query {\n  user(id: 1 {\n    name\n  }\n}");
    expect(r.ok).toBe(false);
    if (!r.ok) expect([r.error.line, r.error.column]).toEqual([2, 14]);
  });

  it("format is idempotent and minify round-trips", async () => {
    const src = "mutation M($i: In!) { a(input: $i) { ok errors { field message } } } subscription S { tick }";
    const a = await out(src);
    expect((await out(a.formatted)).formatted).toBe(a.formatted);
    const m = await out(src, "minify");
    expect((await out(m.formatted)).formatted).toBe(a.formatted);
  });

  it("variables used through fragments count as used; undeclared ones are flagged", async () => {
    const o = await out("query Q($id: ID!) { ...F } fragment F on Query { user(id: $id) { name(lang: $lang) } }");
    expect(o.warnings).toEqual(["Operation Q uses $lang without declaring it."]);
  });

  it("document rules: anonymous among many, duplicate names, unused fragments, comments", async () => {
    const o = await out("# hi\n{ a } query B { b } query B { c } fragment X on T { d }");
    const w = o.warnings.join("\n");
    expect(w).toMatch(/Lone Anonymous/);
    expect(w).toMatch(/B is used more than once/);
    expect(w).toMatch(/X is never used/);
    expect(w).toMatch(/Comments/);
  });

  it("SDL counts types and keeps descriptions", async () => {
    const o = await out('"""The root"""\nschema { query: Q }\ntype Q { a: Int }\nenum E { A B }\nextend type Q { b: E }');
    expect(o.stats.types).toBe(4);
    expect(o.formatted).toContain('"""The root"""');
  });
});
