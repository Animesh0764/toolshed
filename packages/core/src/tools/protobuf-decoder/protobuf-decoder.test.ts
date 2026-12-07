import fc from "fast-check";
import protobuf from "protobufjs";
import { describe, expect, it } from "vitest";
import { createFixedContext } from "../../context";
import { runTool } from "../../run";
import tool from "./index";

type Out = { json: string; tree: string; warnings: string[]; summary: string };
const run = (input: Record<string, unknown>) => runTool(tool, input, createFixedContext());
const out = async (input: Record<string, unknown>) => {
  const r = await run(input);
  if (!r.ok) throw new Error(`${r.error.code}: ${r.error.message}`);
  return r.output as Out;
};
const hex = (b: Uint8Array) => Array.from(b, (x) => x.toString(16).padStart(2, "0")).join("");

const PROTO = `syntax = "proto3";
package t;
message M {
  int32 i32 = 1;
  int64 i64 = 2;
  uint32 u32 = 3;
  sint32 s32 = 4;
  sint64 s64 = 5;
  bool flag = 6;
  double d = 7;
  float f = 8;
  fixed32 fx32 = 9;
  sfixed64 sfx64 = 10;
  string name = 11;
  bytes blob = 12;
  repeated int32 nums = 13;
  Inner inner = 14;
  map<string, int32> counts = 15;
  oneof choice { string a = 16; int32 b = 17; }
}
message Inner { string label = 1; repeated Inner children = 2; }`;
const root = protobuf.parse(PROTO).root;
const M = root.lookupType("t.M");

describe("protobuf-decoder", () => {
  it("rejects empty and malformed input with hints", async () => {
    for (const input of [
      { data: "" },
      { data: "zz!" },
      { data: "08" },
      { data: "0a 05 61" },
      { data: "0b" },
      { data: "08 01", proto: "message {" },
      { data: "08 01", proto: PROTO, messageType: "Nope" },
    ]) {
      const r = await run(input);
      expect(r.ok, JSON.stringify(input)).toBe(false);
      if (!r.ok) expect(r.error.hint).toBeTruthy();
    }
  });

  it("never echoes input bytes in errors", async () => {
    const r = await run({ data: "0a 10 73 65 63 72 65 74" });
    expect(r.ok).toBe(false);
    expect(JSON.stringify(r)).not.toMatch(/secret|73 65 63/);
  });

  it("round trip: anything protobufjs encodes decodes to the same object (typed) and the same field numbers (raw)", async () => {
    const inner: fc.Arbitrary<Record<string, unknown>> = fc.letrec((tie) => ({
      node: fc.record(
        { label: fc.string({ maxLength: 8 }), children: fc.array(tie("node"), { maxLength: 2, depthIdentifier: "d" }) },
        { requiredKeys: [] },
      ),
    })).node as fc.Arbitrary<Record<string, unknown>>;
    const msg = fc.record(
      {
        i32: fc.integer(),
        i64: fc.bigInt({ min: -(2n ** 63n), max: 2n ** 63n - 1n }).map(String),
        u32: fc.nat({ max: 2 ** 32 - 1 }),
        s32: fc.integer(),
        s64: fc.bigInt({ min: -(2n ** 63n), max: 2n ** 63n - 1n }).map(String),
        flag: fc.boolean(),
        d: fc.double({ noNaN: true, noDefaultInfinity: true }),
        fx32: fc.nat({ max: 2 ** 32 - 1 }),
        name: fc.string(),
        nums: fc.array(fc.integer(), { maxLength: 5 }),
        inner,
        counts: fc.dictionary(fc.string({ minLength: 1, maxLength: 4 }), fc.integer(), { maxKeys: 3 }),
        a: fc.string({ minLength: 1 }),
      },
      { requiredKeys: [] },
    );
    await fc.assert(
      fc.asyncProperty(msg, async (obj) => {
        const bytes = M.encode(M.fromObject(obj)).finish();
        if (!bytes.length) return;
        const expected = M.toObject(M.decode(bytes), {
          longs: String,
          enums: String,
          bytes: String,
          defaults: false,
          arrays: false,
          oneofs: true,
        });
        const typed = await out({ data: hex(bytes), proto: PROTO });
        expect(JSON.parse(typed.json)).toEqual(JSON.parse(JSON.stringify(expected)));
        const raw = await out({ data: hex(bytes) });
        const numbers = new Set(Object.keys(JSON.parse(raw.json)).map(Number));
        // Fields on the wire = fields protobufjs decoded (proto3 omits defaults); "choice" is the virtual oneof key.
        const present = new Set(Object.keys(expected).flatMap((k) => (M.fields[k] ? [M.fields[k].id] : [])));
        expect(numbers).toEqual(present);
      }),
      { numRuns: 150 },
    );
  });

  it("raw interpretations: ZigZag, negative int32, bool, float, packed", async () => {
    const o = await out({ data: "08 03 10 ff ff ff ff ff ff ff ff ff 01 18 01 25 00 00 80 3f 2a 03 01 02 03" });
    expect(o.tree).toBe(
      "1 [varint] 3  (sint -2)\n2 [varint] 18446744073709551615  (int -1, sint -9223372036854775808)\n3 [varint] 1  (sint -1, bool true)\n4 [i32] float 1, fixed32 1065353216\n5 [len] bytes 01 02 03  or  packed varints [1, 2, 3]",
    );
  });

  it("input formats: base64url, escapes, 0x prefix, colons", async () => {
    const forms = ["CJYB", "CJYB==", "\\x08\\x96\\x01", "0x089601", "08:96:01"];
    for (const data of forms) expect(JSON.parse((await out({ data })).json), data).toEqual({ 1: 150 });
  });

  it("gRPC frames: detected, multiple, forced, compressed", async () => {
    const m = hex(M.encode(M.fromObject({ name: "hi" })).finish());
    const frame = (h: string) => `00${(h.length / 2).toString(16).padStart(8, "0")}${h}`;
    const one = await out({ data: frame(m), proto: PROTO });
    expect(JSON.parse(one.json)).toEqual({ name: "hi" });
    expect(one.warnings[0]).toMatch(/Stripped 1 gRPC frame/);
    const two = await out({ data: frame(m) + frame(m), proto: PROTO });
    expect(JSON.parse(two.json)).toEqual([{ name: "hi" }, { name: "hi" }]);
    const off = await run({ data: frame(m), grpc: "off" });
    expect(off.ok).toBe(false);
    const comp = await run({ data: `01${frame(m).slice(2)}`, grpc: "on" });
    expect(!comp.ok && comp.error.code).toBe("compressed");
  });

  it("reports field numbers missing from the schema, and the default type choice", async () => {
    const o = await out({ data: "08 01 a2 06 02 68 69", proto: PROTO });
    expect(o.warnings.join("\n")).toMatch(/Field number 100 isn't in t\.M/);
    expect(o.warnings.join("\n")).toMatch(/Decoded as t\.M, the first message/);
    const inner = await out({ data: "0a 02 68 69", proto: PROTO, messageType: "Inner" });
    expect(JSON.parse(inner.json)).toEqual({ label: "hi" });
  });
});
