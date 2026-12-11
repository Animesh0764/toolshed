import { z } from "zod";
import { defineTool } from "../../define";
import { ToolError } from "../../errors";
import { formatBytes, makeFile, outputFile } from "../../lib/files";
import { baseName, loadPdf, newPdf, PDF_ACCEPT, pageLabel, savePdf } from "../../lib/pdf";
import { SAMPLE_PDF_INVOICE, SAMPLE_PDF_REPORT } from "../../lib/pdf-samples";

type Out = { pages: number; inputs: { file: number; pages: number }[]; files: { name: string; bytes: number }[] };

export default defineTool({
  id: "pdf-merge",
  name: "Merge PDF Files",
  short: "Combine several PDFs into one, in the order you choose, without uploading them.",
  category: "files",
  keywords: ["merge pdf", "combine pdf", "join pdf files", "pdf merger", "merge pdf offline", "concatenate pdf", "pdf combine"],
  aliases: ["merge-pdf", "pdfmerge"],
  runtime: "pure",
  sensitive: true,
  heavy: true,
  input: z.object({
    files: z
      .array(z.string())
      .describe("PDF files to merge, in order (base64 content; the CLI takes file paths)")
      .meta({ widget: "file", accept: PDF_ACCEPT, label: "PDF files" }),
    outputName: z.string().default("merged").describe("Name of the merged file, without .pdf"),
  }),
  output: z.object({
    summary: z.string(),
    pages: z.number().int().describe("Pages in the merged PDF"),
    inputs: z.array(z.object({ file: z.number().int(), pages: z.number().int() })).describe("Pages taken from each input"),
    files: z.array(outputFile).describe("The merged PDF"),
  }),
  primary: "files",
  async run({ files, outputName }) {
    if (files.length < 2)
      throw new ToolError("too_few_files", files.length ? "Add at least one more PDF to merge." : "No PDFs given.", {
        hint: "Choose two or more PDF files. They are merged in the order listed.",
      });
    const out = await newPdf();
    const inputs: { file: number; pages: number }[] = [];
    for (let i = 0; i < files.length; i++) {
      const src = await loadPdf(files[i] as string, `PDF #${i + 1}`);
      const pages = await out.copyPages(src, src.getPageIndices());
      for (const p of pages) out.addPage(p);
      inputs.push({ file: i + 1, pages: pages.length });
    }
    const bytes = await savePdf(out);
    const file = makeFile(`${baseName(outputName, "merged")}.pdf`, "application/pdf", bytes);
    return {
      summary: `Merged ${files.length} PDFs into one: ${pageLabel(out.getPageCount())}, ${formatBytes(bytes.length)}.`,
      pages: out.getPageCount(),
      inputs,
      files: [file],
    };
  },
  examples: [
    {
      name: "Report (3 pages) + invoice (2 pages)",
      input: { files: [SAMPLE_PDF_REPORT, SAMPLE_PDF_INVOICE], outputName: "report-with-invoice" },
      expect: (o: unknown) => {
        const r = o as Out;
        return r.pages === 5 && r.files.length === 1 && r.files[0]?.name === "report-with-invoice.pdf";
      },
    },
    {
      name: "Invoice first, report twice",
      input: { files: [SAMPLE_PDF_INVOICE, SAMPLE_PDF_REPORT, SAMPLE_PDF_REPORT] },
      expect: (o: unknown) => (o as Out).pages === 8 && (o as Out).inputs.map((x) => x.pages).join() === "2,3,3",
    },
  ],
  related: ["pdf-split", "pdf-organize", "image-to-pdf", "pdf-info"],
  seo: {
    title: "Merge PDF files online, without uploading",
    description:
      "Combine PDFs into one file in your browser. Files never leave your device: no upload, no account, no watermark. Also works from the CLI and MCP.",
    intro:
      "Choose two or more PDFs, put them in order and download one merged file. The merge runs on your device, so contracts, statements and scans are never uploaded anywhere.",
    body: `## How it works

The PDFs are read and merged by [pdf-lib](https://pdf-lib.js.org/), a JavaScript PDF library, running inside a Web Worker in your browser. Every page of every file is copied, in the order you list the files, into a new PDF that you download. Nothing is sent to a server: the page makes no network requests after it loads, which the request counter under the tool shows.

Pages are copied as they are, not re-rendered or re-compressed. Text stays selectable and searchable, images keep their original quality, and links inside a page keep working. The merged file is usually about the size of the inputs combined, sometimes smaller because shared fonts and objects are written once in compressed object streams.

## What is kept and what isn't

- **Kept:** page content, page sizes and orientation, rotation, annotations and links on the page, embedded fonts and images.
- **Not kept:** the bookmarks (outline) of the inputs, document-level metadata such as title and author, and interactive form fields that are shared across pages may lose their behaviour. If you need a merged outline, add it in a desktop editor afterwards.
- **Password-protected PDFs** can't be merged, because pdf-lib can't decrypt them. Remove the password first, for example by printing the document to a new PDF.

## From the terminal or an AI agent

The same merge is available in the Toolshed CLI, where inputs are file paths and the result is written to the current directory:

\`\`\`sh
npx toolshed-cli pdf-merge cover.pdf report.pdf appendix.pdf --output-name final
\`\`\`

Through the MCP server, agents pass base64 content or local file paths, and the merged PDF is written to a temporary folder whose path is returned, so large files don't flood the agent's context.

## Tips

Merge order is the order of the list: reorder with the arrows before you run it. To drop or rearrange individual pages afterwards, use the [PDF page organizer](/tools/pdf-organize/). To pull pages back out into separate files, use [Split PDF](/tools/pdf-split/).`,
    faq: [
      {
        q: "Are my PDFs uploaded to a server?",
        a: "No. The merge runs in your browser with pdf-lib, inside a Web Worker. The page makes no network requests while you use it, and the files are not stored anywhere.",
      },
      {
        q: "Is there a file size or page limit?",
        a: "There is no fixed limit. The work happens in your device's memory, so very large files (hundreds of MB) may be slow or fail on phones. Desktop browsers handle typical documents easily.",
      },
      {
        q: "Will the quality drop?",
        a: "No. Pages are copied, not re-rendered, so text stays text and images keep their original resolution.",
      },
      {
        q: "Can I merge password-protected PDFs?",
        a: "Not directly. pdf-lib can't decrypt PDFs, so remove the password first, then merge.",
      },
    ],
  },
  references: [{ label: "pdf-lib documentation", url: "https://pdf-lib.js.org/" }],
  since: "2026-12-11",
});
