import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { createFixedContext } from "../../context";
import { runTool } from "../../run";
import { typecheck } from "../../test-utils/typecheck";
import tool from "./index";

const run = (input: Record<string, unknown>) => runTool(tool, input, createFixedContext());
const out = async (input: Record<string, unknown>) => {
  const r = await run(input);
  if (!r.ok) throw new Error(r.error.message);
  return r.output as { result: string; warnings: string[] };
};

/** The generated types must accept the sample they came from. */
async function accepts(json: string, rootName = "Root") {
  const o = await out({ text: json, rootName });
  const value = JSON.parse(json);
  const target = Array.isArray(value) && o.result.includes(`type ${rootName}List`) ? `${rootName}List` : rootName;
  return typecheck(`${o.result}\nconst sample: ${target} = ${json};\nexport { sample };`);
}

describe("json-to-typescript", () => {
  it("rejects empty input with a hint", async () => {
    const r = await run({ text: "" });
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.error.hint).toBeTruthy();
  });

  it("generated types accept every sample (strict tsc)", async () => {
    expect(await accepts('{"a":1,"b":[{"c":"x"},{"c":"y","d":true}],"e":null,"f":{"g":[[1,2],[3]]}}')).toEqual([]);
    expect(await accepts('[{"id":1,"v":"a"},{"id":2,"v":3},{"id":3}]')).toEqual([]);
    expect(await accepts('{"content-type":"x","1st":2,"ok_key":3}')).toEqual([]);
  });

  it("property: tsc accepts the sample for random JSON objects", { timeout: 60_000 }, async () => {
    await fc.assert(
      fc.asyncProperty(fc.jsonValue({ maxDepth: 3 }), async (obj) => {
        const errs = await accepts(JSON.stringify(obj));
        if (errs.length) throw new Error(`${JSON.stringify(obj)}\n${errs.join("\n")}`);
        return true;
      }),
      { numRuns: 40 },
    );
  });

  it("dedupes identical shapes and singularizes array names", async () => {
    const o = await out({
      text: '{"billing":{"line1":"a","city":"b"},"shipping":{"line1":"c","city":"d"},"addresses":[{"line1":"e","city":"f"}],"categories":[{"id":1}]}',
    });
    expect(o.result.match(/interface Billing /g)).toHaveLength(1);
    expect(o.result).toContain("shipping: Billing;");
    expect(o.result).toContain("addresses: Billing[];");
    expect(o.result).toContain("interface Category {");
  });

  it("NDJSON samples are merged", async () => {
    const o = await out({ text: '{"a":1,"b":"x"}\n{"a":2}\n{"a":3,"b":null}' });
    expect(o.result).toContain("b?: string | null;");
  });

  it("type style, readonly, no export, primitive roots", async () => {
    expect((await out({ text: '{"a":1}', style: "type", readonly: true, exported: false })).result).toBe(
      "type Root = {\n  readonly a: number;\n};",
    );
    expect((await out({ text: "[1, 2.5]" })).result).toBe("export type Root = number[];");
    expect((await out({ text: '"x"' })).result).toBe("export type Root = string;");
  });

  it("reports a parse error position", async () => {
    const r = await run({ text: '{"a": 1,\n "b": }' });
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.error.line).toBe(2);
  });
});
