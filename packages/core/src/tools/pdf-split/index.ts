import { z } from "zod";
import { defineTool } from "../../define";
import { ToolError } from "../../errors";
import { formatBytes, makeFile, outputFile } from "../../lib/files";
import { baseName, loadPdf, newPdf, PDF_ACCEPT, pageLabel, parsePages, savePdf } from "../../lib/pdf";
import { SAMPLE_PDF_INVOICE, SAMPLE_PDF_REPORT } from "../../lib/pdf-samples";

type Out = { parts: { file: string; pages: string }[]; files: { name: string }[] };

/** Contiguous 1-based runs for display: [0,1,2,4] → "1-3, 5". */
function describe(idx: number[]): string {
  const parts: string[] = [];
  let i = 0;
  while (i < idx.length) {
    let j = i;
    while (j + 1 < idx.length && (idx[j + 1] as number) === (idx[j] as number) + 1) j++;
    parts.push(i === j ? `${(idx[i] as number) + 1}` : `${(idx[i] as number) + 1}-${(idx[j] as number) + 1}`);
    i = j + 1;
  }
  return parts.join(", ");
}

export default defineTool({
  id: "pdf-split",
  name: "Split PDF",
  short: "Split a PDF into single pages, page ranges or equal chunks, without uploading it.",
  category: "files",
  keywords: [
    "split pdf",
    "extract pages from pdf",
    "separate pdf pages",
    "pdf splitter",
    "split pdf by pages",
    "pdf to single pages",
    "cut pdf",
  ],
  aliases: ["split-pdf", "pdfsplit"],
  runtime: "pure",
  sensitive: true,
  heavy: true,
  input: z.object({
    file: z
      .string()
      .describe("The PDF to split (base64 content; the CLI takes a file path)")
      .meta({ widget: "file", accept: PDF_ACCEPT, label: "PDF file" }),
    mode: z
      .enum(["ranges", "every-page", "chunks"])
      .default("ranges")
      .describe("ranges: one file per range you list · every-page: one file per page · chunks: every N pages"),
    ranges: z
      .string()
      .default("1-2, 3-last")
      .describe('Ranges, one output file each, e.g. "1-3, 4, 5-last"')
      .meta({ showWhen: { mode: ["ranges"] } }),
    chunkSize: z
      .number()
      .int()
      .min(1)
      .default(2)
      .describe("Pages per file")
      .meta({ showWhen: { mode: ["chunks"] } }),
    outputName: z.string().default("document").describe("Base name for the output files, without .pdf"),
  }),
  output: z.object({
    summary: z.string(),
    pageCount: z.number().int().describe("Pages in the input"),
    parts: z.array(z.object({ file: z.string(), pages: z.string() })).describe("Which pages went into each file"),
    files: z.array(outputFile).describe("The split PDFs"),
  }),
  primary: "file",
  async run({ file, mode, ranges, chunkSize, outputName }) {
    const src = await loadPdf(file);
    const count = src.getPageCount();
    let groups: number[][];
    if (mode === "every-page") groups = src.getPageIndices().map((i) => [i]);
    else if (mode === "chunks") {
      groups = [];
      for (let i = 0; i < count; i += chunkSize)
        groups.push(Array.from({ length: Math.min(chunkSize, count - i) }, (_, k) => i + k));
    } else {
      const list = ranges
        .split(",")
        .map((r) => r.trim())
        .filter(Boolean);
      if (!list.length) throw new ToolError("bad_pages", "No ranges given.", { hint: 'List ranges such as "1-3, 4, 5-last".' });
      groups = list.map((r) => parsePages(r, count));
    }
    if (groups.length > 500)
      throw new ToolError("too_many_files", `That would create ${groups.length} files.`, {
        hint: "Use larger chunks or fewer ranges (up to 500 files).",
      });
    const base = baseName(outputName, "document");
    const width = String(groups.length).length;
    const files = [];
    const parts = [];
    for (let g = 0; g < groups.length; g++) {
      const idx = groups[g] as number[];
      const doc = await newPdf();
      for (const p of await doc.copyPages(src, idx)) doc.addPage(p);
      const name = `${base}-${String(g + 1).padStart(width, "0")}.pdf`;
      files.push(makeFile(name, "application/pdf", await savePdf(doc)));
      parts.push({ file: name, pages: describe(idx) });
    }
    const total = files.reduce((n, f) => n + f.bytes, 0);
    return {
      summary: `Split ${pageLabel(count)} into ${files.length} file${files.length === 1 ? "" : "s"} (${formatBytes(total)} in total).`,
      pageCount: count,
      parts,
      files,
    };
  },
  examples: [
    {
      name: "Pages 1-2 and 3 into two files",
      input: { file: SAMPLE_PDF_REPORT, mode: "ranges", ranges: "1-2, 3", outputName: "report" },
      expect: (o: unknown) => {
        const r = o as Out;
        return r.files.length === 2 && r.parts[0]?.pages === "1-2" && r.parts[1]?.file === "report-2.pdf";
      },
    },
    {
      name: "Every page into its own file",
      input: { file: SAMPLE_PDF_INVOICE, mode: "every-page", outputName: "invoice" },
      expect: (o: unknown) => (o as Out).files.map((f) => f.name).join() === "invoice-1.pdf,invoice-2.pdf",
    },
  ],
  related: ["pdf-merge", "pdf-organize", "pdf-rotate", "pdf-info"],
  seo: {
    title: "Split PDF into pages or ranges, without uploading",
    description:
      "Split a PDF into single pages, page ranges or chunks of N pages, in your browser. The file never leaves your device. Also available from the CLI and MCP.",
    intro:
      "Upload nothing: choose a PDF, list the ranges you want (or split every page, or every N pages) and download the parts. Everything runs on your device.",
    body: `## Three ways to split

- **Ranges:** each comma-separated range becomes one file. \`1-3, 4, 5-last\` gives three files: pages 1 to 3, page 4, and page 5 to the end. Ranges may overlap or repeat pages, and a range written backwards (\`5-1\`) reverses the pages inside that file.
- **Every page:** one file per page, numbered \`document-01.pdf\`, \`document-02.pdf\` and so on, zero-padded so they sort correctly.
- **Chunks:** every N pages, for example 10-page parts of a long scan. The last part holds whatever is left.

Page numbers start at 1. You can write \`last\` (or \`end\`) for the final page, leave a range open (\`8-\` means page 8 to the end), and use \`odd\` or \`even\` to pick alternate pages, which helps when a duplex scan came out as one file.

## How it works

The PDF is opened with [pdf-lib](https://pdf-lib.js.org/) in a Web Worker in your browser, and the selected pages are copied into new documents. Pages are copied, not re-rendered, so text stays selectable and images keep their quality. Fonts and images a page uses are copied into each part that needs them, so the parts together can be larger than the original.

No data is sent anywhere: the page makes no network requests after it loads, as the request counter under the tool shows.

## Limits

Password-protected PDFs can't be split, because pdf-lib can't decrypt them; remove the password first. Bookmarks (the outline) and document metadata are not carried into the parts. One run creates at most 500 files.

## Command line and agents

\`\`\`sh
npx toolshed-cli pdf-split scan.pdf --mode chunks --chunk-size 10
npx toolshed-cli pdf-split contract.pdf --ranges "1-2, 3-last" --output-name contract
\`\`\`

The CLI writes the parts into the current directory. Through MCP, the parts are written to a temporary folder and their paths are returned. To keep some pages and drop the rest in a single file, the [page organizer](/tools/pdf-organize/) is simpler; to join files back together, use [Merge PDF](/tools/pdf-merge/).`,
    faq: [
      {
        q: "How do I extract a few pages into one PDF?",
        a: 'Use ranges mode with a single range, such as "4-7", to get one file containing pages 4 to 7. To pick pages that aren\'t next to each other into one file, use the PDF page organizer instead.',
      },
      {
        q: "Is the PDF uploaded?",
        a: "No. It is processed in your browser with pdf-lib. Nothing is sent to a server and nothing is stored.",
      },
      {
        q: "Why are the parts bigger than I expected?",
        a: "Each part gets its own copy of the fonts and images its pages use. A font shared by every page is stored once in the original but once per part after splitting.",
      },
      {
        q: "Can I split by bookmarks or file size?",
        a: "Not yet. Splitting is by page numbers: ranges, every page, or every N pages.",
      },
    ],
  },
  references: [{ label: "pdf-lib documentation", url: "https://pdf-lib.js.org/" }],
  since: "2026-12-11",
});
