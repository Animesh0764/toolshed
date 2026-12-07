import { spawnSync } from "node:child_process";
import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { createFixedContext } from "../../context";
import { runTool } from "../../run";
import tool from "./index";

const run = (input: Record<string, unknown>) => runTool(tool, input, createFixedContext());
const out = async (input: Record<string, unknown>) => {
  const r = await run(input);
  if (!r.ok) throw new Error(r.error.message);
  return r.output as { result: string; variables: number; warnings: string[] };
};

const key = fc.stringMatching(/^[A-Z][A-Z0-9_]{0,8}$/); // not "_": $_ is special in bash
// Printable values including quotes, $, backslashes, #, spaces and newlines; no NUL.
const value = fc.string({ unit: fc.constantFrom(..."aZ09 _-=#$'\"`\\\n\t:/.,é✓".split("")), maxLength: 20 });
const envMap = fc.dictionary(key, value, { minKeys: 1, maxKeys: 6 });

describe("env-converter", () => {
  it("rejects empty input with a hint", async () => {
    const r = await run({ text: "" });
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.error.hint).toBeTruthy();
  });

  it("round-trips JSON → (dotenv | k8s-secret | k8s-configmap | docker-run) → JSON", async () => {
    await fc.assert(
      fc.asyncProperty(envMap, fc.constantFrom("dotenv", "k8s-secret", "k8s-configmap", "docker-run"), async (m, target) => {
        const converted = await out({ text: JSON.stringify(m), target });
        const back = await out({ text: converted.result, target: "json" });
        if (JSON.stringify(JSON.parse(back.result)) !== JSON.stringify(m))
          throw new Error(`${target}\n${JSON.stringify(m)}\n${converted.result}\n${back.result}`);
        return true;
      }),
      { numRuns: 200 },
    );
  });

  it.skipIf(spawnSync("bash", ["-c", "true"]).status !== 0)("shell exports evaluate to the exact values in bash", async () => {
    await fc.assert(
      fc.asyncProperty(envMap, async (m) => {
        const sh = (await out({ text: JSON.stringify(m), target: "shell-export" })).result;
        const keys = Object.keys(m);
        const script = `${sh}\nprintf '%s\\0' ${keys.map((k) => `"$${k}"`).join(" ")}`;
        const r = spawnSync("bash", ["-c", script], { encoding: "utf8" });
        return JSON.stringify(r.stdout.split("\0").slice(0, -1)) === JSON.stringify(Object.values(m));
      }),
      { numRuns: 60 },
    );
  });

  it("YAML targets quote values YAML 1.1 would misread", async () => {
    const o = await out({ text: "FLAG=no\nMODE=0755\nON=on\n", target: "k8s-configmap" });
    expect(o.result).toContain('FLAG: "no"');
    expect(o.result).toContain('MODE: "0755"');
  });

  it("reads Secret stringData and warns about secrets in ConfigMaps", async () => {
    const o = await out({
      text: "apiVersion: v1\nkind: Secret\nmetadata:\n  name: x\nstringData:\n  API_TOKEN: abc\n",
      target: "k8s-configmap",
    });
    expect(o.result).toContain("API_TOKEN: abc");
    expect(o.warnings.join()).toMatch(/look like secrets/);
  });

  it("parses dotenv edge cases", async () => {
    const env = "export A=1\nB=\"multi\nline\"\nC='#not comment'\nD=val # comment\nE=\nF=`back`\n";
    expect(JSON.parse((await out({ text: env, target: "json" })).result)).toEqual({
      A: "1",
      B: "multi\nline",
      C: "#not comment",
      D: "val",
      E: "",
      F: "back",
    });
  });

  it("reports unclosed quotes with a line", async () => {
    const r = await run({ text: 'A=1\nB="oops\nC=3', target: "json" });
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.error.line).toBe(2);
  });
});
