import { z } from "zod";
import { defineTool } from "../../define";
import { decodeBase64File, formatBytes } from "../../lib/files";
import { loadPdf, PDF_ACCEPT, pageLabel } from "../../lib/pdf";
import { SAMPLE_PDF_INVOICE, SAMPLE_PDF_REPORT } from "../../lib/pdf-samples";

type Out = { pageCount: number; version: string | null; pages: { size: string }[]; encrypted: boolean };

/** Common paper sizes in points (portrait). */
const PAPER: [string, number, number][] = [
  ["A3", 841.89, 1190.55],
  ["A4", 595.28, 841.89],
  ["A5", 419.53, 595.28],
  ["Letter", 612, 792],
  ["Legal", 612, 1008],
  ["Tabloid", 792, 1224],
];

function paperName(w: number, h: number): string {
  const [a, b] = w <= h ? [w, h] : [h, w];
  const hit = PAPER.find(([, pw, ph]) => Math.abs(pw - a) < 2 && Math.abs(ph - b) < 2);
  const orient = w > h ? "landscape" : w < h ? "portrait" : "square";
  return hit ? `${hit[0]} ${orient}` : orient;
}

const mm = (pt: number) => Math.round((pt / 72) * 25.4);
const iso = (d: Date | undefined) => (d && !Number.isNaN(d.getTime()) ? d.toISOString() : null);

export default defineTool({
  id: "pdf-info",
  name: "PDF Info and Metadata Viewer",
  short: "See a PDF's page count, page sizes, metadata, version, encryption and form fields.",
  category: "files",
  keywords: [
    "pdf info",
    "pdf metadata viewer",
    "pdf page count",
    "pdf page size",
    "check pdf version",
    "pdf properties",
    "is pdf encrypted",
  ],
  aliases: ["pdfinfo", "pdf-metadata"],
  runtime: "pure",
  sensitive: true,
  heavy: true,
  input: z.object({
    file: z
      .string()
      .describe("The PDF to inspect (base64 content; the CLI takes a file path)")
      .meta({ widget: "file", accept: PDF_ACCEPT, label: "PDF file" }),
  }),
  output: z.object({
    summary: z.string(),
    pageCount: z.number().int(),
    fileSize: z.number().int().describe("File size in bytes"),
    version: z.string().nullable().describe("PDF version from the file header"),
    encrypted: z.boolean().describe("Whether the file is password-protected or has permission restrictions"),
    title: z.string().nullable(),
    author: z.string().nullable(),
    subject: z.string().nullable(),
    keywords: z.string().nullable(),
    creator: z.string().nullable().describe("Application that created the original document"),
    producer: z.string().nullable().describe("Software that wrote the PDF"),
    created: z.string().nullable().describe("Creation date (ISO 8601)"),
    modified: z.string().nullable().describe("Last modification date (ISO 8601)"),
    formFields: z.number().int().nullable().describe("Interactive form fields (null if unreadable)"),
    pages: z
      .array(
        z.object({
          page: z.number().int(),
          size: z.string(),
          widthPt: z.number(),
          heightPt: z.number(),
          widthMm: z.number().int(),
          heightMm: z.number().int(),
          rotation: z.number().int(),
        }),
      )
      .describe("Size and rotation of each page (first 500)"),
  }),
  primary: "file",
  async run({ file }) {
    const bytes = decodeBase64File(file, "PDF");
    const doc = await loadPdf(file, "PDF", true);
    const head = new TextDecoder("latin1").decode(bytes.subarray(0, 1024));
    const version = /%PDF-(\d\.\d)/.exec(head)?.[1] ?? null;
    const str = (f: () => string | undefined) => {
      try {
        return f()?.trim() || null;
      } catch {
        return null;
      }
    };
    let formFields: number | null = null;
    try {
      formFields = doc.getForm().getFields().length;
    } catch {
      formFields = null;
    }
    const all = doc.getPages();
    const pages = all.slice(0, 500).map((p, i) => {
      const { width, height } = p.getSize();
      const rotation = ((p.getRotation().angle % 360) + 360) % 360;
      // Size as displayed: a 90/270 rotation swaps width and height.
      const [w, h] = rotation % 180 ? [height, width] : [width, height];
      return {
        page: i + 1,
        size: paperName(w, h),
        widthPt: Number(w.toFixed(2)),
        heightPt: Number(h.toFixed(2)),
        widthMm: mm(w),
        heightMm: mm(h),
        rotation,
      };
    });
    const sizes = [...new Set(pages.map((p) => p.size))];
    const title = str(() => doc.getTitle());
    return {
      summary: `${title ? `"${title}": ` : ""}${pageLabel(all.length)}, ${sizes.length === 1 ? sizes[0] : `${sizes.length} page sizes`}, ${formatBytes(bytes.length)}${version ? `, PDF ${version}` : ""}${doc.isEncrypted ? ", encrypted" : ""}.`,
      pageCount: all.length,
      fileSize: bytes.length,
      version,
      encrypted: doc.isEncrypted,
      title,
      author: str(() => doc.getAuthor()),
      subject: str(() => doc.getSubject()),
      keywords: str(() => doc.getKeywords()),
      creator: str(() => doc.getCreator()),
      producer: str(() => doc.getProducer()),
      created: (() => {
        try {
          return iso(doc.getCreationDate());
        } catch {
          return null;
        }
      })(),
      modified: (() => {
        try {
          return iso(doc.getModificationDate());
        } catch {
          return null;
        }
      })(),
      formFields,
      pages,
    };
  },
  examples: [
    {
      name: "3-page A4 report",
      input: { file: SAMPLE_PDF_REPORT },
      expect: (o: unknown) => {
        const r = o as Out;
        return r.pageCount === 3 && r.pages[0]?.size === "A4 portrait" && r.version === "1.7" && !r.encrypted;
      },
    },
    {
      name: "2-page US Letter invoice",
      input: { file: SAMPLE_PDF_INVOICE },
      expect: (o: unknown) => (o as Out).pageCount === 2 && (o as Out).pages[1]?.size === "Letter portrait",
    },
  ],
  related: ["pdf-organize", "pdf-split", "pdf-merge", "mime-lookup"],
  seo: {
    title: "PDF info: page count, size, metadata, no upload",
    description:
      "Check a PDF's page count, page sizes (A4, Letter, mm and points), title, author, producer, dates, PDF version, encryption and form fields. Runs in your browser.",
    intro:
      "Drop in a PDF to see what's inside before you send, print or upload it: pages and sizes, metadata, version, encryption and form fields. Nothing leaves your device.",
    body: `## What it shows

- **Pages:** the count, and each page's size in points and millimetres, named when it matches a standard paper size (A3, A4, A5, Letter, Legal, Tabloid) with its orientation. Sizes take the page's rotation into account, so a portrait page rotated 90° is reported as landscape, the way viewers show it.
- **Metadata:** title, author, subject, keywords, the creator application (for example Microsoft Word) and the producer (the software that wrote the PDF, such as macOS Quartz or Ghostscript), plus the creation and modification dates in ISO 8601.
- **Version:** the PDF version from the file header (\`%PDF-1.7\`). Files updated incrementally can declare a newer version in their catalog; the header is what most validators report.
- **Encryption:** whether the file is encrypted. That covers password-protected files and files that open without a password but restrict printing or copying.
- **Form fields:** how many interactive (AcroForm) fields the document has. XFA forms from LiveCycle aren't counted.

## Why check

Metadata travels with the file. Before you send a contract, CV or report, check whether the author field still names a colleague, the title is a leftover template name, or the producer reveals software you'd rather not disclose. Page sizes catch the classic print problem of a Letter document sent to an A4 printer, or one stray landscape page in a portrait document. Upload forms often require a page limit, an unencrypted file or a specific PDF version, and this shows all three at once.

## How it works

The file is parsed with [pdf-lib](https://pdf-lib.js.org/) in a Web Worker in your browser. Encrypted files can still be inspected, because metadata and page structure are usually readable; their text content isn't decrypted. Nothing is uploaded, and the page makes no network requests while you use it.

\`\`\`sh
npx toolshed-cli pdf-info report.pdf
npx toolshed-cli pdf-info report.pdf --json | jq .pageCount
\`\`\`

To change the pages afterwards, use the [page organizer](/tools/pdf-organize/), [Split PDF](/tools/pdf-split/) or [Merge PDF](/tools/pdf-merge/).`,
    faq: [
      {
        q: "How do I find out how many pages a PDF has without opening it?",
        a: "Drop it here, or run npx toolshed-cli pdf-info file.pdf. The page count, sizes and metadata are read from the file's structure.",
      },
      {
        q: "Can it read password-protected PDFs?",
        a: "It reports that the file is encrypted and shows whatever structure and metadata are readable, but it doesn't decrypt the content.",
      },
      {
        q: "Why are the dates missing?",
        a: "Creation and modification dates are optional. Some tools strip them on export, and some write them in a non-standard format that can't be parsed.",
      },
      {
        q: "Is the file uploaded?",
        a: "No. It is read in your browser and never sent to a server.",
      },
    ],
  },
  references: [
    { label: "ISO 32000-2 (PDF 2.0)", url: "https://www.pdfa.org/resource/iso-32000-2/" },
    { label: "pdf-lib documentation", url: "https://pdf-lib.js.org/" },
  ],
  since: "2026-12-11",
});
