import { describe, expect, it } from "vitest";
import { createFixedContext } from "../../context";
import { runTool } from "../../run";
import tool from "./index";
import { checkPath, parseRules } from "./match";

const ignored = (rules: string, path: string) => checkPath(parseRules(rules), path).ignored;

describe("gitignore matching (git-scm.com/docs/gitignore semantics)", () => {
  it("unanchored patterns match at any depth; anchored ones only from the root", () => {
    expect(ignored("*.log", "a/b/c.log")).toBe(true);
    expect(ignored("build", "pkg/build")).toBe(true);
    expect(ignored("/build", "pkg/build")).toBe(false);
    expect(ignored("/build", "build")).toBe(true);
    expect(ignored("doc/frotz", "a/doc/frotz")).toBe(false); // a middle slash anchors, per the docs
    expect(ignored("doc/frotz", "doc/frotz")).toBe(true);
  });

  it("trailing slash matches directories only, and everything inside them", () => {
    expect(ignored("logs/", "logs")).toBe(false);
    expect(ignored("logs/", "logs/")).toBe(true);
    expect(ignored("logs/", "srv/logs/today.txt")).toBe(true);
  });

  it("* and ? stay within a path segment; ** spans directories", () => {
    expect(ignored("foo/*", "foo/bar")).toBe(true);
    expect(ignored("foo/*.txt", "foo/a/b.txt")).toBe(false);
    expect(ignored("**/foo", "x/y/foo")).toBe(true);
    expect(ignored("**/foo", "foo")).toBe(true);
    expect(ignored("abc/**", "abc/x/y")).toBe(true);
    expect(ignored("a/**/b", "a/b")).toBe(true);
    expect(ignored("a/**/b", "a/x/y/b")).toBe(true);
    expect(ignored("file?.txt", "file1.txt")).toBe(true);
    expect(ignored("file?.txt", "file10.txt")).toBe(false);
    expect(ignored("*.py[cod]", "m.pyc")).toBe(true);
    expect(ignored("*.py[cod]", "m.py")).toBe(false);
    expect(ignored("[!a]*.md", "b.md")).toBe(true);
  });

  it("last match wins, but an excluded parent can't be re-included", () => {
    expect(ignored(".env.*\n!.env.example", ".env.example")).toBe(false);
    expect(ignored("node_modules/\n!node_modules/keep.js", "node_modules/keep.js")).toBe(true);
    expect(ignored("node_modules/*\n!node_modules/keep.js", "node_modules/keep.js")).toBe(false);
    const r = checkPath(parseRules("dist/\n!dist/a.js"), "dist/a.js");
    expect(r.rule).toMatch(/parent directory dist\//);
  });

  it("handles comments, escapes and trailing spaces", () => {
    expect(ignored("# comment\n\\#notes", "#notes")).toBe(true);
    expect(ignored("\\!important", "!important")).toBe(true);
    expect(ignored("*.tmp   ", "a.tmp")).toBe(true);
  });
});

describe("gitignore-generator", () => {
  const run = (input: Record<string, unknown>) => runTool(tool, input, createFixedContext());

  it("needs a template or rules", async () => {
    const r = await run({ templates: [], extra: "" });
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.error.hint).toBeTruthy();
  });

  it("dedupes rules shared by templates and appends custom rules last", async () => {
    const r = await run({ templates: ["node", "python", "astro"], extra: "/uploads/" });
    if (!r.ok) throw new Error(r.error.message);
    const o = r.output as { gitignore: string; warnings: string[] };
    expect(o.gitignore.match(/^dist\/$/gm)).toHaveLength(1);
    expect(o.gitignore.trimEnd().endsWith("# Project\n/uploads/")).toBe(true);
    expect(o.warnings[0]).toMatch(/kept once/);
  });

  it("tests a pasted .gitignore with no templates", async () => {
    const r = await run({ templates: [], extra: "*.sqlite\n!seed.sqlite", paths: "db/dev.sqlite\nseed.sqlite" });
    if (!r.ok) throw new Error(r.error.message);
    const checks = (r.output as { checks: { ignored: boolean }[] }).checks;
    expect(checks.map((c) => c.ignored)).toEqual([true, false]);
  });
});
