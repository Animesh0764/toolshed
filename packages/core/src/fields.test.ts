import { describe, expect, it } from "vitest";
import { z } from "zod";
import { fieldsOf, isSecretField } from "./fields";

describe("isSecretField", () => {
  const f = (name: string, secret?: boolean) =>
    ({ name, kind: "string", required: true, meta: { secret } }) as Parameters<typeof isSecretField>[0];
  it.each([
    ["key", true],
    ["apiKey", true],
    ["token", true],
    ["secret", true],
    ["webhookSecret", true],
    ["password", true],
    ["keyFormat", false],
    ["tokenType", false],
    ["clockSkewSec", false],
    ["text", false],
  ])("%s → %s", (name, expected) => expect(isSecretField(f(name as string))).toBe(expected));
  it("respects .meta({ secret: true })", () => expect(isSecretField(f("pem", true))).toBe(true));
});

describe("fieldsOf", () => {
  it("unwraps defaults/optionals and reads describe + meta", () => {
    const fields = fieldsOf(
      z.object({
        a: z.string().describe("A").meta({ widget: "code" }),
        b: z.enum(["x", "y"]).default("y").describe("B"),
        c: z.array(z.string()).default([]).describe("C"),
        d: z.number().int().min(1).max(9).optional().describe("D"),
      }),
    );
    expect(fields.map((x) => [x.name, x.kind, x.required, x.default])).toEqual([
      ["a", "string", true, undefined],
      ["b", "enum", false, "y"],
      ["c", "string-array", false, []],
      ["d", "number", false, undefined],
    ]);
    expect(fields[0]?.meta.widget).toBe("code");
    expect(fields[3]).toMatchObject({ min: 1, max: 9, integer: true });
  });
});
