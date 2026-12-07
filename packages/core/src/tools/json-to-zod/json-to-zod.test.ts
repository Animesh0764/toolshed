import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { z as z4 } from "zod";
import * as z3 from "zod/v3";
import { createFixedContext } from "../../context";
import { runTool } from "../../run";
import tool from "./index";

const run = (input: Record<string, unknown>) => runTool(tool, input, createFixedContext());
const out = async (input: Record<string, unknown>) => {
  const r = await run(input);
  if (!r.ok) throw new Error(r.error.message);
  return r.output as { result: string; warnings: string[] };
};

/** Evaluate the generated module with real zod and return the root schema. */
function load(code: string, name: string, version: "4" | "3") {
  const body = code
    .split("\n")
    .filter((l) => !l.startsWith("import ") && !l.startsWith("export type "))
    .join("\n")
    .replace(/^export /gm, "");
  const zod = version === "4" ? z4 : (z3 as unknown as { z: unknown }).z;
  return new Function("z", `${body}\nreturn ${name}Schema;`)(zod) as {
    safeParse: (v: unknown) => { success: boolean; error?: unknown };
  };
}

async function accepts(json: string, opts: Record<string, unknown> = {}) {
  const version = (opts.zodVersion as "4" | "3") ?? "4";
  const o = await out({ text: json, ...opts });
  const value = JSON.parse(json);
  const name = Array.isArray(value) && o.result.includes("RootListSchema") ? "RootList" : "Root";
  return load(o.result, name, version).safeParse(value);
}

describe("json-to-zod", () => {
  it("rejects empty input with a hint", async () => {
    const r = await run({ text: "" });
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.error.hint).toBeTruthy();
  });

  it("generated schemas accept their samples (zod 4 and 3, with formats)", async () => {
    const sample =
      '[{"id":"0b6f8e2a-7c1d-4f3a-9b2e-5d4c3b2a1f00","at":"2026-12-10T09:30:00+05:30","d":"2026-12-10","e":"a@b.co","u":"https://x.dev/p?q=1","n":null,"k":{"x":[1,2]}},{"id":"0b6f8e2a-7c1d-4f3a-9b2e-5d4c3b2a1f01","at":"2026-12-10T04:00:00Z","d":"2026-01-01","e":"c@d.io","u":"http://y.com","n":3,"k":{"x":[]},"extra":true}]';
    for (const zodVersion of ["4", "3"]) {
      for (const strict of [false, true]) {
        const r = await accepts(sample, { zodVersion, strict, integers: true });
        expect(r.success, JSON.stringify(r.error)).toBe(true);
      }
    }
  });

  it("property: zod accepts the sample for random JSON", { timeout: 60_000 }, async () => {
    await fc.assert(
      // Keys like "toString" are excluded: zod reads inherited Object.prototype members on objects that lack them.
      fc.asyncProperty(
        fc
          .jsonValue({ maxDepth: 3 })
          .filter(
            (v) =>
              !/"(toString|valueOf|constructor|hasOwnProperty|isPrototypeOf|propertyIsEnumerable|toLocaleString|__defineGetter__|__defineSetter__|__lookupGetter__|__lookupSetter__)"/.test(
                JSON.stringify(v),
              ),
          ),
        fc.constantFrom("4", "3"),
        async (v, zodVersion) => {
          const r = await accepts(JSON.stringify(v), { zodVersion });
          if (!r.success) throw new Error(`${JSON.stringify(v)}\n${JSON.stringify(r.error)}`);
          return true;
        },
      ),
      { numRuns: 150 },
    );
  });

  it("rejects data that breaks the schema", async () => {
    const o = await out({ text: '{"email":"a@b.co","n":1}', strict: true });
    const s = load(o.result, "Root", "4");
    expect(s.safeParse({ email: "not-an-email", n: 1 }).success).toBe(false);
    expect(s.safeParse({ email: "a@b.co", n: 1, extra: 1 }).success).toBe(false);
    expect(s.safeParse({ email: "a@b.co" }).success).toBe(false);
  });

  it("formats off gives plain strings", async () => {
    expect((await out({ text: '{"e":"a@b.co"}', formats: false })).result).toContain("e: z.string(),");
  });

  it("a __proto__ key becomes a real schema property", async () => {
    const o = await out({ text: '{"__proto__": 1, "a": 2}' });
    expect(o.result).toContain('["__proto__"]: z.number(),');
    expect(load(o.result, "Root", "4").safeParse(JSON.parse('{"__proto__": 1, "a": 2}')).success).toBe(true);
  });

  it("quotes non-identifier keys", async () => {
    expect((await out({ text: '{"content-type":"x"}' })).result).toContain('"content-type": z.string(),');
  });
});
