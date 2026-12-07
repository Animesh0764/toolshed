import { ToolError } from "../errors";

export type Delim = "," | ";" | "\t" | "|";

/** Guess the delimiter from the first lines (outside quotes). */
export function sniffDelimiter(text: string): Delim {
  const sample = text.split(/\r?\n/).slice(0, 10);
  let best: Delim = ",";
  let bestScore = -1;
  for (const d of [",", ";", "\t", "|"] as Delim[]) {
    const counts = sample.map((l) => l.replace(/"[^"]*"/g, "").split(d).length - 1).filter((_, i) => sample[i]?.trim());
    if (!counts.length || counts[0] === 0) continue;
    const consistent = counts.every((c) => c === counts[0]);
    const score = (consistent ? 1000 : 0) + (counts[0] ?? 0);
    if (score > bestScore) {
      best = d;
      bestScore = score;
    }
  }
  return best;
}

/** RFC 4180 parser: quoted fields with "" escapes, embedded delimiters and line breaks, CRLF or LF. */
export function parseCsv(text: string, delim: Delim): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let field = "";
  let i = 0;
  let quoted = false;
  let line = 1;
  const s = text.replace(/^﻿/, "");
  while (i < s.length) {
    const c = s[i] as string;
    if (quoted) {
      if (c === '"') {
        if (s[i + 1] === '"') {
          field += '"';
          i += 2;
          continue;
        }
        quoted = false;
        i++;
        continue;
      }
      if (c === "\n") line++;
      field += c;
      i++;
      continue;
    }
    if (c === '"' && field === "") {
      quoted = true;
      i++;
    } else if (c === delim) {
      row.push(field);
      field = "";
      i++;
    } else if (c === "\n" || c === "\r") {
      row.push(field);
      rows.push(row);
      row = [];
      field = "";
      i += c === "\r" && s[i + 1] === "\n" ? 2 : 1;
      line++;
    } else {
      field += c;
      i++;
    }
  }
  if (quoted)
    throw new ToolError("parse_error", "A quoted field is never closed.", {
      hint: 'Check for a missing closing quote ("). Quotes inside a quoted field are written as "".',
      line,
    });
  if (field !== "" || row.length) {
    row.push(field);
    rows.push(row);
  }
  return rows.filter((r) => !(r.length === 1 && r[0] === ""));
}

/** Quote a field only when needed; optionally neutralize spreadsheet formula injection. */
export function csvField(v: string, delim: Delim, safe: boolean): string {
  let s = v;
  if (safe && /^[=+\-@\t\r]/.test(s) && !/^-?\d+(\.\d+)?$/.test(s)) s = `'${s}`;
  return s.includes(delim) || /["\r\n]/.test(s) || /^\s|\s$/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}
