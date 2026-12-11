import type { PDFDocument } from "pdf-lib";
import { ToolError } from "../errors";
import { decodeBase64File } from "./files";

/** The pdf-lib module, loaded on demand (rule 3: heavy dependencies are imported inside run()). */
export const pdfLib = () => import("pdf-lib");

export const PDF_ACCEPT = ".pdf,application/pdf";

function isPdf(bytes: Uint8Array): boolean {
  // "%PDF-" may follow a little junk; readers accept it within the first 1024 bytes.
  const head = new TextDecoder("latin1").decode(bytes.subarray(0, 1024));
  return head.includes("%PDF-");
}

/**
 * Decode and parse a PDF. `allowEncrypted` is for read-only inspection: pdf-lib can't decrypt, so
 * tools that change pages refuse password-protected files instead of writing a broken copy.
 */
export async function loadPdf(base64: string, label = "PDF", allowEncrypted = false): Promise<PDFDocument> {
  const bytes = decodeBase64File(base64, label);
  if (!isPdf(bytes))
    throw new ToolError("not_pdf", `The ${label} isn't a PDF file.`, { hint: "Its first bytes should be %PDF-." });
  const { PDFDocument } = await pdfLib();
  let doc: PDFDocument;
  try {
    doc = await PDFDocument.load(bytes, { updateMetadata: false, ignoreEncryption: true });
  } catch (e) {
    throw new ToolError("bad_pdf", `Couldn't read the ${label}: ${(e as Error).message.split("\n")[0]}`, {
      hint: "The file may be damaged. Opening and re-saving it in a PDF viewer often repairs it.",
    });
  }
  if (doc.isEncrypted && !allowEncrypted)
    throw new ToolError("encrypted_pdf", `The ${label} is password-protected.`, {
      hint: "Remove the password first (open it and print or export to a new PDF), then try again.",
    });
  return doc;
}

/** Save without touching dates, so the same input always gives the same bytes. */
export async function savePdf(doc: PDFDocument): Promise<Uint8Array> {
  return doc.save({ useObjectStreams: true });
}

/** A new empty document with no generated metadata (deterministic output). */
export async function newPdf(): Promise<PDFDocument> {
  const { PDFDocument } = await pdfLib();
  return PDFDocument.create({ updateMetadata: false });
}

/**
 * Parse page selections like "1-3, 5, 8-", "last", "even", "odd", "3-1" (reverse) into 0-based indexes,
 * in the order written. Duplicates are kept: reorder tools use them to repeat a page.
 */
export function parsePages(spec: string, count: number): number[] {
  const s = spec.trim().toLowerCase();
  if (s === "" || s === "all") return Array.from({ length: count }, (_, i) => i);
  const out: number[] = [];
  const num = (t: string): number => {
    if (t === "last" || t === "end") return count;
    const n = Number(t);
    if (!/^\d+$/.test(t) || n < 1)
      throw new ToolError("bad_pages", `"${t}" isn't a page number.`, {
        hint: 'Use page numbers and ranges such as "1-3, 5, 8-last".',
      });
    if (n > count)
      throw new ToolError("bad_pages", `Page ${n} doesn't exist: the PDF has ${count} page${count === 1 ? "" : "s"}.`, {
        hint: `Use pages 1 to ${count}.`,
      });
    return n;
  };
  for (const part of s.split(/[,;\s]+/).filter(Boolean)) {
    if (part === "even" || part === "odd") {
      for (let p = part === "odd" ? 1 : 2; p <= count; p += 2) out.push(p - 1);
      continue;
    }
    const m = /^([^-]*)-([^-]*)$/.exec(part);
    if (m) {
      const a = m[1] ? num(m[1]) : 1;
      const b = m[2] ? num(m[2]) : count;
      const step = a <= b ? 1 : -1;
      for (let p = a; p !== b + step; p += step) out.push(p - 1);
    } else out.push(num(part) - 1);
  }
  if (!out.length)
    throw new ToolError("bad_pages", "No pages selected.", { hint: 'Use page numbers and ranges such as "1-3, 5".' });
  return out;
}

/** "report.pdf" → "report"; empty or path-like names fall back to `fallback`. */
export function baseName(name: string | undefined, fallback: string): string {
  const n =
    (name ?? "")
      .split(/[\\/]/)
      .pop()
      ?.replace(/\.pdf$/i, "")
      .trim() ?? "";
  return n.replace(/[^\w.\- ()]+/g, "_").slice(0, 80) || fallback;
}

export const pageLabel = (n: number) => `${n} page${n === 1 ? "" : "s"}`;
