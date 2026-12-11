import pc from "picocolors";

export { primaryOutput } from "@toolshed/core";

type Obj = Record<string, unknown>;

const isObj = (v: unknown): v is Obj => typeof v === "object" && v !== null && !Array.isArray(v);

function scalar(v: unknown): string {
  if (v === null) return pc.dim("null");
  if (typeof v === "string") return v;
  if (typeof v === "number" || typeof v === "boolean") return pc.cyan(String(v));
  return JSON.stringify(v);
}

function table(rows: Obj[]): string {
  const cols = [...new Set(rows.flatMap((r) => Object.keys(r)))];
  const cell = (v: unknown) => (v === undefined ? "" : typeof v === "string" ? v : JSON.stringify(v));
  const widths = cols.map((c) => Math.max(c.length, ...rows.map((r) => cell(r[c]).length)));
  const line = (vals: string[]) =>
    vals
      .map((v, i) => v.padEnd(widths[i] as number))
      .join("  ")
      .trimEnd();
  return [pc.dim(line(cols)), ...rows.map((r) => line(cols.map((c) => cell(r[c]))))].join("\n");
}

const LABELS: Record<string, string> = { warnings: "Warnings", reasons: "Reasons" };

export function renderPretty(out: unknown): string {
  if (!isObj(out)) return typeof out === "string" ? out : JSON.stringify(out, null, 2);
  const lines: string[] = [];
  if (typeof out.valid === "boolean") lines.push(out.valid ? pc.green(pc.bold("✓ VALID")) : pc.red(pc.bold("✗ INVALID")));
  if (typeof out.summary === "string") lines.push(pc.bold(out.summary));
  for (const [k, v] of Object.entries(out)) {
    if (k === "summary" || k === "valid") continue;
    if (Array.isArray(v) && v.length === 0) continue;
    const title = pc.dim(`── ${LABELS[k] ?? k}`);
    if (k === "files" && Array.isArray(v)) continue; // written to disk and listed by the caller
    if (k.endsWith("Svg") && typeof v === "string" && v.startsWith("<svg")) {
      // Markup is noise in a terminal; --json or --raw give the full SVG.
      lines.push(`${pc.dim(`${k}:`)} ${pc.dim(`<svg> ${v.length.toLocaleString("en-US")} bytes (use --json to get it)`)}`);
    } else if (k === "warnings" && Array.isArray(v)) {
      lines.push("", title, ...v.map((w) => pc.yellow(`! ${String(w)}`)));
    } else if (k === "reasons" && Array.isArray(v)) {
      lines.push("", title, ...v.map((w) => pc.red(`✗ ${String(w)}`)));
    } else if (typeof v === "string" && v.includes("\n")) {
      lines.push("", title, v);
    } else if (Array.isArray(v) && v.every(isObj)) {
      lines.push("", title, table(v as Obj[]));
    } else if (Array.isArray(v) && v.every((x) => typeof x !== "object" || x === null)) {
      lines.push("", title, ...v.map((x) => `• ${scalar(x)}`));
    } else if (isObj(v) || Array.isArray(v)) {
      lines.push("", title, JSON.stringify(v, null, 2));
    } else {
      lines.push(`${pc.dim(`${k}:`)} ${scalar(v)}`);
    }
  }
  return lines.join("\n");
}
