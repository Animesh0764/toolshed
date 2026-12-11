import { z } from "zod";
import { defineTool } from "../../define";
import { ToolError } from "../../errors";
import { makeFile, outputFile } from "../../lib/files";
import { baseName, loadPdf, PDF_ACCEPT, pageLabel, parsePages, pdfLib, savePdf } from "../../lib/pdf";
import { SAMPLE_PDF_INVOICE, SAMPLE_PDF_REPORT } from "../../lib/pdf-samples";

type Out = { watermarked: number; files: { name: string; bytes: number }[] };

function hexColor(hex: string): [number, number, number] {
  const m = /^#?([0-9a-f]{3}|[0-9a-f]{6})$/i.exec(hex.trim());
  if (!m) throw new ToolError("bad_color", `"${hex}" isn't a hex colour.`, { hint: "Use a value like #808080 or #c00." });
  const h = (m[1] as string).length === 3 ? [...(m[1] as string)].map((c) => c + c).join("") : (m[1] as string);
  return [0, 2, 4].map((i) => Number.parseInt(h.slice(i, i + 2), 16) / 255) as [number, number, number];
}

export default defineTool({
  id: "pdf-watermark",
  name: "Add a Watermark to a PDF",
  short: "Stamp text such as CONFIDENTIAL or DRAFT across PDF pages, without uploading the file.",
  category: "files",
  keywords: [
    "watermark pdf",
    "add watermark to pdf",
    "pdf confidential stamp",
    "draft watermark pdf",
    "stamp pdf",
    "pdf text overlay",
    "watermark pdf offline",
  ],
  aliases: ["watermark-pdf", "pdf-stamp"],
  runtime: "pure",
  sensitive: true,
  heavy: true,
  input: z.object({
    file: z
      .string()
      .describe("The PDF to watermark (base64 content; the CLI takes a file path)")
      .meta({ widget: "file", accept: PDF_ACCEPT, label: "PDF file" }),
    text: z.string().default("CONFIDENTIAL").describe("Watermark text (Latin characters)").meta({ widget: "text" }),
    layout: z.enum(["center", "tiled"]).default("center").describe("One large stamp per page, or repeated across it"),
    fontSize: z.number().min(6).max(300).default(60).describe("Font size in points"),
    angle: z.number().min(-90).max(90).default(45).describe("Rotation in degrees, counter-clockwise"),
    opacity: z.number().min(0.05).max(1).default(0.2).describe("Opacity from 0.05 (faint) to 1 (solid)"),
    color: z.string().default("#808080").describe("Text colour as hex").meta({ widget: "text" }),
    pages: z.string().default("all").describe('Pages to stamp: "all", "1, 3-5", "even", "odd"'),
    outputName: z.string().default("watermarked").describe("Name of the output file, without .pdf"),
  }),
  output: z.object({
    summary: z.string(),
    watermarked: z.number().int().describe("Pages stamped"),
    files: z.array(outputFile).describe("The watermarked PDF"),
  }),
  primary: "file",
  async run({ file, text, layout, fontSize, angle, opacity, color, pages, outputName }) {
    const label = text.trim();
    if (!label) throw new ToolError("empty_text", "Watermark text is empty.", { hint: "Type the text to stamp, e.g. DRAFT." });
    const { StandardFonts, degrees, rgb } = await pdfLib();
    const [r, g, b] = hexColor(color);
    const doc = await loadPdf(file);
    const font = await doc.embedFont(StandardFonts.HelveticaBold);
    let width: number;
    try {
      width = font.widthOfTextAtSize(label, fontSize);
    } catch {
      throw new ToolError("unsupported_text", "The watermark uses characters the built-in PDF font can't draw.", {
        hint: "Use Latin letters, digits and common punctuation (the WinAnsi character set).",
      });
    }
    const height = font.heightAtSize(fontSize, { descender: false });
    const rad = (angle * Math.PI) / 180;
    const cos = Math.cos(rad);
    const sin = Math.sin(rad);
    const all = doc.getPages();
    const selected = new Set(parsePages(pages, all.length));
    for (const i of selected) {
      const page = all[i];
      if (!page) continue;
      const { width: pw, height: ph } = page.getSize();
      // Text is drawn from its baseline-left corner; offset so the rotated box is centred on (cx, cy).
      const stamp = (cx: number, cy: number) =>
        page.drawText(label, {
          x: cx - (width / 2) * cos + (height / 2) * sin,
          y: cy - (width / 2) * sin - (height / 2) * cos,
          size: fontSize,
          font,
          color: rgb(r, g, b),
          opacity,
          rotate: degrees(angle),
        });
      if (layout === "center") stamp(pw / 2, ph / 2);
      else {
        const stepX = Math.max(width * Math.abs(cos) + height, fontSize * 2) + fontSize;
        const stepY = Math.max(width * Math.abs(sin) + height, fontSize * 2) + fontSize;
        for (let y = stepY / 2; y < ph + stepY / 2; y += stepY)
          for (let x = stepX / 2; x < pw + stepX / 2; x += stepX) stamp(x, y);
      }
    }
    const bytes = await savePdf(doc);
    return {
      summary: `Stamped "${label}" on ${pageLabel(selected.size)} of ${all.length}.`,
      watermarked: selected.size,
      files: [makeFile(`${baseName(outputName, "watermarked")}.pdf`, "application/pdf", bytes)],
    };
  },
  examples: [
    {
      name: "CONFIDENTIAL across every page",
      input: { file: SAMPLE_PDF_REPORT, text: "CONFIDENTIAL" },
      expect: (o: unknown) => (o as Out).watermarked === 3 && (o as Out).files[0]?.name === "watermarked.pdf",
    },
    {
      name: "Tiled red DRAFT on page 1",
      input: {
        file: SAMPLE_PDF_INVOICE,
        text: "DRAFT",
        layout: "tiled",
        fontSize: 28,
        color: "#c0392b",
        opacity: 0.15,
        pages: "1",
      },
      expect: (o: unknown) => (o as Out).watermarked === 1,
    },
  ],
  related: ["pdf-rotate", "pdf-organize", "pdf-merge", "pdf-info"],
  seo: {
    title: "Add a text watermark to a PDF, without uploading",
    description:
      "Stamp CONFIDENTIAL, DRAFT or any text across PDF pages, centred or tiled, with your own size, angle, colour and opacity. Runs in your browser, nothing uploaded.",
    intro:
      "Type the watermark, pick a layout, size, angle, colour and opacity, and download the stamped PDF. The file is processed on your device and never uploaded.",
    body: `## What the watermark is

The text is drawn on top of each selected page as real PDF text in Helvetica Bold, with the transparency you choose. Because it's vector text, it stays sharp at any zoom and adds only a few hundred bytes per page. The original page content is untouched underneath.

- **Center** puts one large stamp in the middle of each page, rotated by the angle you set (45° gives the classic diagonal).
- **Tiled** repeats the text in a grid across the whole page, which is harder to crop out of a screenshot.

Opacity between 0.1 and 0.25 keeps the page readable; use 1 for a solid stamp. Colours are hex values such as \`#808080\` (grey) or \`#c0392b\` (red).

## What a watermark does and doesn't protect

A visible watermark deters casual sharing and makes the status of a document obvious: DRAFT, CONFIDENTIAL, COPY, or the name of the person it was sent to. It is not access control. Anyone with a PDF editor can remove text that was added on top of a page, and the content underneath is still extractable. For documents that must not leak, combine it with sharing controls you trust, and consider stamping each copy with the recipient's name so a leak can be traced.

## Limits

The built-in PDF fonts cover the WinAnsi character set: Latin letters with accents, digits and common punctuation. Text in other scripts (Hindi, Chinese, Arabic, emoji) is rejected with a clear error rather than drawn as empty boxes. Password-protected PDFs need the password removed first.

## Privacy, CLI and MCP

The PDF is processed by [pdf-lib](https://pdf-lib.js.org/) in a Web Worker in your browser; nothing is uploaded and the page makes no network requests while you use it.

\`\`\`sh
npx toolshed-cli pdf-watermark contract.pdf --text "DRAFT" --layout tiled --opacity 0.15
\`\`\`

The CLI writes the stamped file to the current directory; MCP writes it to a temporary folder and returns its path.`,
    faq: [
      {
        q: "Can the watermark be removed?",
        a: "By someone with a PDF editor, yes: it's text drawn on top of the page. It deters casual sharing and marks document status, but it is not copy protection.",
      },
      {
        q: "Can I use non-Latin text?",
        a: "Not yet. The standard PDF fonts only cover Latin characters (WinAnsi). Other scripts are rejected with an error instead of being drawn as boxes.",
      },
      {
        q: "Does it reduce quality or increase the size much?",
        a: "No. The original page isn't re-rendered, and the watermark is vector text that adds only a little to the file size.",
      },
      {
        q: "Is the PDF uploaded?",
        a: "No. It is processed in your browser and never leaves your device.",
      },
    ],
  },
  references: [{ label: "pdf-lib documentation", url: "https://pdf-lib.js.org/" }],
  since: "2026-12-11",
});
