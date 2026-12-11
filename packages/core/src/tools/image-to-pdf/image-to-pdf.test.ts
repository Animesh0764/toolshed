import { PDFDocument } from "pdf-lib";
import { describe, expect, it } from "vitest";
import { createFixedContext } from "../../context";
import { SAMPLE_JPEG, SAMPLE_PDF_REPORT, SAMPLE_PNG } from "../../lib/pdf-samples";
import { runTool } from "../../run";
import tool from "./index";

const run = (input: Record<string, unknown>) => runTool(tool, input, createFixedContext());
const doc = (o: unknown) =>
  PDFDocument.load(Buffer.from((o as { files: { base64: string }[] }).files[0]?.base64 ?? "", "base64"));

describe("image-to-pdf", () => {
  it("fit: page is the image size plus margins", async () => {
    const r = await run({ images: [SAMPLE_JPEG], margin: 10 });
    if (!r.ok) throw new Error(r.error.message);
    const p = (await doc(r.output)).getPage(0);
    expect([p.getWidth(), p.getHeight()]).toEqual([52, 44]);
  });

  it("auto orientation gives wide images a landscape A4 page", async () => {
    const r = await run({ images: [SAMPLE_JPEG, SAMPLE_PNG], pageSize: "a4" });
    if (!r.ok) throw new Error(r.error.message);
    const pages = (await doc(r.output)).getPages().map((p) => Math.round(p.getWidth()));
    expect(pages).toEqual([842, 595]);
  });

  it("rejects files that aren't JPG or PNG", async () => {
    const r = await run({ images: [SAMPLE_PDF_REPORT] });
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.error.message).toContain("#1");
    expect((await run({ images: [] })).ok).toBe(false);
  });
});
