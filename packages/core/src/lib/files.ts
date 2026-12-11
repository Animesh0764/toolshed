import { z } from "zod";
import { ToolError } from "../errors";

/**
 * Binary files cross every surface as base64 strings: the web reads uploads into base64, the CLI reads
 * a path into base64, MCP accepts base64 or a local path. Tools that produce files return them in a
 * `files` array; each surface turns that into downloads (web), files on disk (CLI, MCP).
 */

/** One produced file. Surfaces look for an output key named `files` holding these. */
export const outputFile = z.object({
  name: z.string().describe("Suggested file name"),
  mimeType: z.string().describe("MIME type"),
  bytes: z.number().int().describe("Size in bytes"),
  base64: z.string().describe("File content, base64-encoded"),
});
export type OutputFile = z.infer<typeof outputFile>;

export interface FileLike {
  name: string;
  mimeType: string;
  base64: string;
}

/** Output files of a tool result, if it has any. */
export function filesOf(out: unknown): FileLike[] {
  const files = (out as { files?: unknown } | null)?.files;
  if (!Array.isArray(files)) return [];
  return files.filter(
    (f): f is FileLike => typeof f === "object" && f !== null && typeof f.name === "string" && typeof f.base64 === "string",
  );
}

const CHUNK = 0x8000;

export function encodeBase64(bytes: Uint8Array): string {
  let s = "";
  for (let i = 0; i < bytes.length; i += CHUNK) s += String.fromCharCode(...bytes.subarray(i, i + CHUNK));
  return btoa(s);
}

/** Decode base64 file content. Tolerates whitespace and a data: URL prefix. */
export function decodeBase64File(input: string, what = "file"): Uint8Array {
  const s = input.replace(/^data:[^,]*;base64,/, "").replace(/\s+/g, "");
  if (!s) throw new ToolError("bad_input", `No ${what} given.`, { hint: `Choose a ${what} to upload.` });
  if (!/^[A-Za-z0-9+/]*={0,2}$/.test(s) || s.length % 4 === 1)
    throw new ToolError("bad_input", `The ${what} isn't valid base64.`, {
      hint: "Upload the file, pass a file path in the CLI, or send base64 content.",
    });
  const bin = atob(s);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

export function makeFile(name: string, mimeType: string, bytes: Uint8Array): OutputFile {
  return { name, mimeType, bytes: bytes.length, base64: encodeBase64(bytes) };
}

/** "1.2 MB" style sizes for summaries. */
export function formatBytes(n: number): string {
  if (n < 1000) return `${n} B`;
  const units = ["kB", "MB", "GB"];
  let v = n;
  let i = -1;
  do {
    v /= 1000;
    i++;
  } while (v >= 1000 && i < units.length - 1);
  return `${Number(v.toFixed(v < 10 ? 1 : 0))} ${units[i]}`;
}

/** Whether a tool's output schema has a `files` list of produced files (not just any field named "files"). */
export function producesFiles(output: unknown): boolean {
  const files = (output as { shape?: Record<string, unknown> }).shape?.files as
    | { _zod?: { def?: { element?: { shape?: Record<string, unknown> } } } }
    | undefined;
  return Boolean(files?._zod?.def?.element?.shape?.base64);
}
