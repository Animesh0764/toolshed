/**
 * Glob → RegExp with minimatch / fast-glob semantics:
 * `*` `?` `[...]` within a segment, `**` across segments, `{a,b}` and `{1..3}` braces,
 * leading-dot files hidden unless `dot`, and `\` escapes.
 */

export interface GlobOptions {
  dot: boolean;
  nocase: boolean;
  basename: boolean;
}

/** Expand {a,b} (nested) and {1..5} / {a..e} ranges. Unbalanced braces stay literal. */
export function expandBraces(p: string, limit = 1000): string[] {
  let depth = 0;
  let start = -1;
  for (let i = 0; i < p.length; i++) {
    const c = p[i];
    if (c === "\\") {
      i++;
      continue;
    }
    if (c === "{") {
      if (depth === 0) start = i;
      depth++;
    } else if (c === "}" && depth > 0) {
      depth--;
      if (depth === 0) {
        const pre = p.slice(0, start);
        const body = p.slice(start + 1, i);
        const post = p.slice(i + 1);
        const range = /^(-?\d+)\.\.(-?\d+)$|^([a-zA-Z])\.\.([a-zA-Z])$/.exec(body);
        let alts: string[] | null = null;
        if (range) {
          const [a, b] =
            range[1] !== undefined
              ? [Number(range[1]), Number(range[2])]
              : [(range[3] as string).charCodeAt(0), (range[4] as string).charCodeAt(0)];
          const step = a <= b ? 1 : -1;
          alts = [];
          for (let n = a; step > 0 ? n <= b : n >= b; n += step) {
            alts.push(range[1] !== undefined ? String(n) : String.fromCharCode(n));
            if (alts.length > limit) break;
          }
        } else {
          const parts: string[] = [];
          let d = 0;
          let last = 0;
          for (let j = 0; j < body.length; j++) {
            const ch = body[j];
            if (ch === "\\") j++;
            else if (ch === "{") d++;
            else if (ch === "}") d--;
            else if (ch === "," && d === 0) {
              parts.push(body.slice(last, j));
              last = j + 1;
            }
          }
          parts.push(body.slice(last));
          if (parts.length > 1) alts = parts;
        }
        if (!alts) {
          // "{abc}" without a comma or range is literal; keep expanding after it.
          return expandBraces(post, limit).map((r) => `${pre}{${body}}${r}`);
        }
        const out: string[] = [];
        for (const alt of alts)
          for (const r of expandBraces(`${pre}${alt}${post}`, limit)) {
            out.push(r);
            if (out.length >= limit) return out;
          }
        return out;
      }
    }
  }
  return [p];
}

const escapeRe = (c: string) => c.replace(/[.+^${}()|[\]\\*?/]/g, "\\$&");

function segment(seg: string, dot: boolean): string {
  let re = "";
  for (let i = 0; i < seg.length; i++) {
    const c = seg[i] as string;
    if (c === "\\" && i + 1 < seg.length) {
      re += escapeRe(seg[++i] as string);
    } else if (c === "*") {
      while (seg[i + 1] === "*") i++;
      re += "[^/]*";
    } else if (c === "?") re += "[^/]";
    else if (c === "[") {
      const end = seg.indexOf("]", i + 2);
      if (end === -1) {
        re += "\\[";
        continue;
      }
      let cls = seg.slice(i + 1, end);
      const neg = cls[0] === "!" || cls[0] === "^";
      if (neg) cls = cls.slice(1);
      cls = cls.replace(/\\/g, "\\\\").replace(/\]/g, "\\]");
      re += neg ? `[^/${cls}]` : `[${cls}]`;
      i = end;
    } else re += escapeRe(c);
  }
  // Hidden files: a wildcard at the start of a segment never matches a leading dot unless `dot` is on.
  if (!dot && /^(\*|\?|\[)/.test(seg)) re = `(?!\\.)${re}`;
  return re;
}

export function globToRegExp(pattern: string, o: GlobOptions): RegExp {
  let p = pattern.replace(/^\.\//, "").replace(/^\/+/, "");
  if (p.endsWith("/")) p = `${p}**`; // "dir/" means everything inside dir
  const segs = p.split("/");
  const S = o.dot ? "[^/]+" : "(?!\\.)[^/]+";
  let re = "";
  segs.forEach((seg, i) => {
    const first = i === 0;
    const last = i === segs.length - 1;
    if (seg === "**") {
      if (first && last) re += `(?:${S}(?:/${S})*)?`;
      else if (last) re += `(?:/${S})*`;
      else re += `${first ? "" : "/"}(?:${S}/)*`;
      return;
    }
    if (!first && segs[i - 1] !== "**") re += "/";
    re += segment(seg, o.dot);
  });
  const prefix = o.basename && !p.includes("/") ? "(?:.*/)?" : "";
  return new RegExp(`^${prefix}${re}$`, o.nocase ? "i" : "");
}
