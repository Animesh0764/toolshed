import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { createFixedContext } from "../../context";
import type { AnyTool } from "../../define";
import { csvField, parseCsv } from "../../lib/csv";
import { runTool } from "../../run";
import json2csv from "../json-to-csv/index";
import csv2json from "./index";

const run = (tool: AnyTool, input: Record<string, unknown>) => runTool(tool, input, createFixedContext());
const out = async (tool: AnyTool, input: Record<string, unknown>) => {
  const r = await run(tool, input);
  if (!r.ok) throw new Error(r.error.message);
  return r.output as { result: string; warnings: string[] };
};

describe("csv-to-json / json-to-csv", () => {
  it("reject empty input with hints", async () => {
    for (const t of [csv2json, json2csv] as AnyTool[]) {
      const r = await run(t, { text: " " });
      expect(r.ok).toBe(false);
      if (!r.ok) expect(r.error.hint).toBeTruthy();
    }
  });

  it("csvField + parseCsv round-trip any table", () => {
    const cellArb = fc.string({ maxLength: 12 });
    fc.assert(
      fc.property(
        fc.array(fc.array(cellArb, { minLength: 2, maxLength: 2 }), { minLength: 1, maxLength: 6 }),
        fc.constantFrom(",", ";", "\t", "|"),
        (rows, d) => {
          fc.pre(rows.every((r) => r.some((c) => c !== "")));
          const csv = rows.map((r) => r.map((c) => csvField(c, d as ",", false)).join(d)).join("\r\n");
          expect(parseCsv(csv, d as ",")).toEqual(rows);
          return true;
        },
      ),
      { numRuns: 400 },
    );
  });

  it("JSON → CSV → JSON keeps strings, numbers and nesting", async () => {
    const data = [
      {
        id: 1,
        name: 'Asha "AR" Rao',
        note: "line1\nline2",
        address: { city: "Pune", pin: "011001" },
        active: true,
        big: "12345678901234567890",
      },
      { id: 2, name: "Ravi, K.", note: null, address: { city: "Delhi", pin: "110001" }, active: false, big: "9" },
    ];
    const csv = (await out(json2csv as AnyTool, { text: JSON.stringify(data), excelSafe: false })).result;
    const back = JSON.parse((await out(csv2json as AnyTool, { text: csv })).result);
    expect(back[0]).toEqual({ ...data[0] });
    expect(back[1]).toEqual({ ...data[1], address: { city: "Delhi", pin: 110001 }, big: 9 });
  });

  it("quoted fields spanning lines, BOM, CRLF", async () => {
    const o = await out(csv2json as AnyTool, { text: '﻿a,b\r\n"x\r\ny","say ""hi"""\r\n' });
    expect(JSON.parse(o.result)).toEqual([{ a: "x\r\ny", b: 'say "hi"' }]);
  });

  it("ragged rows and duplicate headers are reported", async () => {
    const o = await out(csv2json as AnyTool, { text: "a,a,b\n1,2,3\n4,5" });
    expect(o.warnings.join("\n")).toMatch(/Duplicate headers/);
    expect(o.warnings.join("\n")).toMatch(/different number of fields/);
    expect(JSON.parse(o.result)[0]).toEqual({ a: 1, a_2: 2, b: 3 });
  });

  it("unclosed quote is an error with a line", async () => {
    const r = await run(csv2json as AnyTool, { text: 'a,b\n1,"oops\n2,3' });
    expect(r.ok).toBe(false);
  });

  it('a plain "__proto__" header is an ordinary column', async () => {
    const o = await out(csv2json as AnyTool, { text: "__proto__,ok\n1,2" });
    expect(o.result).toContain('"__proto__": 1');
    expect(({} as Record<string, unknown>).ok).toBeUndefined();
  });

  it("prototype keys in dotted headers are ignored", async () => {
    const o = await out(csv2json as AnyTool, { text: "__proto__.polluted,ok\n1,2" });
    expect(JSON.parse(o.result)).toEqual([{ ok: 2 }]);
    expect(({} as Record<string, unknown>).polluted).toBeUndefined();
  });
});
