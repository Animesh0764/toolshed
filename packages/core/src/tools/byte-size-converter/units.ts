import { ToolError } from "../../errors";

export type Unit = { unit: string; name: string; bytes: number; bits: boolean };

const SI = ["", "k", "M", "G", "T", "P", "E"];
const IEC = ["", "Ki", "Mi", "Gi", "Ti", "Pi", "Ei"];
const SI_NAMES = ["", "kilo", "mega", "giga", "tera", "peta", "exa"];
const IEC_NAMES = ["", "kibi", "mebi", "gibi", "tebi", "pebi", "exbi"];

export const UNITS: Unit[] = [];
for (let i = 0; i < SI.length; i++) {
  UNITS.push({ unit: `${i === 1 ? "k" : SI[i]}B`, name: `${SI_NAMES[i]}byte`, bytes: 1000 ** i, bits: false });
  if (i > 0) UNITS.push({ unit: `${IEC[i]}B`, name: `${IEC_NAMES[i]}byte`, bytes: 1024 ** i, bits: false });
}
for (let i = 0; i < SI.length; i++) {
  UNITS.push({ unit: `${SI[i]}b`, name: `${SI_NAMES[i]}bit`, bytes: 1000 ** i / 8, bits: true });
  if (i > 0) UNITS.push({ unit: `${IEC[i]}b`, name: `${IEC_NAMES[i]}bit`, bytes: 1024 ** i / 8, bits: true });
}

/** Accept the spellings people actually type: "1.5 GB", "512mib", "100 Mbps", "4 gigabytes", "2^30". */
export function parse(raw: string, convention: "si" | "binary"): { bytes: number; unit: Unit; ambiguous: boolean } {
  const s = raw.trim().replace(/,/g, "").replace(/_/g, "");
  const m = /^([+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:e[+-]?\d+)?|2\s*\^\s*\d+)\s*([a-z]*?)(?:ps|\/s)?$/i.exec(s);
  if (!m)
    throw new ToolError("bad_input", `Couldn't read "${raw}" as a size.`, {
      hint: 'Try "1.5 GB", "512 MiB", "100 Mbps" or "4096".',
    });
  const num = /\^/.test(m[1] as string) ? 2 ** Number((m[1] as string).split("^")[1]) : Number(m[1]);
  let u = (m[2] ?? "").trim();
  if (!u) u = "B";
  // Words: "gigabytes", "mebibit", "bytes".
  const word = UNITS.find((x) => u.toLowerCase().replace(/s$/, "") === x.name);
  if (word) return { bytes: num * word.bytes, unit: word, ambiguous: false };
  const exact = UNITS.find((x) => x.unit === u);
  if (exact) {
    // "1 GB" is ambiguous: drives and networks mean 10^9, Windows and many tools mean 2^30.
    const ambiguous = /^[kMGTPE]B$/.test(u);
    if (ambiguous && convention === "binary") {
      const bin = UNITS.find((x) => x.unit === `${u[0] === "k" ? "K" : u[0]}iB`) as Unit;
      return { bytes: num * bin.bytes, unit: bin, ambiguous };
    }
    return { bytes: num * exact.bytes, unit: exact, ambiguous };
  }
  // Case-insensitive fallback: "kb" "mb" "gib". A lowercase final "b" is read as bytes, the common intent.
  const lower = u.toLowerCase();
  const loose = UNITS.find((x) => !x.bits && x.unit.toLowerCase() === lower);
  if (loose) return parse(`${m[1]} ${loose.unit}`, convention);
  throw new ToolError("bad_unit", `Unknown unit "${u}".`, {
    hint: "Use B, kB, MB, GB, TB, KiB, MiB, GiB, TiB, or bits: b, kb, Mb, Gb.",
  });
}

export function fmt(n: number): string {
  if (n === 0) return "0";
  const abs = Math.abs(n);
  if (abs >= 1e21 || abs < 1e-6) return n.toExponential(6).replace(/\.?0+e/, "e");
  const s = abs >= 1 ? n.toFixed(Math.max(0, 6 - Math.floor(Math.log10(abs)))) : n.toPrecision(7);
  return s.includes(".") ? s.replace(/\.?0+$/, "") : s;
}

export function human(bytes: number, step: 1000 | 1024): string {
  const names = step === 1000 ? ["B", "kB", "MB", "GB", "TB", "PB", "EB"] : ["B", "KiB", "MiB", "GiB", "TiB", "PiB", "EiB"];
  let i = 0;
  let v = bytes;
  while (Math.abs(v) >= step && i < names.length - 1) {
    v /= step;
    i++;
  }
  return `${i === 0 ? fmt(v) : Number(v.toFixed(2)).toString()} ${names[i]}`;
}

export function duration(sec: number): string {
  if (sec < 1) return `${Math.round(sec * 1000)} ms`;
  if (sec < 60) return `${Number(sec.toFixed(1))} s`;
  if (sec < 3600) return `${Math.floor(sec / 60)} min ${Math.round(sec % 60)} s`;
  const h = Math.floor(sec / 3600);
  return `${h} h ${Math.round((sec % 3600) / 60)} min`;
}
