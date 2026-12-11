import { PDFDocument } from "pdf-lib";
import { describe, expect, it } from "vitest";
import { createFixedContext } from "../../context";
import { SAMPLE_PDF_INVOICE, SAMPLE_PDF_REPORT, SAMPLE_PNG } from "../../lib/pdf-samples";
import { runTool } from "../../run";
import tool from "./index";

type Out = { pages: number; files: { name: string; base64: string; bytes: number }[] };
const run = (input: unknown) => runTool(tool, input, createFixedContext());

describe("pdf-merge", () => {
  it("produces a real PDF with pages in the given order", async () => {
    const r = await run({ files: [SAMPLE_PDF_INVOICE, SAMPLE_PDF_REPORT] });
    if (!r.ok) throw new Error(r.error.message);
    const o = r.output as Out;
    const doc = await PDFDocument.load(Buffer.from(o.files[0]?.base64 ?? "", "base64"));
    expect(doc.getPageCount()).toBe(5);
    // Invoice pages are US Letter (612pt wide), report pages A4 (595.28pt).
    expect(doc.getPages().map((p) => Math.round(p.getWidth()))).toEqual([612, 612, 595, 595, 595]);
    expect(o.files[0]?.bytes).toBe(Buffer.from(o.files[0]?.base64 ?? "", "base64").length);
  });

  it("is deterministic", async () => {
    const a = await run({ files: [SAMPLE_PDF_REPORT, SAMPLE_PDF_INVOICE] });
    const b = await run({ files: [SAMPLE_PDF_REPORT, SAMPLE_PDF_INVOICE] });
    expect(a.ok && b.ok && (a.output as Out).files[0]?.base64 === (b.output as Out).files[0]?.base64).toBe(true);
  });

  it("needs at least two files, with a hint", async () => {
    const r = await run({ files: [SAMPLE_PDF_REPORT] });
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.error.hint).toBeTruthy();
  });

  it("names the input that isn't a PDF", async () => {
    const r = await run({ files: [SAMPLE_PDF_REPORT, SAMPLE_PNG] });
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.error.message).toContain("PDF #2");
  });

  it("rejects broken base64", async () => {
    const r = await run({ files: [SAMPLE_PDF_REPORT, "not base64!!"] });
    expect(r.ok).toBe(false);
  });

  it("sanitises the output name", async () => {
    const r = await run({ files: [SAMPLE_PDF_REPORT, SAMPLE_PDF_INVOICE], outputName: "../../etc/passwd" });
    if (!r.ok) throw new Error(r.error.message);
    expect((r.output as Out).files[0]?.name).toBe("passwd.pdf");
  });
});
