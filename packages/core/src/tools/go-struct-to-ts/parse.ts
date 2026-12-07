import { ToolError } from "../../errors";

/** A parsed Go type expression. */
export type GoType =
  | { k: "name"; name: string } // int, string, time.Time, MyType
  | { k: "ptr"; elem: GoType }
  | { k: "slice"; elem: GoType }
  | { k: "array"; len: string; elem: GoType }
  | { k: "map"; key: GoType; value: GoType }
  | { k: "struct"; fields: GoField[] }
  | { k: "iface" } // interface{} / any
  | { k: "other"; text: string }; // chan, func: not JSON-serializable

export interface GoField {
  /** Field names (Go allows `A, B int`); empty for embedded fields. */
  names: string[];
  type: GoType;
  tag: string;
  comment?: string;
  line: number;
}

export interface GoDecl {
  name: string;
  type: GoType;
  comment?: string;
  /** `type A = B` vs `type A B`. */
  alias: boolean;
  /** Generic type parameter names: `type Page[T any]` → ["T"]. */
  params: string[];
}

type Tok = { v: string; line: number; kind: "id" | "punct" | "str" | "comment" | "nl" };

function tokenize(src: string): Tok[] {
  const out: Tok[] = [];
  let line = 1;
  let i = 0;
  while (i < src.length) {
    const c = src[i] as string;
    if (c === "\n") {
      out.push({ v: "\n", line, kind: "nl" });
      line++;
      i++;
    } else if (/\s/.test(c)) i++;
    else if (src.startsWith("//", i)) {
      const j = src.indexOf("\n", i);
      const end = j < 0 ? src.length : j;
      out.push({ v: src.slice(i + 2, end).trim(), line, kind: "comment" });
      i = end;
    } else if (src.startsWith("/*", i)) {
      const j = src.indexOf("*/", i + 2);
      const end = j < 0 ? src.length : j + 2;
      const text = src.slice(i + 2, j < 0 ? src.length : j);
      out.push({ v: text.trim(), line, kind: "comment" });
      line += (text.match(/\n/g) ?? []).length;
      i = end;
    } else if (c === "`" || c === '"') {
      let j = i + 1;
      while (j < src.length && src[j] !== c) {
        if (c === '"' && src[j] === "\\") j++;
        j++;
      }
      if (j >= src.length)
        throw new ToolError("syntax_error", `Unterminated ${c === "`" ? "raw string (struct tag)" : "string"} on line ${line}.`, {
          line,
          hint: "Close the backtick or quote.",
        });
      out.push({ v: src.slice(i + 1, j), line, kind: "str" });
      line += (src.slice(i, j).match(/\n/g) ?? []).length;
      i = j + 1;
    } else if (/[A-Za-z_\p{L}]/u.test(c)) {
      let j = i + 1;
      while (j < src.length && /[\w\p{L}.]/u.test(src[j] as string)) j++;
      out.push({ v: src.slice(i, j), line, kind: "id" });
      i = j;
    } else if (/\d/.test(c)) {
      let j = i + 1;
      while (j < src.length && /\w/.test(src[j] as string)) j++;
      out.push({ v: src.slice(i, j), line, kind: "id" });
      i = j;
    } else if (src.startsWith("...", i)) {
      out.push({ v: "...", line, kind: "punct" });
      i += 3;
    } else {
      out.push({ v: c, line, kind: "punct" });
      i++;
    }
  }
  return out;
}

export function parseGo(src: string): GoDecl[] {
  const toks = tokenize(src);
  let p = 0;
  const peek = (o = 0) => toks[p + o];
  const skipNl = () => {
    while (peek()?.kind === "nl") p++;
  };
  const fail = (msg: string): never => {
    const t = peek() ?? toks.at(-1);
    throw new ToolError("syntax_error", `${msg} (line ${t?.line ?? 1}).`, {
      line: t?.line ?? 1,
      hint: 'Paste Go type declarations such as: type User struct { ID int `json:"id"` }',
    });
  };
  const expect = (v: string) => {
    skipNl();
    if (peek()?.v !== v) fail(`Expected "${v}" but found "${peek()?.v ?? "end of input"}"`);
    p++;
  };

  const parseType = (): GoType => {
    skipNl();
    const t = peek();
    if (!t) return fail("Expected a type");
    if (t.v === "*") {
      p++;
      return { k: "ptr", elem: parseType() };
    }
    if (t.v === "[") {
      p++;
      if (peek()?.v === "]") {
        p++;
        return { k: "slice", elem: parseType() };
      }
      let len = "";
      while (peek() && peek()?.v !== "]") len += (toks[p++] as Tok).v;
      expect("]");
      return { k: "array", len, elem: parseType() };
    }
    if (t.v === "map") {
      p++;
      expect("[");
      const key = parseType();
      expect("]");
      return { k: "map", key, value: parseType() };
    }
    if (t.v === "struct") {
      p++;
      return { k: "struct", fields: parseFields() };
    }
    if (t.v === "interface") {
      p++;
      expect("{");
      let depth = 1;
      while (peek() && depth) {
        const v = (toks[p++] as Tok).v;
        if (v === "{") depth++;
        if (v === "}") depth--;
      }
      return { k: "iface" };
    }
    if (t.v === "any") {
      p++;
      return { k: "iface" };
    }
    if (t.v === "chan" || t.v === "func" || t.v === "<") {
      // Not serializable: consume to end of line.
      let text = "";
      while (peek() && peek()?.kind !== "nl" && peek()?.kind !== "str" && peek()?.v !== "}") text += `${(toks[p++] as Tok).v} `;
      return { k: "other", text: text.trim() };
    }
    if (t.kind === "id") {
      p++;
      let name = t.v;
      // Generic instantiation: Page[User]
      if (peek()?.v === "[" && peek(1)?.v !== "]") {
        let depth = 0;
        do {
          const v = (toks[p++] as Tok).v;
          if (v === "[") depth++;
          if (v === "]") depth--;
          name += v;
        } while (peek() && depth);
      }
      return { k: "name", name };
    }
    return fail(`Unexpected "${t.v}"`);
  };

  const parseFields = (): GoField[] => {
    expect("{");
    const fields: GoField[] = [];
    let pendingComment: string | undefined;
    for (;;) {
      const t = peek();
      if (!t) fail("Unclosed struct: missing }");
      if (t?.kind === "nl" || t?.v === ";") {
        p++;
        continue;
      }
      if (t?.kind === "comment") {
        pendingComment = pendingComment ? `${pendingComment}\n${t.v}` : t.v;
        p++;
        continue;
      }
      if (t?.v === "}") {
        p++;
        return fields;
      }
      const line = t?.line ?? 0;
      // Names: ident (, ident)* followed by a type; or an embedded type (ident or *ident or pkg.Ident) followed by tag/newline.
      const names: string[] = [];
      const save = p;
      if (peek()?.kind === "id") {
        names.push((toks[p++] as Tok).v);
        while (peek()?.v === ",") {
          p++;
          skipNl();
          names.push((toks[p++] as Tok).v);
        }
      }
      const next = peek();
      const embedded =
        !names.length ||
        (names.length === 1 &&
          (!next || next.kind === "nl" || next.kind === "str" || next.kind === "comment" || next.v === "}" || next.v === ";"));
      let type: GoType;
      if (embedded) {
        p = save;
        type = parseType();
        names.length = 0;
      } else type = parseType();
      let tag = "";
      if (peek()?.kind === "str") tag = (toks[p++] as Tok).v;
      let comment = pendingComment;
      pendingComment = undefined;
      if (peek()?.kind === "comment" && peek()?.line === line) comment = (toks[p++] as Tok).v;
      fields.push({ names, type, tag, line, ...(comment ? { comment } : {}) });
    }
  };

  const decls: GoDecl[] = [];
  let pendingComment: string | undefined;
  while (p < toks.length) {
    const t = peek() as Tok;
    if (t.kind === "nl") {
      p++;
      continue;
    }
    if (t.kind === "comment") {
      pendingComment = pendingComment ? `${pendingComment}\n${t.v}` : t.v;
      p++;
      continue;
    }
    if (t.v === "package" || t.v === "import") {
      p++;
      skipNl();
      if (peek()?.v === "(") {
        while (peek() && peek()?.v !== ")") p++;
        p++;
      } else while (peek() && peek()?.kind !== "nl") p++;
      pendingComment = undefined;
      continue;
    }
    if (t.v === "type") {
      p++;
      skipNl();
      const group = peek()?.v === "(";
      if (group) p++;
      do {
        skipNl();
        if (group && peek()?.kind === "comment") {
          pendingComment = (toks[p++] as Tok).v;
          continue;
        }
        if (group && peek()?.v === ")") {
          p++;
          break;
        }
        const name = peek();
        if (name?.kind !== "id") fail("Expected a type name after 'type'");
        p++;
        // Generic type parameters: type Page[T any, K comparable] struct; [K, V any] shares a constraint.
        const params: string[] = [];
        if (peek()?.v === "[") {
          let depth = 0;
          let segStart = true;
          let pendingNames: string[] = [];
          do {
            const tok = toks[p++] as Tok;
            if (tok.v === "[" || tok.v === "(") depth++;
            else if (tok.v === "]" || tok.v === ")") depth--;
            else if (depth === 1 && tok.v === ",") segStart = true;
            else if (depth === 1 && segStart && tok.kind === "id") {
              pendingNames.push(tok.v);
              segStart = false;
              // A name followed by "," without a constraint shares the next constraint.
              if (peek()?.v !== ",") {
                params.push(...pendingNames);
                pendingNames = [];
              }
            }
          } while (peek() && depth);
          params.push(...pendingNames);
        }
        const alias = peek()?.v === "=";
        if (alias) p++;
        decls.push({
          name: name?.v as string,
          type: parseType(),
          alias,
          params,
          ...(pendingComment ? { comment: pendingComment } : {}),
        });
        pendingComment = undefined;
      } while (group);
      continue;
    }
    if (t.v === "func" || t.v === "var" || t.v === "const") {
      // Skip other declarations. func: up to its body and through the balanced braces.
      // var/const: a parenthesized group, or one line (with balanced brackets for composite literals).
      const isFunc = t.v === "func";
      p++;
      let depth = 0;
      if (!isFunc && peek()?.v === "(") {
        do {
          const v = (toks[p++] as Tok).v;
          if (v === "(") depth++;
          if (v === ")") depth--;
        } while (peek() && depth);
      } else {
        let bodyStarted = false;
        while (peek()) {
          const tok = toks[p] as Tok;
          if (!isFunc && depth === 0 && tok.kind === "nl") break;
          if (tok.v === "{" || tok.v === "(" || tok.v === "[") {
            if (isFunc && tok.v === "{" && depth === 0) bodyStarted = true;
            depth++;
          }
          if (tok.v === "}" || tok.v === ")" || tok.v === "]") depth--;
          p++;
          if (isFunc && bodyStarted && depth === 0) break;
        }
      }
      pendingComment = undefined;
      continue;
    }
    fail(`Unexpected "${t.v}"; expected a type declaration`);
  }
  return decls;
}
