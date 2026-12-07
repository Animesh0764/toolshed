import { ToolError } from "../../errors";

export interface Directive {
  type: "directive";
  name: string;
  args: string[];
  line: number;
  /** Present for block directives (`server { ... }`). */
  block?: Node[];
  /** Raw body for *_by_lua_block and similar, kept verbatim. */
  raw?: string;
  /** Comment on the same line after the directive. */
  trailing?: string;
}
export interface Comment {
  type: "comment";
  text: string;
  line: number;
}
export interface Blank {
  type: "blank";
}
export type Node = Directive | Comment | Blank;

/** Directive names that, when they start a new line inside another directive's arguments, mean a ";" is missing. */
const COMMON = new Set([
  "listen",
  "server_name",
  "root",
  "alias",
  "index",
  "location",
  "proxy_pass",
  "proxy_set_header",
  "return",
  "rewrite",
  "try_files",
  "add_header",
  "include",
  "error_page",
  "access_log",
  "error_log",
  "ssl_certificate",
  "ssl_certificate_key",
  "client_max_body_size",
  "server",
  "upstream",
  "set",
  "if",
  "fastcgi_pass",
  "expires",
  "gzip",
]);

type Tok = { t: "word" | "{" | "}" | ";" | "comment" | "nl"; v: string; line: number };

function tokenize(src: string): Tok[] {
  const toks: Tok[] = [];
  let line = 1;
  let i = 0;
  while (i < src.length) {
    const c = src[i] as string;
    if (c === "\n") {
      toks.push({ t: "nl", v: "", line });
      line++;
      i++;
    } else if (c === " " || c === "\t" || c === "\r") i++;
    else if (c === "#") {
      let j = i;
      while (j < src.length && src[j] !== "\n") j++;
      toks.push({ t: "comment", v: src.slice(i, j).trimEnd(), line });
      i = j;
    } else if (c === "{" || c === "}" || c === ";") {
      toks.push({ t: c, v: c, line });
      i++;
    } else {
      // A word: may contain quoted parts and ${var}; ends at whitespace, ; { } (outside quotes and ${}).
      const start = line;
      let j = i;
      let w = "";
      while (j < src.length) {
        const d = src[j] as string;
        if (d === '"' || d === "'") {
          let k = j + 1;
          while (k < src.length && src[k] !== d) {
            if (src[k] === "\\") k++;
            if (src[k] === "\n") line++;
            k++;
          }
          if (k >= src.length)
            throw new ToolError(
              "syntax_error",
              `Unterminated ${d === '"' ? "double" : "single"}-quoted string starting on line ${start}.`,
              { line: start, hint: "Close the quote, or escape it with a backslash." },
            );
          w += src.slice(j, k + 1);
          j = k + 1;
        } else if (d === "$" && src[j + 1] === "{") {
          const k = src.indexOf("}", j);
          if (k < 0) break;
          w += src.slice(j, k + 1);
          j = k + 1;
        } else if (d === "\\" && j + 1 < src.length) {
          w += src.slice(j, j + 2);
          j += 2;
        } else if (/[\s;{}]/.test(d) || (d === "#" && w === "")) break;
        else {
          w += d;
          j++;
        }
      }
      toks.push({ t: "word", v: w, line: start });
      i = j;
    }
  }
  return toks;
}

/** Read a balanced {...} body verbatim (for Lua blocks), starting after the opening brace. */
function rawBlock(src: string, toks: Tok[], openIdx: number): { raw: string; next: number } {
  // Find the matching closing token by brace depth over tokens; Lua strings with braces are rare enough to accept.
  let depth = 1;
  let k = openIdx + 1;
  for (; k < toks.length; k++) {
    const t = toks[k] as Tok;
    if (t.t === "{") depth++;
    if (t.t === "}" && --depth === 0) break;
  }
  if (depth)
    throw new ToolError("syntax_error", `Unclosed block opened on line ${(toks[openIdx] as Tok).line}.`, {
      line: (toks[openIdx] as Tok).line,
      hint: "Add the missing }.",
    });
  const lines = src.split("\n");
  const from = (toks[openIdx] as Tok).line;
  const to = (toks[k] as Tok).line;
  const body = lines.slice(from, to - 1);
  return { raw: body.join("\n"), next: k + 1 };
}

export function parse(src: string): Node[] {
  const toks = tokenize(src);
  let i = 0;
  const stack: { nodes: Node[]; open?: Directive }[] = [{ nodes: [] }];
  let cur: string[] = [];
  let curLines: number[] = [];
  let curLine = 0;
  const checkContinuation = () => {
    for (let k = 1; k < cur.length; k++)
      if (curLines[k] !== curLines[k - 1] && COMMON.has(cur[k] as string))
        throw new ToolError("syntax_error", `Missing ";" at the end of line ${curLines[k - 1]} (before "${cur[k]}").`, {
          line: curLines[k - 1],
          hint: "Every simple directive ends with a semicolon.",
        });
  };
  let nlRun = 0;
  const top = () => stack[stack.length - 1] as { nodes: Node[]; open?: Directive };
  const lastDirective = (): Directive | undefined => {
    const n = top().nodes.at(-1);
    return n?.type === "directive" ? n : undefined;
  };
  while (i < toks.length) {
    const t = toks[i] as Tok;
    if (t.t === "nl") {
      nlRun++;
      if (nlRun === 2 && !cur.length && top().nodes.length && top().nodes.at(-1)?.type !== "blank")
        top().nodes.push({ type: "blank" });
      i++;
      continue;
    }
    const prevNl = nlRun;
    nlRun = 0;
    if (t.t === "comment") {
      const last = lastDirective();
      if (!cur.length && prevNl === 0 && last && !last.block && last.line === t.line) last.trailing = t.v;
      else top().nodes.push({ type: "comment", text: t.v, line: t.line });
      i++;
    } else if (t.t === "word") {
      if (!cur.length) curLine = t.line;
      cur.push(t.v);
      curLines.push(t.line);
      i++;
    } else if (t.t === ";") {
      if (!cur.length)
        throw new ToolError("syntax_error", `Unexpected ";" on line ${t.line}.`, {
          line: t.line,
          hint: "Remove the extra semicolon.",
        });
      checkContinuation();
      top().nodes.push({ type: "directive", name: cur[0] as string, args: cur.slice(1), line: curLine });
      cur = [];
      curLines = [];
      i++;
    } else if (t.t === "{") {
      if (!cur.length)
        throw new ToolError("syntax_error", `Block without a directive name on line ${t.line}.`, {
          line: t.line,
          hint: "A { must follow a block directive such as server, location or http.",
        });
      checkContinuation();
      const d: Directive = { type: "directive", name: cur[0] as string, args: cur.slice(1), line: curLine, block: [] };
      cur = [];
      curLines = [];
      top().nodes.push(d);
      // OpenResty: *_by_lua_block bodies are Lua, not nginx syntax; keep them verbatim.
      if (d.name.endsWith("_by_lua_block")) {
        const r = rawBlock(src, toks, i);
        d.raw = r.raw;
        i = r.next;
      } else {
        stack.push({ nodes: d.block as Node[], open: d });
        i++;
      }
    } else if (t.t === "}") {
      if (cur.length)
        throw new ToolError("syntax_error", `Missing ";" after "${cur.join(" ")}" (line ${curLine}).`, {
          line: curLine,
          hint: "Every simple directive ends with a semicolon.",
        });
      if (stack.length === 1)
        throw new ToolError("syntax_error", `Unexpected "}" on line ${t.line}.`, {
          line: t.line,
          hint: "There's one closing brace too many.",
        });
      while (top().nodes.at(-1)?.type === "blank") top().nodes.pop();
      stack.pop();
      i++;
    }
  }
  if (cur.length)
    throw new ToolError("syntax_error", `Missing ";" after "${cur.join(" ")}" (line ${curLine}).`, {
      line: curLine,
      hint: "Every simple directive ends with a semicolon.",
    });
  if (stack.length > 1) {
    const open = top().open as Directive;
    throw new ToolError("syntax_error", `Unclosed "${open.name}" block opened on line ${open.line}.`, {
      line: open.line,
      hint: "Add the missing }.",
    });
  }
  return stack[0]?.nodes ?? [];
}

export function print(nodes: Node[], indent: string, depth = 0): string {
  const pad = indent.repeat(depth);
  const out: string[] = [];
  for (const n of nodes) {
    if (n.type === "blank") out.push("");
    else if (n.type === "comment") out.push(pad + n.text);
    else {
      const head = [n.name, ...n.args].join(" ");
      if (n.raw !== undefined) {
        const lines = n.raw.split("\n");
        const min = Math.min(...lines.filter((l) => l.trim()).map((l) => (l.match(/^\s*/) as RegExpMatchArray)[0].length));
        out.push(
          `${pad}${head} {`,
          ...lines.map((l) => (l.trim() ? pad + indent + l.slice(Number.isFinite(min) ? min : 0).trimEnd() : "")),
          `${pad}}`,
        );
      } else if (n.block) {
        out.push(`${pad}${head} {`);
        if (n.block.length) out.push(print(n.block, indent, depth + 1));
        out.push(`${pad}}`);
      } else out.push(`${pad}${head};${n.trailing ? ` ${n.trailing}` : ""}`);
    }
  }
  return out.join("\n");
}

/** Single-line form: comments dropped. */
export function minify(nodes: Node[]): string {
  return nodes
    .map((n) => {
      if (n.type !== "directive") return "";
      const head = [n.name, ...n.args].join(" ");
      if (n.raw !== undefined) return `${head}{\n${n.raw}\n}`;
      if (n.block) return `${head}{${minify(n.block)}}`;
      return `${head};`;
    })
    .join("");
}
