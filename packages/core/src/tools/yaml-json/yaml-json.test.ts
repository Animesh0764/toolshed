import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { createFixedContext } from "../../context";
import { runTool } from "../../run";
import tool from "./index";

type Out = { direction: string; result: string; documents: number; warnings: string[] };
const run = (input: Record<string, unknown>) => runTool(tool, input, createFixedContext());
const out = async (input: Record<string, unknown>) => {
  const r = await run(input);
  if (!r.ok) throw new Error(`${r.error.message} ${r.error.line}:${r.error.column}`);
  return r.output as Out;
};

describe("yaml-json", () => {
  it("rejects empty input with a hint", async () => {
    const r = await run({ text: "" });
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.error.hint).toBeTruthy();
  });

  it("property: JSON → YAML → JSON round-trips, and the YAML reads the same under 1.1", async () => {
    await fc.assert(
      fc.asyncProperty(fc.jsonValue({ maxDepth: 3 }), async (v) => {
        const json = JSON.stringify(v);
        const y = await out({ text: json, direction: "json-to-yaml" });
        for (const yamlVersion of ["1.2", "1.1"]) {
          const back = await out({ text: y.result, direction: "yaml-to-json", yamlVersion });
          // -0 becomes 0 in JSON; compare via JSON text
          if (JSON.stringify(JSON.parse(back.result)) !== JSON.stringify(JSON.parse(json)))
            throw new Error(`${yamlVersion}\n${json}\n${y.result}\n${back.result}`);
          if (back.warnings.length) throw new Error(`ambiguous output: ${y.result}\n${back.warnings}`);
        }
        return true;
      }),
      { numRuns: 300 },
    );
  });

  it("strings with whitespace-only lines and trailing newlines survive (and survive trimming)", async () => {
    for (const v of [" \n", "\n", "\n\n", "x\n  \n", "\t\n", "a\n \nb", "  lead", "trail  "]) {
      const y = await out({ text: JSON.stringify({ v }), direction: "json-to-yaml" });
      for (const text of [y.result, y.result.trimEnd()]) {
        expect(JSON.parse((await out({ text, direction: "yaml-to-json" })).result), JSON.stringify(v)).toEqual({ v });
      }
    }
  });

  it("multi-document YAML becomes an array, and back", async () => {
    const o = await out({ text: "a: 1\n---\nb: 2\n" });
    expect([o.documents, JSON.parse(o.result)]).toEqual([2, [{ a: 1 }, { b: 2 }]]);
    const y = await out({ text: '[{"a":1},{"b":2}]', splitDocuments: true });
    expect(y.result).toBe("a: 1\n---\nb: 2");
  });

  it("expands merge keys like docker-compose", async () => {
    const o = await out({
      text: "x-base: &base\n  restart: always\n  image: a\nservices:\n  web:\n    <<: *base\n    image: b\n",
    });
    expect(JSON.parse(o.result).services.web).toEqual({ restart: "always", image: "b" });
    expect(o.warnings).toEqual([]);
  });

  it("keeps big integers exact", async () => {
    expect((await out({ text: "id: 12345678901234567890" })).result).toContain("12345678901234567890");
  });

  it("reports YAML errors with position, including duplicate keys and tabs", async () => {
    for (const text of ["a: 1\na: 2\n", "a:\n\t- b\n", "list: [1, 2\nnext: 3\n"]) {
      const r = await run({ text });
      expect(r.ok, text).toBe(false);
      if (!r.ok) expect(r.error.line, text).toBeGreaterThan(0);
    }
  });

  it("YAML 1.1 mode: dates become ISO strings and booleans follow 1.1", async () => {
    const o = await out({ text: "d: 2026-12-10\nflag: yes\n", yamlVersion: "1.1" });
    expect(JSON.parse(o.result)).toEqual({ d: "2026-12-10T00:00:00.000Z", flag: true });
    expect(o.warnings.join()).toMatch(/timestamps were converted/);
  });

  it("YAML flow mappings that look like JSON but aren't stay YAML", async () => {
    const o = await out({ text: "{a: 1, b: [x, y]}" });
    expect([o.direction, JSON.parse(o.result)]).toEqual(["yaml-to-json", { a: 1, b: ["x", "y"] }]);
  });
});
