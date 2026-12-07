import { describe, expect, it } from "vitest";
import { createFixedContext } from "../../context";
import { runTool } from "../../run";
import { typecheck } from "../../test-utils/typecheck";
import tool from "./index";
import { SAMPLE_SPEC } from "./sample";

type Out = { result: string; warnings: string[] };
const run = (input: Record<string, unknown>) => runTool(tool, input, createFixedContext());
const out = async (input: Record<string, unknown>) => {
  const r = await run(input);
  if (!r.ok) throw new Error(r.error.message);
  return r.output as Out;
};

describe("openapi-to-ts", () => {
  it("rejects empty input with a hint", async () => {
    const r = await run({ spec: "" });
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.error.hint).toBeTruthy();
  });

  it("generated types compile and accept a valid value, reject an invalid one", { timeout: 60_000 }, async () => {
    const code = (await out({ spec: SAMPLE_SPEC })).result;
    const good = `${code}
const o: Order = { id: "x", status: "paid", items: [{ sku: "A", qty: 1 }], note: null, payment: { method: "upi", vpa: "a@b" } };
const q: GetOrderQueryParams = { expand: ["items"] };
export { o, q };`;
    expect(typecheck(good)).toEqual([]);
    const bad = `${code}\nconst o: Order = { id: "x", status: "lost", items: [] };\nexport { o };`;
    expect(typecheck(bad).join("\n")).toMatch(/"lost"/);
  });

  it("recursive schemas, tuples, const, additionalProperties false, refs to parameters", { timeout: 60_000 }, async () => {
    const spec = {
      openapi: "3.1.0",
      info: { title: "T", version: "1" },
      paths: {
        "/a/{id}": {
          get: {
            parameters: [{ $ref: "#/components/parameters/Id" }],
            responses: { "200": { $ref: "#/components/responses/Tree" }, "204": { description: "none" } },
          },
        },
      },
      components: {
        parameters: { Id: { name: "id", in: "path", required: true, schema: { type: "integer" } } },
        responses: {
          Tree: { description: "t", content: { "application/json": { schema: { $ref: "#/components/schemas/Node" } } } },
        },
        schemas: {
          Node: {
            type: "object",
            required: ["children"],
            properties: {
              children: { type: "array", items: { $ref: "#/components/schemas/Node" } },
              "data-x": { type: "string" },
            },
          },
          Pair: { type: "array", prefixItems: [{ type: "string" }, { type: "number" }] },
          Kind: { const: "fixed" },
          Closed: { type: "object", additionalProperties: false },
          "weird name-2": { type: "boolean" },
        },
      },
    };
    const o = await out({ spec: JSON.stringify(spec) });
    expect(o.result).toContain("export type Pair = [string, number];");
    expect(o.result).toContain('"data-x"?: string;');
    expect(o.result).toContain("export type GetAByIdResponse = Node | void;");
    expect(o.result).toContain("export type WeirdName2 = boolean;");
    expect(typecheck(o.result)).toEqual([]);
  });

  it("errors: Swagger 2, not OpenAPI, bad YAML; warns on external refs", async () => {
    expect((await run({ spec: '{"swagger":"2.0"}' })).ok).toBe(false);
    expect((await run({ spec: "title: nope" })).ok).toBe(false);
    const r = await run({ spec: "openapi: 3.0.0\n  bad: [indent" });
    expect(r.ok).toBe(false);
    const w = await out({
      spec: JSON.stringify({ openapi: "3.0.0", info: {}, components: { schemas: { A: { $ref: "other.yaml#/X" } } } }),
    });
    expect(w.warnings[0]).toMatch(/External \$ref/);
  });
});
