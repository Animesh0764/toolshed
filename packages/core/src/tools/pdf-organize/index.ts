import { z } from "zod";
import { defineTool } from "../../define";
import { ToolError } from "../../errors";
import { makeFile, outputFile } from "../../lib/files";
import { baseName, loadPdf, newPdf, PDF_ACCEPT, pageLabel, parsePages, savePdf } from "../../lib/pdf";
import { SAMPLE_PDF_INVOICE, SAMPLE_PDF_REPORT } from "../../lib/pdf-samples";

type Out = { pageCount: number; order: number[]; removed: number[] };

export default defineTool({
  id: "pdf-organize",
  name: "PDF Page Organizer",
  short: "Reorder, delete, duplicate or extract PDF pages into a new file, without uploading it.",
  category: "files",
  keywords: [
    "reorder pdf pages",
    "delete pages from pdf",
    "remove pdf pages",
    "rearrange pdf",
    "extract pdf pages",
    "organize pdf",
    "reverse pdf pages",
  ],
  aliases: ["organize-pdf", "pdf-pages", "delete-pdf-pages"],
  runtime: "pure",
  sensitive: true,
  heavy: true,
  input: z.object({
    file: z
      .string()
      .describe("The PDF to rearrange (base64 content; the CLI takes a file path)")
      .meta({ widget: "file", accept: PDF_ACCEPT, label: "PDF file" }),
    order: z
      .string()
      .default("all")
      .describe('New page order; pages not listed are dropped. E.g. "3, 1-2", "last-1" (reverse), "1, 1, 2" (duplicate)'),
    remove: z.string().default("").describe('Pages to delete after ordering, by original number, e.g. "2, 5-6"'),
    outputName: z.string().default("organized").describe("Name of the output file, without .pdf"),
  }),
  output: z.object({
    summary: z.string(),
    pageCount: z.number().int().describe("Pages in the new PDF"),
    order: z.array(z.number().int()).describe("Original page number of each new page, in order"),
    removed: z.array(z.number().int()).describe("Original pages left out"),
    files: z.array(outputFile).describe("The new PDF"),
  }),
  primary: "file",
  async run({ file, order, remove, outputName }) {
    const src = await loadPdf(file);
    const count = src.getPageCount();
    const drop = new Set(remove.trim() ? parsePages(remove, count) : []);
    const idx = parsePages(order, count).filter((i) => !drop.has(i));
    if (!idx.length) throw new ToolError("no_pages_left", "That removes every page.", { hint: "Keep at least one page." });
    const doc = await newPdf();
    for (const p of await doc.copyPages(src, idx)) doc.addPage(p);
    const bytes = await savePdf(doc);
    const kept = new Set(idx);
    const removed = src
      .getPageIndices()
      .filter((i) => !kept.has(i))
      .map((i) => i + 1);
    return {
      summary: `New PDF with ${pageLabel(idx.length)} from the original ${count}${removed.length ? `, ${removed.length} removed` : ""}.`,
      pageCount: idx.length,
      order: idx.map((i) => i + 1),
      removed,
      files: [makeFile(`${baseName(outputName, "organized")}.pdf`, "application/pdf", bytes)],
    };
  },
  examples: [
    {
      name: "Move page 3 to the front",
      input: { file: SAMPLE_PDF_REPORT, order: "3, 1-2" },
      expect: (o: unknown) => (o as Out).order.join() === "3,1,2" && (o as Out).removed.length === 0,
    },
    {
      name: "Delete page 2",
      input: { file: SAMPLE_PDF_REPORT, order: "all", remove: "2" },
      expect: (o: unknown) => (o as Out).order.join() === "1,3" && (o as Out).removed.join() === "2",
    },
    {
      name: "Reverse the pages",
      input: { file: SAMPLE_PDF_INVOICE, order: "last-1" },
      expect: (o: unknown) => (o as Out).order.join() === "2,1",
    },
  ],
  related: ["pdf-split", "pdf-merge", "pdf-rotate", "pdf-info"],
  seo: {
    title: "Reorder, delete and extract PDF pages, no upload",
    description:
      "Rearrange PDF pages, delete pages, duplicate or reverse them, and save a new PDF. Runs in your browser, so the file never leaves your device.",
    intro:
      "Write the page order you want, list any pages to delete, and download the new PDF. It runs on your device, with nothing uploaded.",
    body: `## Two fields do everything

**Order** is the list of pages for the new file, by their original numbers. Pages you don't list are dropped. **Remove** deletes pages by original number after the order is applied, which is handy when you want "everything except page 7".

| You want | Order | Remove |
|---|---|---|
| Delete pages 2 and 5 | \`all\` | \`2, 5\` |
| Keep only pages 4 to 9 | \`4-9\` | |
| Move the last page of a 5-page file to the front | \`last, 1-4\` | |
| Reverse the whole document | \`last-1\` | |
| Duplicate page 1 at the end | \`1-last, 1\` | |
| Interleave a duplex scan (fronts 1-5, backs 10-6) | \`1, 10, 2, 9, 3, 8, 4, 7, 5, 6\` | |
| Odd pages only | \`odd\` | |

Ranges can run backwards (\`9-4\`), \`last\` means the final page, an open range (\`8-\`) runs to the end, and a page can appear more than once. The output lists the original number of every page in the new file, so you can check the order before you download the file.

## How it works

The PDF is opened with [pdf-lib](https://pdf-lib.js.org/) inside a Web Worker, and the chosen pages are copied into a new document in your order. Copying keeps text selectable and images at full quality, and keeps each page's size and rotation. Bookmarks and document metadata from the original are not copied.

Nothing is uploaded. The page makes no network requests while you use it, which the request counter under the tool confirms.

## CLI and MCP

\`\`\`sh
npx toolshed-cli pdf-organize deck.pdf --remove "2, 5"
npx toolshed-cli pdf-organize scan.pdf --order "last-1" --output-name reversed
\`\`\`

The CLI writes the result to the current directory; MCP writes it to a temporary folder and returns the path. Password-protected PDFs need their password removed first. To rotate pages, use [Rotate PDF](/tools/pdf-rotate/); to split one file into many, use [Split PDF](/tools/pdf-split/).`,
    faq: [
      {
        q: "How do I delete a page from a PDF?",
        a: 'Leave Order as "all" and put the page number in Remove, for example "3". You can list several pages and ranges: "3, 7-9".',
      },
      {
        q: "How do I reverse the page order?",
        a: 'Set Order to "last-1". A range written from high to low is copied in reverse.',
      },
      {
        q: "Does it keep links and form fields?",
        a: "Links and annotations on each page are kept. Interactive form fields may lose their behaviour, and bookmarks (the outline) are not copied.",
      },
      {
        q: "Is my file uploaded?",
        a: "No. It is processed in your browser and never sent anywhere.",
      },
    ],
  },
  references: [{ label: "pdf-lib documentation", url: "https://pdf-lib.js.org/" }],
  since: "2026-12-11",
});
