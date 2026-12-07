/**
 * Code that validates a whole string against a JavaScript-syntax pattern, in four languages.
 * Each snippet is checked by compiling and running it (scripts/content.test.ts).
 */

export interface RegexSnippet {
  lang: "JavaScript" | "Python" | "Go" | "Java";
  code: string;
  /** Why the snippet is missing or behaves differently, when it does. */
  note?: string;
  supported: boolean;
}

/** Escape "/" for a JS regex literal, leaving already-escaped characters alone. */
function jsLiteral(p: string): string {
  let out = "";
  for (let i = 0; i < p.length; i++) {
    const c = p[i] as string;
    if (c === "\\") {
      out += c + (p[i + 1] ?? "");
      i++;
    } else out += c === "/" ? "\\/" : c;
  }
  return out;
}

/** Python raw string literal that holds `p` exactly. */
function pyRaw(p: string): string {
  // A quote is safe inside r"..." only when it is preceded by a backslash (which the regex then sees as an escaped quote).
  const unescaped = (q: string) => new RegExp(`(^|[^\\\\])(\\\\\\\\)*${q}`).test(p);
  if (!unescaped('"')) return `r"${p}"`;
  if (!unescaped("'")) return `r'${p}'`;
  return `r"""${p}"""`;
}

const javaString = (p: string) => `"${p.replace(/\\/g, "\\\\").replace(/"/g, '\\"')}"`;
const goString = (p: string) => (p.includes("`") ? `"${p.replace(/\\/g, "\\\\").replace(/"/g, '\\"')}"` : `\`${p}\``);

/** Features RE2 (Go) doesn't have. */
const RE2_UNSUPPORTED = /\(\?<?[=!]|\\[1-9]|\\k</;

export function regexSnippets(pattern: string, flags = ""): RegexSnippet[] {
  const i = flags.includes("i");
  const u = flags.includes("u");
  const out: RegexSnippet[] = [];
  const jsFlags = [...new Set(flags.replace(/[gy]/g, ""))].join("");
  out.push({
    lang: "JavaScript",
    supported: true,
    code: `const re = /${jsLiteral(pattern)}/${jsFlags};\nre.test(value); // true or false`,
  });

  // Python's re has no \p{...}; \d and \w match all Unicode digits/letters unless re.ASCII is set.
  if (/\\[pP]\{/.test(pattern))
    out.push({
      lang: "Python",
      supported: false,
      code: "",
      note: "Python's built-in re module has no \\p{…} classes; use the third-party regex module (pip install regex) with the same pattern.",
    });
  else {
    const pyFlags = [i && "re.IGNORECASE", /\\[dwb]/i.test(pattern) && !u && "re.ASCII"].filter(Boolean).join(" | ");
    out.push({
      lang: "Python",
      supported: true,
      code: `import re\n\npattern = re.compile(${pyRaw(pattern)}${pyFlags ? `, ${pyFlags}` : ""})\nbool(pattern.fullmatch(value))`,
      ...(/\\[dwb]/i.test(pattern) && !u
        ? {
            note: "re.ASCII keeps \\d and \\w to ASCII, as in JavaScript; fullmatch avoids $ matching before a trailing newline.",
          }
        : {}),
    });
  }

  if (RE2_UNSUPPORTED.test(pattern))
    out.push({
      lang: "Go",
      supported: false,
      code: "",
      note: "Go's regexp (RE2) has no lookarounds or backreferences, so this pattern can't be used as is; check those conditions in code instead.",
    });
  else
    out.push({
      lang: "Go",
      supported: true,
      code: `re := regexp.MustCompile(${goString(i ? `(?i)${pattern}` : pattern)})\nre.MatchString(value)`,
    });

  const jFlags = [i && "Pattern.CASE_INSENSITIVE", i && u && "Pattern.UNICODE_CASE"].filter(Boolean).join(" | ");
  out.push({
    lang: "Java",
    supported: true,
    code: `Pattern pattern = Pattern.compile(${javaString(pattern)}${jFlags ? `, ${jFlags}` : ""});\npattern.matcher(value).matches();`,
  });
  return out;
}
