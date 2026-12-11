import { PDFDocument } from "pdf-lib";
import { describe, expect, it } from "vitest";
import { createFixedContext } from "../../context";
import { SAMPLE_PDF_REPORT } from "../../lib/pdf-samples";
import { runTool } from "../../run";
import tool from "./index";

type Out = { pages: { rotation: number }[]; files: { base64: string }[] };
const run = async (file: string, angle: string, pages = "all") => {
  const r = await runTool(tool, { file, angle, pages }, createFixedContext());
  if (!r.ok) throw new Error(r.error.message);
  return r.output as Out;
};

describe("pdf-rotate", () => {
  it("adds to the existing rotation and wraps at 360", async () => {
    const once = await run(SAMPLE_PDF_REPORT, "270", "odd");
    const twice = await run(once.files[0]?.base64 ?? "", "180", "all");
    expect(twice.pages.map((p) => p.rotation)).toEqual([90, 180, 90]);
    const doc = await PDFDocument.load(Buffer.from(twice.files[0]?.base64 ?? "", "base64"));
    expect(doc.getPage(0).getRotation().angle).toBe(90);
  });
});
