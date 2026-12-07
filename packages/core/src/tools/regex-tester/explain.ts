/** A readable, token-by-token explanation of a JavaScript regular expression. */

const ESC: Record<string, string> = {
  d: "a digit (0–9)",
  D: "a non-digit",
  w: "a word character (letter, digit or _)",
  W: "a non-word character",
  s: "whitespace",
  S: "non-whitespace",
  b: "a word boundary",
  B: "a non-boundary",
  n: "a newline",
  r: "a carriage return",
  t: "a tab",
  f: "a form feed",
  v: "a vertical tab",
  "0": "a NUL character",
};

export interface Token {
  token: string;
  meaning: string;
}

function quantifier(q: string): string {
  const lazy = q.endsWith("?") && q.length > 1 && q !== "?" ? " (lazy: as few as possible)" : "";
  const base = lazy ? q.slice(0, -1) : q;
  if (base === "*") return `zero or more times${lazy}`;
  if (base === "+") return `one or more times${lazy}`;
  if (base === "?") return "optional (zero or one time)";
  const m = /^\{(\d+)(,(\d*))?\}$/.exec(base);
  if (!m) return q;
  if (!m[2]) return `exactly ${m[1]} times`;
  if (!m[3]) return `${m[1]} or more times${lazy}`;
  return `between ${m[1]} and ${m[3]} times${lazy}`;
}

export function explain(pattern: string): Token[] {
  const out: Token[] = [];
  let i = 0;
  let groupN = 0;
  while (i < pattern.length) {
    const c = pattern[i] as string;
    let tok = c;
    let meaning: string;
    if (c === "\\") {
      const n = pattern[i + 1] ?? "";
      tok = `\\${n}`;
      if (ESC[n]) meaning = ESC[n];
      else if (/[1-9]/.test(n)) {
        const m = /^\d+/.exec(pattern.slice(i + 1)) as RegExpExecArray;
        tok = `\\${m[0]}`;
        meaning = `the same text as group ${m[0]} matched`;
      } else if (n === "k") {
        const m = /^k<([^>]+)>/.exec(pattern.slice(i + 1));
        tok = m ? `\\${m[0]}` : tok;
        meaning = m ? `the same text as group "${m[1]}" matched` : "a named back-reference";
      } else if (n === "u" || n === "x") {
        const m = /^(u\{[0-9a-fA-F]+\}|u[0-9a-fA-F]{4}|x[0-9a-fA-F]{2})/.exec(pattern.slice(i + 1));
        tok = m ? `\\${m[0]}` : tok;
        meaning = m
          ? `the character U+${m[0]
              .replace(/^[ux]\{?|\}$/g, "")
              .toUpperCase()
              .padStart(4, "0")}`
          : "an escape";
      } else if (n === "p" || n === "P") {
        const m = /^[pP]\{([^}]+)\}/.exec(pattern.slice(i + 1));
        tok = m ? `\\${m[0]}` : tok;
        meaning = m
          ? `${n === "P" ? "not " : ""}a character with Unicode property ${m[1]} (needs the u or v flag)`
          : "a Unicode property escape";
      } else meaning = `the character "${n}"`;
    } else if (c === "[") {
      let j = i + 1;
      if (pattern[j] === "^") j++;
      if (pattern[j] === "]") j++;
      while (j < pattern.length && pattern[j] !== "]") j += pattern[j] === "\\" ? 2 : 1;
      tok = pattern.slice(i, j + 1);
      meaning = tok.startsWith("[^") ? `any character except ${tok.slice(2, -1) || "nothing"}` : `one of ${tok.slice(1, -1)}`;
    } else if (c === "(") {
      const look = /^\((?:\?(<=|<!|=|!|:|<([A-Za-z_$][\w$]*)>))?/.exec(pattern.slice(i)) as RegExpExecArray;
      tok = look[0];
      const kind = look[1];
      if (!kind) meaning = `start of capture group ${++groupN}`;
      else if (kind === ":") meaning = "start of a non-capturing group";
      else if (kind === "=") meaning = "start of a lookahead: followed by";
      else if (kind === "!") meaning = "start of a negative lookahead: not followed by";
      else if (kind === "<=") meaning = "start of a lookbehind: preceded by";
      else if (kind === "<!") meaning = "start of a negative lookbehind: not preceded by";
      else meaning = `start of capture group ${++groupN} named "${look[2]}"`;
    } else if (c === ")") meaning = "end of group";
    else if (c === "|") meaning = "or";
    else if (c === "^") meaning = "start of the string (of each line with the m flag)";
    else if (c === "$") meaning = "end of the string (of each line with the m flag)";
    else if (c === ".") meaning = "any character except a newline (including newlines with the s flag)";
    else if ("*+?".includes(c) || (c === "{" && /^\{\d+(,\d*)?\}/.test(pattern.slice(i)))) {
      const m = /^(\*|\+|\?|\{\d+(?:,\d*)?\})\??/.exec(pattern.slice(i)) as RegExpExecArray;
      tok = m[0];
      const prev = out[out.length - 1];
      if (prev) {
        prev.token += tok;
        prev.meaning += `, ${quantifier(tok)}`;
        i += tok.length;
        continue;
      }
      meaning = quantifier(tok);
    } else meaning = `the character "${c}"`;
    // Merge runs of literal characters into one token.
    const prev = out[out.length - 1];
    if (meaning === `the character "${c}"` && tok.length === 1 && prev && /^the text "/.test(prev.meaning)) {
      prev.token += c;
      prev.meaning = `the text "${prev.token}"`;
    } else if (
      meaning === `the character "${c}"` &&
      tok.length === 1 &&
      prev?.meaning.startsWith('the character "') &&
      prev.token.length === 1
    ) {
      prev.token += c;
      prev.meaning = `the text "${prev.token}"`;
    } else out.push({ token: tok, meaning });
    i += tok.length;
  }
  return out;
}

/** A required, non-quantified atom: an escaped symbol, a single symbol, or a character class. */
const ATOM = String.raw`(?:\\[^A-Za-z0-9]|[^\w\s()[\]\\?*+{|.^$]|\[(?:[^\]\\]|\\.)+\])`;

/**
 * (?:SEP body)* or (?:body SEP)* is safe when the separator can't be matched by the body:
 * every repetition must start (or end) at a separator, so the input splits only one way.
 */
function separatedRepetition(group: string, unicode: boolean): boolean {
  const inner = group
    .replace(/[+*]$|\{[^}]*\}$/, "")
    .replace(/^\((?:\?:)?/, "")
    .replace(/\)$/, "");
  const outsideClasses = inner.replace(/\[(?:[^\]\\]|\\.)*\]/g, "");
  if (/(^|[^\\])\|/.test(outsideClasses)) return false; // alternation: don't guess
  const lead = new RegExp(`^${ATOM}(?![?*+{])`).exec(inner)?.[0];
  const trail = new RegExp(`${ATOM}$`).exec(inner)?.[0];
  // The trailing atom is unquantified by construction; only reject it if it's really the tail of an escape.
  const trailOk = trail !== undefined && !/\\$/.test(inner.slice(0, -trail.length));
  const candidates: [string, string][] = [];
  if (lead) candidates.push([lead, inner.slice(lead.length)]);
  if (trail && trailOk) candidates.push([trail, inner.slice(0, -trail.length)]);
  for (const [sep, rest] of candidates) {
    try {
      const sepRe = new RegExp(`^${sep}$`, unicode ? "u" : "");
      const restRe = new RegExp(rest, unicode ? "u" : "");
      // Printable ASCII plus a few common non-ASCII characters stand in for "every character the separator can match".
      const chars = [...Array.from({ length: 95 }, (_, k) => String.fromCharCode(32 + k)), "\t", "\n", "é", "अ", "₹"];
      const sepChars = chars.filter((c) => sepRe.test(c));
      if (sepChars.length && !sepChars.some((c) => restRe.test(c))) return true;
    } catch {
      /* unparsable piece: fall through to the warning */
    }
  }
  return false;
}

/** Heuristics for patterns that can backtrack catastrophically (ReDoS). */
export function redosRisks(pattern: string): string[] {
  const risks: string[] = [];
  const nested = [...pattern.matchAll(/\((?:[^()\\]|\\.)*[+*](?:[^()\\]|\\.)*\)[+*{]/g)];
  if (nested.some((m) => !separatedRepetition(m[0], /\\[pP]\{/.test(pattern))))
    risks.push("Nested quantifiers such as (a+)+ or (\\w*)* can backtrack exponentially on inputs that almost match (ReDoS).");
  if (/\(([^()|]+)\|\1\)[+*]/.test(pattern))
    risks.push("An alternation with overlapping branches inside a repeat, such as (a|a)*, can backtrack exponentially.");
  // Lookaheads at a ^ anchor each scan the input once, so their .* don't compound.
  const scanned = pattern.startsWith("^") ? pattern.replace(/\(\?[=!](?:[^()\\]|\\.)*\)/g, "") : pattern;
  if (/(\.\*|\.\+).*(\.\*|\.\+).*(\.\*|\.\+)/.test(scanned))
    risks.push("Several .* in one pattern can be slow on long inputs that don't match (polynomial backtracking).");
  return risks;
}
