import { describe, expect, it } from "vitest";
import { createFixedContext } from "../../context";
import { SAMPLE_PDF_REPORT } from "../../lib/pdf-samples";
import { runTool } from "../../run";
import tool from "./index";

const run = (input: Record<string, unknown>) => runTool(tool, { file: SAMPLE_PDF_REPORT, ...input }, createFixedContext());

describe("pdf-watermark", () => {
  it("draws the text into the page content", async () => {
    const r = await run({ text: "SECRET", pages: "2" });
    if (!r.ok) throw new Error(r.error.message);
    const o = r.output as { watermarked: number; files: { base64: string }[] };
    expect(o.watermarked).toBe(1);
    expect(o.files[0]?.base64.length).toBeGreaterThan(SAMPLE_PDF_REPORT.length);
  });

  it("rejects text the standard font can't encode", async () => {
    const r = await run({ text: "गोपनीय" });
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.error.message).toMatch(/characters/);
  });

  it("rejects a bad colour and empty text", async () => {
    expect((await run({ color: "grey" })).ok).toBe(false);
    expect((await run({ text: "  " })).ok).toBe(false);
  });
});
