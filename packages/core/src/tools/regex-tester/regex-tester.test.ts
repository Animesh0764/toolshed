import { spawnSync } from "node:child_process";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { createFixedContext } from "../../context";
import { runTool } from "../../run";
import tool from "./index";

type Out = {
  summary: string;
  matches: { index: number; match: string; groups: string }[];
  result?: string;
  explanation: { token: string; meaning: string }[];
  warnings: string[];
};
const run = (input: Record<string, unknown>) => runTool(tool, input, createFixedContext());
const out = async (input: Record<string, unknown>) => {
  const r = await run(input);
  if (!r.ok) throw new Error(r.error.message);
  return r.output as Out;
};
const ROOT = join(import.meta.dirname, "../../../../..");

describe("regex-tester", () => {
  it("rejects empty input with a hint", async () => {
    const r = await run({ pattern: "" });
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.error.hint).toBeTruthy();
  });

  it("matches agree with String.prototype.matchAll", async () => {
    const cases: [string, string, string][] = [
      ["\\b\\w+\\b", "gi", "Hello, wide world"],
      ["(a)|(b)", "g", "ab"],
      ["x*", "g", "axxb"],
      [".", "gu", "a😀b"],
    ];
    for (const [pattern, flags, text] of cases) {
      const o = await out({ pattern, flags, text });
      expect(o.matches.map((m) => [m.index, m.match])).toEqual(
        [...text.matchAll(new RegExp(pattern, flags))].map((m) => [m.index, m[0]]),
      );
    }
  });

  it("literal /pattern/flags form, replace and split", async () => {
    expect((await out({ pattern: "/A/gi", text: "aAa", action: "replace", replacement: "-" })).result).toBe("---");
    expect(JSON.parse((await out({ pattern: "\\s*,\\s*", text: "a , b,c", action: "split" })).result ?? "")).toEqual([
      "a",
      "b",
      "c",
    ]);
    expect((await out({ pattern: "(?<m>\\d+)", text: "x12", action: "replace", replacement: "[$<m>]" })).result).toBe("x[12]");
  });

  it("unmatched optional groups show as ∅", async () => {
    expect((await out({ pattern: "(a)?b", text: "b" })).matches[0]?.groups).toBe("$1=∅");
  });

  it("errors: bad pattern, bad flags, u+v", async () => {
    for (const input of [
      { pattern: "(" },
      { pattern: "a", flags: "q" },
      { pattern: "a", flags: "gg" },
      { pattern: "a", flags: "uv" },
    ]) {
      const r = await run(input);
      expect(r.ok, JSON.stringify(input)).toBe(false);
    }
  });

  it("explanation covers classes, lookarounds, back-references and lazy quantifiers", async () => {
    const e = (await out({ pattern: "(?<=\\$)([^\\s]+?)(?!x)\\1\\p{L}", flags: "gu" })).explanation
      .map((t) => t.meaning)
      .join(" | ");
    expect(e).toMatch(/lookbehind/);
    expect(e).toMatch(/any character except/);
    expect(e).toMatch(/lazy/);
    expect(e).toMatch(/negative lookahead/);
    expect(e).toMatch(/group 1 matched/);
    expect(e).toMatch(/Unicode property L/);
  });

  it("warnings: missing m flag, emoji without u, empty matches", async () => {
    expect((await out({ pattern: "^\\w", text: "a\nb" })).warnings.join()).toMatch(/m flag/);
    expect((await out({ pattern: ".", text: "😀" })).warnings.join()).toMatch(/emoji/);
    expect((await out({ pattern: "x*", text: "ab" })).warnings.join()).toMatch(/empty string/);
  });

  it("CLI stops a catastrophic pattern with the worker-thread timeout", { timeout: 30_000 }, () => {
    const t0 = Date.now();
    const r = spawnSync(
      "pnpm",
      ["exec", "tsx", "packages/cli/src/index.ts", "regex", "^(a+)+$", "--text", `${"a".repeat(40)}b`, "--json"],
      {
        cwd: ROOT,
        encoding: "utf8",
        env: { ...process.env, TOOLSHED_TIMEOUT_MS: "1500" },
      },
    );
    expect(Date.now() - t0).toBeLessThan(15_000);
    expect(r.status).toBe(3);
    expect(JSON.parse(r.stdout).error.code).toBe("timeout");
  });
});

describe("ReDoS heuristic", async () => {
  const { redosRisks } = await import("./explain");
  it("flags ambiguous nested quantifiers", () => {
    for (const p of ["^(a+)+$", "(\\w*)*", "^\\/(?:[^\\/]+\\/?)*$", "(x[a-z]+)+", "([a-z]+-?)*$", "a.*b.*c.*d"])
      expect(redosRisks(p).length, p).toBeGreaterThan(0);
  });
  it("accepts repetitions delimited by a separator the body can't match", () => {
    for (const p of [
      "^[\\p{L}\\p{M}]+(?:[ '\\-][\\p{L}\\p{M}]+)*$",
      "^\\/(?:[^\\/\\r\\n]+\\/)*[^\\/\\r\\n]*$",
      "^[a-z0-9]+(?:-[a-z0-9]+)*$",
      "^(?:\\.[a-z]+)+$",
      "^(?:[0-9a-f]{2}:)+$",
      "^[a-z0-9]+(?:[._-][a-z0-9]+)*$",
      '^[a-zA-Z]:\\\\(?:[^\\\\/:*?"<>|\\r\\n]+\\\\)*$',
      "^(?=.*[a-z])(?=.*[A-Z])(?=.*\\d)(?=.*\\W).{12,}$",
    ])
      expect(redosRisks(p), p).toEqual([]);
  });
});
