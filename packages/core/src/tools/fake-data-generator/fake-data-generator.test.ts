import { Validator } from "@cfworker/json-schema";
import { describe, expect, it } from "vitest";
import { createFixedContext } from "../../context";
import { runTool } from "../../run";
import { checkChar } from "../gstin-validator/index";
import tool from "./index";

type Out = { output: string; warnings: string[] };
const run = (input: Record<string, unknown>) => runTool(tool, input, createFixedContext());
const rows = async (schema: unknown, extra: Record<string, unknown> = {}) => {
  const r = await run({ schema: JSON.stringify(schema), count: 50, ...extra });
  if (!r.ok) throw new Error(r.error.message);
  return { rows: JSON.parse((r.output as Out).output) as Record<string, unknown>[], warnings: (r.output as Out).warnings };
};

describe("fake-data-generator", () => {
  it("rejects empty, invalid JSON and non-object schemas with hints", async () => {
    for (const schema of ["", "{oops", "[1]"]) {
      const r = await run({ schema });
      expect(r.ok).toBe(false);
      if (!r.ok) expect(r.error.hint).toBeTruthy();
    }
  });

  it("same seed, same data; different seed, different data", async () => {
    const a = await run({ count: 3, seed: 7 });
    const b = await run({ count: 3, seed: 7 });
    const c = await run({ count: 3, seed: 8 });
    expect(a.ok && b.ok && a.output).toEqual(b.ok && b.output);
    expect(a.ok && c.ok && (a.output as Out).output !== (c.output as Out).output).toBe(true);
  });

  const SCHEMAS: unknown[] = [
    tool.examples[0]?.input.schema ? JSON.parse(tool.examples[0].input.schema as string) : {},
    {
      $defs: {
        money: { type: "number", minimum: 0.5, maximum: 9.5, multipleOf: 0.5 },
        item: {
          type: "object",
          required: ["sku", "price"],
          properties: { sku: { type: "string" }, price: { $ref: "#/$defs/money" } },
        },
      },
      type: "object",
      required: ["items", "note", "kind", "tags", "score", "when"],
      properties: {
        items: { type: "array", items: { $ref: "#/$defs/item" }, minItems: 2, maxItems: 4 },
        note: { type: ["string", "null"], minLength: 5, maxLength: 12 },
        kind: { oneOf: [{ const: "a" }, { type: "integer", exclusiveMinimum: 0, exclusiveMaximum: 3 }] },
        tags: { type: "array", items: { enum: ["x", "y", "z"] }, uniqueItems: true, maxItems: 3 },
        score: { allOf: [{ type: "integer" }, { minimum: 10, maximum: 20 }] },
        when: { type: "string", format: "date-time" },
        ip: { type: "string", format: "ipv4" },
      },
    },
  ];

  it("every generated record validates against its schema", async () => {
    for (const [i, schema] of SCHEMAS.entries())
      for (const locale of ["en-US", "en-IN"]) {
        const { rows: data } = await rows(schema, { locale, seed: i + 1 });
        const v = new Validator(schema as object, "2020-12", false);
        for (const row of data)
          expect(
            v.validate(row).errors.map((e) => e.error),
            JSON.stringify(row),
          ).toEqual([]);
      }
  });

  it("Indian data: consistent person, valid GSTIN check character, PAN format", async () => {
    const { rows: data } = await rows(
      {
        type: "object",
        required: ["firstName", "lastName", "email", "gstin", "pan", "city", "state", "pincode"],
        properties: Object.fromEntries(
          ["firstName", "lastName", "email", "gstin", "pan", "city", "state", "pincode"].map((k) => [k, { type: "string" }]),
        ),
      },
      { locale: "en-IN" },
    );
    for (const r of data) {
      const g = String(r.gstin);
      expect(g).toMatch(/^\d{2}[A-Z]{5}\d{4}[A-Z][1-9A-Z]Z[0-9A-Z]$/);
      expect(checkChar(g.slice(0, 14))).toBe(g[14]);
      expect(String(r.pan)).toMatch(/^[A-Z]{3}P[A-Z]\d{4}[A-Z]$/);
      expect(String(r.pan)[4]).toBe(String(r.lastName)[0]?.toUpperCase());
      expect(String(r.email).startsWith(`${String(r.firstName).toLowerCase()}.`)).toBe(true);
      expect(String(r.pincode)).toMatch(/^\d{6}$/);
    }
  });

  it("only reserved domains and documentation IPs", async () => {
    const { rows: data } = await rows({
      type: "object",
      required: ["email", "website", "ip"],
      properties: { email: { type: "string" }, website: { type: "string" }, ip: { format: "ipv4" } },
    });
    for (const r of data) {
      expect(String(r.email)).toMatch(/@example\.(com|org|net)$/);
      expect(String(r.website)).toMatch(/^https:\/\/example\.(com|org|net)\//);
      expect(String(r.ip)).toMatch(/^(192\.0\.2|198\.51\.100|203\.0\.113)\./);
    }
  });

  it("warns about unsupported refs and patterns, survives recursion", async () => {
    const { warnings } = await rows(
      {
        type: "object",
        required: ["a", "b", "self"],
        properties: { a: { $ref: "https://x.test/s.json" }, b: { type: "string", pattern: "^[a-z]+$" }, self: { $ref: "#" } },
      },
      { count: 2 },
    );
    expect(warnings.join("\n")).toMatch(/Couldn't resolve \$ref/);
    expect(warnings.join("\n")).toMatch(/pattern isn't used/);
  });
});
