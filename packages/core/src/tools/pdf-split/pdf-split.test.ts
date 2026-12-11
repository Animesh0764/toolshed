import { PDFDocument } from "pdf-lib";
import { describe, expect, it } from "vitest";
import { createFixedContext } from "../../context";
import { parsePages } from "../../lib/pdf";
import { SAMPLE_PDF_REPORT } from "../../lib/pdf-samples";
import { runTool } from "../../run";
import tool from "./index";

type Out = { parts: { file: string; pages: string }[]; files: { name: string; base64: string }[] };
const run = async (input: Record<string, unknown>) => {
  const r = await runTool(tool, { file: SAMPLE_PDF_REPORT, ...input }, createFixedContext());
  if (!r.ok) throw new Error(r.error.message);
  return r.output as Out;
};
const pages = async (b64: string) => (await PDFDocument.load(Buffer.from(b64, "base64"))).getPageCount();

describe("parsePages", () => {
  it.each([
    ["all", 5, [0, 1, 2, 3, 4]],
    ["1-3, 5", 5, [0, 1, 2, 4]],
    ["8-", 9, [7, 8]],
    ["last", 4, [3]],
    ["3-1", 3, [2, 1, 0]],
    ["odd", 5, [0, 2, 4]],
    ["even", 5, [1, 3]],
    ["1, 1", 2, [0, 0]],
  ])("%s of %i", (spec, count, want) => expect(parsePages(spec as string, count as number)).toEqual(want));

  it("rejects pages past the end and non-numbers", () => {
    expect(() => parsePages("4", 3)).toThrow(/has 3 pages/);
    expect(() => parsePages("0", 3)).toThrow();
    expect(() => parsePages("x", 3)).toThrow();
  });
});

describe("pdf-split", () => {
  it("chunks every N pages, last part holds the rest", async () => {
    const o = await run({ mode: "chunks", chunkSize: 2 });
    expect(o.parts.map((p) => p.pages)).toEqual(["1-2", "3"]);
    expect(await pages(o.files[0]?.base64 ?? "")).toBe(2);
    expect(await pages(o.files[1]?.base64 ?? "")).toBe(1);
  });

  it("zero-pads names so they sort", async () => {
    const o = await run({ mode: "ranges", ranges: "1,2,3,1,2,3,1,2,3,1" });
    expect(o.files[0]?.name).toBe("document-01.pdf");
    expect(o.files[9]?.name).toBe("document-10.pdf");
  });

  it("errors on a range past the end", async () => {
    const r = await runTool(tool, { file: SAMPLE_PDF_REPORT, ranges: "1-9" }, createFixedContext());
    expect(r.ok).toBe(false);
  });
});
