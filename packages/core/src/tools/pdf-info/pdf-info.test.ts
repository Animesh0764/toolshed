import { degrees, PDFDocument } from "pdf-lib";
import { describe, expect, it } from "vitest";
import { createFixedContext } from "../../context";
import { SAMPLE_PNG } from "../../lib/pdf-samples";
import { runTool } from "../../run";
import tool from "./index";

type Out = { title: string | null; author: string | null; created: string | null; pages: { size: string; rotation: number }[] };

describe("pdf-info", () => {
  it("reads metadata and reports rotated pages as displayed", async () => {
    const d = await PDFDocument.create({ updateMetadata: false });
    d.setTitle("Quarterly report");
    d.setAuthor("Finance");
    d.setCreationDate(new Date("2026-01-02T03:04:05Z"));
    d.addPage([595.28, 841.89]).setRotation(degrees(90));
    const b64 = Buffer.from(await d.save()).toString("base64");
    const r = await runTool(tool, { file: b64 }, createFixedContext());
    if (!r.ok) throw new Error(r.error.message);
    const o = r.output as Out;
    expect(o).toMatchObject({ title: "Quarterly report", author: "Finance", created: "2026-01-02T03:04:05.000Z" });
    expect(o.pages[0]).toMatchObject({ size: "A4 landscape", rotation: 90 });
  });

  it("rejects non-PDF input", async () => {
    const r = await runTool(tool, { file: SAMPLE_PNG }, createFixedContext());
    expect(r.ok).toBe(false);
  });
});
