import { ToolError } from "../../errors";
import { shellWords, shQuote } from "../../lib/shell";

const hex = (n: number, w: number) => n.toString(16).padStart(w, "0");

/** Backslash escapes shared by C-like languages; `quote` is the delimiter to escape. */
function cEscape(s: string, quote: string, opts: { unicode: "u4" | "go" | "py" } = { unicode: "u4" }): string {
  let out = "";
  for (const ch of s) {
    const cp = ch.codePointAt(0) as number;
    switch (ch) {
      case "\\":
        out += "\\\\";
        continue;
      case "\n":
        out += "\\n";
        continue;
      case "\r":
        out += "\\r";
        continue;
      case "\t":
        out += "\\t";
        continue;
    }
    if (ch === quote) out += `\\${quote}`;
    else if (cp < 0x20 || cp === 0x7f || (cp >= 0x80 && cp <= 0x9f) || cp === 0x2028 || cp === 0x2029)
      out += opts.unicode === "py" && cp < 0x100 ? `\\x${hex(cp, 2)}` : `\\u${hex(cp, 4)}`;
    else out += ch;
  }
  return out;
}

/** Parse backslash escapes: \n \r \t \b \f \v \0 \a \\ \' \" \xHH \uHHHH \u{H…} \UHHHHHHHH and octal \NNN. */
function cUnescape(s: string, what: string, opts: { octal: boolean; bigU: boolean; braces: boolean }): string {
  let out = "";
  for (let i = 0; i < s.length; i++) {
    const c = s[i] as string;
    if (c !== "\\") {
      out += c;
      continue;
    }
    const n = s[++i];
    if (n === undefined)
      throw new ToolError("invalid_escape", `The ${what} text ends with a lone backslash.`, {
        hint: "Escape a literal backslash as \\\\.",
      });
    const simple: Record<string, string> = {
      n: "\n",
      r: "\r",
      t: "\t",
      b: "\b",
      f: "\f",
      v: "\v",
      a: "\x07",
      "\\": "\\",
      "'": "'",
      '"': '"',
      "`": "`",
      "/": "/",
      "?": "?",
      $: "$",
      "\n": "",
    };
    if (simple[n] !== undefined) out += simple[n];
    else if (n === "x") {
      const h = /^[0-9a-fA-F]{2}/.exec(s.slice(i + 1));
      if (!h) throw new ToolError("invalid_escape", `\\x at position ${i} needs two hex digits.`);
      out += String.fromCharCode(Number.parseInt(h[0], 16));
      i += 2;
    } else if (n === "u" && opts.braces && s[i + 1] === "{") {
      const end = s.indexOf("}", i);
      out += String.fromCodePoint(Number.parseInt(s.slice(i + 2, end), 16));
      i = end;
    } else if (n === "u" || (n === "U" && opts.bigU)) {
      const len = n === "u" ? 4 : 8;
      const h = new RegExp(`^[0-9a-fA-F]{${len}}`).exec(s.slice(i + 1));
      if (!h) throw new ToolError("invalid_escape", `\\${n} at position ${i} needs ${len} hex digits.`);
      out += String.fromCodePoint(Number.parseInt(h[0], 16));
      i += len;
    } else if (/[0-7]/.test(n)) {
      const m = /^[0-7]{1,3}/.exec(s.slice(i)) as RegExpExecArray;
      if (!opts.octal && m[0] !== "0") throw new ToolError("invalid_escape", `Octal escape \\${m[0]} isn't allowed in ${what}.`);
      out += String.fromCharCode(Number.parseInt(m[0], 8));
      i += m[0].length - 1;
    } else
      throw new ToolError("invalid_escape", `Unknown escape \\${n} at position ${i}.`, {
        hint: `Check the ${what} escaping rules, or escape the backslash.`,
      });
  }
  return out;
}

const ENT: Record<string, string> = {
  amp: "&",
  lt: "<",
  gt: ">",
  quot: '"',
  apos: "'",
  nbsp: "\u00a0",
  copy: "©",
  reg: "®",
  trade: "™",
  hellip: "…",
  mdash: "—",
  ndash: "–",
  lsquo: "‘",
  rsquo: "’",
  ldquo: "“",
  rdquo: "”",
  euro: "€",
  rupee: "₹",
  times: "×",
  deg: "°",
};

function entityDecode(s: string): string {
  return s.replace(/&(#x[0-9a-fA-F]+|#\d+|[A-Za-z]+);/g, (m, e: string) => {
    if (e[0] === "#")
      return String.fromCodePoint(e[1] === "x" || e[1] === "X" ? Number.parseInt(e.slice(2), 16) : Number(e.slice(1)));
    return ENT[e] ?? m;
  });
}

export const FORMATS = ["json", "javascript", "go", "python", "sql", "html", "xml", "csv", "shell", "regex"] as const;
export type Format = (typeof FORMATS)[number];

export function escapeText(s: string, f: Format): string {
  switch (f) {
    case "json":
      return JSON.stringify(s).slice(1, -1);
    case "javascript":
      return cEscape(s, "'");
    case "go":
      return cEscape(s, '"');
    case "python":
      return cEscape(s, "'", { unicode: "py" });
    case "sql":
      return s.replace(/'/g, "''");
    case "html":
      return s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;").replace(/'/g, "&#39;");
    case "xml":
      return s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;").replace(/'/g, "&apos;");
    case "csv":
      return /[",\r\n]/.test(s) || /^\s|\s$/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
    case "shell":
      return s === "" ? "''" : shQuote(s);
    case "regex":
      return s.replace(/[.*+?^${}()|[\]\\/-]/g, "\\$&");
  }
}

export function unescapeText(s: string, f: Format): string {
  switch (f) {
    case "json":
      try {
        return JSON.parse(`"${s}"`);
      } catch {
        throw new ToolError("invalid_escape", "That isn't a valid JSON string body.", {
          hint: 'Inside JSON strings, " and \\ must be escaped and control characters written as \\n, \\t or \\uXXXX.',
        });
      }
    case "javascript":
      return cUnescape(s, "JavaScript", { octal: false, bigU: false, braces: true });
    case "go":
      return cUnescape(s, "Go", { octal: true, bigU: true, braces: false });
    case "python":
      return cUnescape(s, "Python", { octal: true, bigU: true, braces: false });
    case "sql":
      return s.replace(/''/g, "'");
    case "html":
    case "xml":
      return entityDecode(s);
    case "csv": {
      const m = /^"([\s\S]*)"$/.exec(s);
      return m ? (m[1] as string).replace(/""/g, '"') : s;
    }
    case "shell": {
      return shellWords(s).flat().join(" ");
    }
    case "regex":
      return s.replace(/\\(.)/g, "$1");
  }
}
