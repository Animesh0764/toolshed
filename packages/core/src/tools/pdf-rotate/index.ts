import { z } from "zod";
import { defineTool } from "../../define";
import { makeFile, outputFile } from "../../lib/files";
import { baseName, loadPdf, PDF_ACCEPT, pageLabel, parsePages, pdfLib, savePdf } from "../../lib/pdf";
import { SAMPLE_PDF_INVOICE, SAMPLE_PDF_REPORT } from "../../lib/pdf-samples";

type Out = { rotated: number; pages: { page: number; rotation: number }[] };

export default defineTool({
  id: "pdf-rotate",
  name: "Rotate PDF Pages",
  short: "Rotate all or some pages of a PDF by 90, 180 or 270 degrees, without uploading it.",
  category: "files",
  keywords: [
    "rotate pdf",
    "rotate pdf pages",
    "turn pdf sideways",
    "fix upside down pdf",
    "pdf rotation",
    "rotate pdf permanently",
    "landscape pdf",
  ],
  aliases: ["rotate-pdf", "pdfrotate"],
  runtime: "pure",
  sensitive: true,
  heavy: true,
  input: z.object({
    file: z
      .string()
      .describe("The PDF to rotate (base64 content; the CLI takes a file path)")
      .meta({ widget: "file", accept: PDF_ACCEPT, label: "PDF file" }),
    angle: z.enum(["90", "180", "270"]).default("90").describe("Clockwise rotation; 270 turns pages counter-clockwise"),
    pages: z.string().default("all").describe('Pages to rotate: "all", "1, 3-5", "even", "odd"'),
    outputName: z.string().default("rotated").describe("Name of the output file, without .pdf"),
  }),
  output: z.object({
    summary: z.string(),
    rotated: z.number().int().describe("Pages rotated"),
    pages: z.array(z.object({ page: z.number().int(), rotation: z.number().int() })).describe("Final rotation of each page"),
    files: z.array(outputFile).describe("The rotated PDF"),
  }),
  primary: "file",
  async run({ file, angle, pages, outputName }) {
    const { degrees } = await pdfLib();
    const doc = await loadPdf(file);
    const all = doc.getPages();
    const selected = new Set(parsePages(pages, all.length));
    for (const i of selected) {
      const page = all[i];
      if (!page) continue;
      // Normalise odd stored values (-90, 450) to 0/90/180/270.
      const now = (((page.getRotation().angle + Number(angle)) % 360) + 360) % 360;
      page.setRotation(degrees(now));
    }
    const bytes = await savePdf(doc);
    return {
      summary: `Rotated ${pageLabel(selected.size)} of ${all.length} by ${angle}° clockwise.`,
      rotated: selected.size,
      pages: all.map((p, i) => ({ page: i + 1, rotation: ((p.getRotation().angle % 360) + 360) % 360 })),
      files: [makeFile(`${baseName(outputName, "rotated")}.pdf`, "application/pdf", bytes)],
    };
  },
  examples: [
    {
      name: "Turn every page 90° clockwise",
      input: { file: SAMPLE_PDF_INVOICE, angle: "90", pages: "all" },
      expect: (o: unknown) => (o as Out).rotated === 2 && (o as Out).pages.every((p) => p.rotation === 90),
    },
    {
      name: "Flip page 2 upside down",
      input: { file: SAMPLE_PDF_REPORT, angle: "180", pages: "2" },
      expect: (o: unknown) => (o as Out).pages.map((p) => p.rotation).join() === "0,180,0",
    },
  ],
  related: ["pdf-organize", "pdf-split", "pdf-merge", "pdf-info"],
  seo: {
    title: "Rotate PDF pages and save, without uploading",
    description:
      "Rotate every page or selected pages of a PDF by 90, 180 or 270 degrees and save it. Runs in your browser, so the file never leaves your device.",
    intro:
      "Fix a sideways scan or an upside-down page: choose the PDF, pick the angle and the pages, and download the corrected file. Nothing is uploaded.",
    body: `## How rotation works in a PDF

Every PDF page can carry a \`/Rotate\` value, a multiple of 90 degrees, that tells viewers how to turn the page when they display or print it. This tool changes that value. The page content itself is not redrawn, so the rotation is lossless: text stays selectable and images keep their quality, and the file size barely changes.

Rotation is added to whatever rotation the page already has. Rotating a page that is already at 90° by another 90° leaves it at 180°. The output lists the final rotation of every page so you can check the result before opening it.

Viewers that let you rotate the view (most browsers and Preview) usually don't save the change, or save it only to their own settings. Writing \`/Rotate\` into the file makes the rotation stick everywhere: other viewers, printers, e-signature services and upload forms.

## Choosing pages

Leave pages as \`all\`, or list pages and ranges: \`1, 3-5\`, \`8-last\`, \`even\` or \`odd\`. Page numbers start at 1. Angles are clockwise; choose 270 to turn pages counter-clockwise.

A common case: a double-sided scan where every second page came out upside down. Rotate \`even\` by 180 degrees.

## Privacy

The PDF is processed by [pdf-lib](https://pdf-lib.js.org/) inside a Web Worker in your browser. There is no upload, no account and no watermark, and the page makes no network requests while you use it; the request counter under the tool shows that.

## CLI and MCP

\`\`\`sh
npx toolshed-cli pdf-rotate scan.pdf --angle 180 --pages even
\`\`\`

The CLI writes \`rotated.pdf\` (or your \`--output-name\`) to the current directory. Through MCP, the file is written to a temporary folder and its path is returned.

Password-protected PDFs can't be rotated, because pdf-lib can't decrypt them. To change page order or remove pages as well, use the [page organizer](/tools/pdf-organize/).`,
    faq: [
      {
        q: "Does rotating reduce quality?",
        a: "No. Only the page's /Rotate value changes; the content isn't re-rendered or re-compressed.",
      },
      {
        q: "Why does my viewer show the rotation but the file is unchanged?",
        a: "Many viewers rotate only the view. This tool writes the rotation into the PDF, so it shows the same way in every viewer and when printed.",
      },
      {
        q: "Can I rotate just one page?",
        a: 'Yes. Put its number in Pages, for example "2", or a list such as "1, 4-6".',
      },
      {
        q: "Is the file uploaded?",
        a: "No. Everything runs in your browser; nothing is sent to a server or stored.",
      },
    ],
  },
  references: [{ label: "ISO 32000-2 (PDF 2.0): page objects and /Rotate", url: "https://www.pdfa.org/resource/iso-32000-2/" }],
  since: "2026-12-11",
});
