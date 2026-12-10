import { describe, expect, it } from "vitest";
import { createFixedContext } from "../../context";
import { runTool } from "../../run";
import { expandBraces, type GlobOptions, globToRegExp } from "./glob";
import tool from "./index";

const O: GlobOptions = { dot: false, nocase: false, basename: false };
const m = (pattern: string, path: string, o: Partial<GlobOptions> = {}) =>
  expandBraces(pattern).some((p) => globToRegExp(p, { ...O, ...o }).test(path));

describe("glob-tester", () => {
  it("rejects missing patterns or paths with a hint", async () => {
    for (const input of [
      { patterns: "", paths: "a" },
      { patterns: "*", paths: "" },
    ]) {
      const r = await runTool(tool, input, createFixedContext());
      expect(r.ok).toBe(false);
      if (!r.ok) expect(r.error.hint).toBeTruthy();
    }
  });

  // Cases follow minimatch's documented behaviour.
  it.each([
    ["*.js", "a.js", true],
    ["*.js", "dir/a.js", false],
    ["**/*.js", "a.js", true],
    ["**/*.js", "a/b/c.js", true],
    ["a/**/b", "a/b", true],
    ["a/**/b", "a/x/y/b", true],
    ["a/**", "a/x/y", true],
    ["a/**", "a", true],
    ["?.txt", "ab.txt", false],
    ["[abc].txt", "b.txt", true],
    ["[!abc].txt", "b.txt", false],
    ["[a-c]?.md", "bz.md", true],
    ["*", ".env", false],
    ["**", "a/.git/config", false],
    ["\\*.md", "*.md", true],
    ["\\*.md", "x.md", false],
    ["dir/", "dir/file", true],
    ["/root.txt", "root.txt", true],
  ])("%s vs %s → %s", (pattern, path, expected) => {
    expect(m(pattern, path)).toBe(expected);
  });

  it("expands nested braces and ranges", () => {
    expect(expandBraces("a{b,c{d,e}}f")).toEqual(["abf", "acdf", "acef"]);
    expect(expandBraces("v{1..3}")).toEqual(["v1", "v2", "v3"]);
    expect(expandBraces("{c..a}")).toEqual(["c", "b", "a"]);
    expect(expandBraces("{solo}")).toEqual(["{solo}"]);
    expect(expandBraces("a{b,c")).toEqual(["a{b,c"]);
  });

  it("honours dot, nocase and basename", () => {
    expect(m("*", ".env", { dot: true })).toBe(true);
    expect(m("*.MD", "readme.md", { nocase: true })).toBe(true);
    expect(m("*.log", "logs/app/today.log", { basename: true })).toBe(true);
    expect(m("*.log", "logs/app/today.log")).toBe(false);
  });

  it("excludes with ! regardless of order and reports the deciding pattern", async () => {
    const r = await runTool(tool, { patterns: "!**/*.test.ts\n**/*.ts", paths: "a.ts\na.test.ts" }, createFixedContext());
    if (!r.ok) throw new Error(r.error.message);
    expect((r.output as { results: unknown[] }).results).toEqual([
      { path: "a.ts", matched: true, by: "**/*.ts" },
      { path: "a.test.ts", matched: false, by: "!**/*.test.ts" },
    ]);
  });

  it("warns when dotfiles were skipped and when every pattern is negated", async () => {
    const a = await runTool(tool, { patterns: "**/*.yml", paths: ".github/ci.yml" }, createFixedContext());
    expect(a.ok && (a.output as { warnings: string[] }).warnings.join()).toMatch(/dotfile/);
    const b = await runTool(tool, { patterns: "!*.md", paths: "a.md" }, createFixedContext());
    expect(b.ok && (b.output as { warnings: string[] }).warnings.join()).toMatch(/nothing can match/);
  });
});
