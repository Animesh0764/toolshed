import { ToolError } from "../../errors";

export interface Column {
  name: string;
  /** Lower-cased base type without arguments: "varchar", "timestamp with time zone", "int". */
  type: string;
  /** Type arguments: varchar(255) → ["255"], numeric(10,2) → ["10","2"], enum('a','b') → ["a","b"]. */
  args: string[];
  array: boolean;
  unsigned: boolean;
  notNull: boolean;
  primary: boolean;
  unique: boolean;
  autoIncrement: boolean;
  /** Raw default expression as written. */
  default?: string;
  references?: ForeignKey;
  comment?: string;
}

export interface ForeignKey {
  columns: string[];
  table: string;
  refColumns: string[];
  onDelete?: string;
  onUpdate?: string;
  name?: string;
}

export interface Index {
  name?: string;
  columns: string[];
  unique: boolean;
}

export interface Table {
  schema?: string;
  name: string;
  columns: Column[];
  primaryKey: string[];
  uniques: Index[];
  indexes: Index[];
  foreignKeys: ForeignKey[];
  checks: number;
}

export interface Enum {
  name: string;
  values: string[];
}

type Tok = { v: string; up: string; kind: "word" | "str" | "num" | "punct" | "quoted"; line: number };

function tokenize(sql: string): Tok[] {
  const out: Tok[] = [];
  let i = 0;
  let line = 1;
  while (i < sql.length) {
    const c = sql[i] as string;
    if (c === "\n") {
      line++;
      i++;
    } else if (/\s/.test(c)) i++;
    else if (sql.startsWith("--", i) || c === "#") {
      while (i < sql.length && sql[i] !== "\n") i++;
    } else if (sql.startsWith("/*", i)) {
      const j = sql.indexOf("*/", i + 2);
      const end = j < 0 ? sql.length : j + 2;
      line += (sql.slice(i, end).match(/\n/g) ?? []).length;
      i = end;
    } else if (c === "'") {
      let j = i + 1;
      let v = "";
      for (;;) {
        if (j >= sql.length)
          throw new ToolError("syntax_error", `Unterminated string on line ${line}.`, {
            line,
            hint: "Close the single quote; double it ('') to include a quote.",
          });
        if (sql[j] === "'" && sql[j + 1] === "'") {
          v += "'";
          j += 2;
        } else if (sql[j] === "'") break;
        else v += sql[j++];
      }
      out.push({ v, up: v, kind: "str", line });
      i = j + 1;
    } else if (c === '"' || c === "`" || (c === "[" && /[A-Za-z_]/.test(sql[i + 1] ?? ""))) {
      const close = c === "[" ? "]" : c;
      const j = sql.indexOf(close, i + 1);
      if (j < 0)
        throw new ToolError("syntax_error", `Unterminated quoted identifier on line ${line}.`, { line, hint: `Close the ${c}.` });
      const v = sql.slice(i + 1, j);
      out.push({ v, up: v.toUpperCase(), kind: "quoted", line });
      i = j + 1;
    } else if (/[A-Za-z_]/.test(c)) {
      let j = i + 1;
      while (j < sql.length && /[\w$]/.test(sql[j] as string)) j++;
      const v = sql.slice(i, j);
      out.push({ v, up: v.toUpperCase(), kind: "word", line });
      i = j;
    } else if (/\d/.test(c) || (c === "-" && /\d/.test(sql[i + 1] ?? "") && /[(,\s]|DEFAULT$/i.test(out.at(-1)?.v ?? " "))) {
      let j = i + 1;
      while (j < sql.length && /[\d.eE]/.test(sql[j] as string)) j++;
      out.push({ v: sql.slice(i, j), up: sql.slice(i, j), kind: "num", line });
      i = j;
    } else if (sql.startsWith("::", i)) {
      out.push({ v: "::", up: "::", kind: "punct", line });
      i += 2;
    } else {
      out.push({ v: c, up: c, kind: "punct", line });
      i++;
    }
  }
  return out;
}

/** Looks like a column type: used to tell `key varchar(10)` (a column) from MySQL's `KEY idx (col)`. */
const TYPE_NAME =
  /^(VAR)?CHAR|^(TINY|SMALL|MEDIUM|BIG)?INT|^INTEGER$|TEXT$|^NUMERIC$|^DECIMAL$|^FLOAT|^DOUBLE$|^REAL$|^BIT$|^BINARY$|^VARBINARY$|^TIMESTAMP|^TIME$|^DATETIME$|^NVARCHAR$/;
const TYPE_WORDS = new Set(["VARYING", "PRECISION", "WITH", "WITHOUT", "TIME", "ZONE", "UNSIGNED", "ZEROFILL"]);

export function parseDdl(sql: string): { tables: Table[]; enums: Enum[]; skipped: string[] } {
  const toks = tokenize(sql);
  let p = 0;
  const peek = (o = 0) => toks[p + o];
  /** Keyword or punctuation match; quoted identifiers and strings never match a keyword. */
  const is = (up: string, o = 0) => peek(o)?.up === up && (peek(o)?.kind === "word" || peek(o)?.kind === "punct");
  const eat = (up: string): boolean => {
    if (!is(up)) return false;
    p++;
    return true;
  };
  const fail = (msg: string): never => {
    const line = peek()?.line ?? toks.at(-1)?.line ?? 1;
    throw new ToolError("syntax_error", `${msg} (line ${line}).`, {
      line,
      hint: "Paste CREATE TABLE statements; other statements are skipped.",
    });
  };
  const ident = (): string => {
    const t = peek();
    if (!t || (t.kind !== "word" && t.kind !== "quoted")) return fail(`Expected a name but found "${t?.v ?? "end of input"}"`);
    p++;
    return t.v;
  };
  /** schema.name → [schema, name] */
  const qname = (): [string | undefined, string] => {
    const a = ident();
    if (eat(".")) return [a, ident()];
    return [undefined, a];
  };
  const skipStatement = () => {
    let depth = 0;
    while (peek()) {
      const t = toks[p++] as Tok;
      if (t.v === "(") depth++;
      if (t.v === ")") depth--;
      if (t.v === ";" && depth <= 0 && t.kind === "punct") return;
    }
  };
  /** Raw text of a balanced expression until a stop token at depth 0. */
  const expr = (stops: string[]): string => {
    let depth = 0;
    const parts: string[] = [];
    while (peek()) {
      const t = peek() as Tok;
      // Always take the first token: DEFAULT NULL must not stop at the NULL keyword.
      if (
        parts.length &&
        depth === 0 &&
        (t.v === "," || t.v === ")" || t.v === ";" || (t.kind === "word" && stops.includes(t.up)))
      )
        break;
      if (!parts.length && (t.v === "," || t.v === ")" || t.v === ";")) break;
      if (t.v === "(") depth++;
      if (t.v === ")") depth--;
      parts.push(t.kind === "str" ? `'${t.v.replace(/'/g, "''")}'` : t.kind === "quoted" ? `"${t.v}"` : t.v);
      p++;
    }
    return parts
      .join(" ")
      .replace(/\s*([(),.])\s*/g, "$1")
      .replace(/,/g, ", ")
      .replace(/\s*::\s*/g, "::");
  };
  const parenList = (): string[] => {
    if (!eat("(")) fail('Expected "("');
    const items: string[] = [];
    while (!is(")")) {
      const t = peek();
      if (!t) fail('Missing ")"');
      items.push(t?.kind === "str" ? t.v : expr([]));
      if (t?.kind === "str") p++;
      eat(",");
    }
    p++;
    return items;
  };
  const unq = (c: string) => c.replace(/^"(.*)"$/, "$1");
  const refAction = (): string => {
    if (eat("CASCADE")) return "Cascade";
    if (eat("RESTRICT")) return "Restrict";
    if (eat("SET")) {
      if (eat("NULL")) return "SetNull";
      eat("DEFAULT");
      return "SetDefault";
    }
    if (eat("NO")) {
      eat("ACTION");
      return "NoAction";
    }
    return fail("Expected CASCADE, RESTRICT, SET NULL, SET DEFAULT or NO ACTION");
  };
  const references = (columns: string[]): ForeignKey => {
    const [, table] = qname();
    const refColumns = is("(") ? parenList().map(unq) : [];
    const fk: ForeignKey = { columns, table, refColumns };
    for (;;) {
      if (eat("ON")) {
        if (eat("DELETE")) fk.onDelete = refAction();
        else if (eat("UPDATE")) fk.onUpdate = refAction();
        else fail("Expected DELETE or UPDATE after ON");
      } else if (eat("MATCH")) p++;
      else if (eat("DEFERRABLE") || eat("INITIALLY") || eat("IMMEDIATE") || eat("DEFERRED")) {
        /* ignore */
      } else if (is("NOT") && is("DEFERRABLE", 1)) p += 2;
      else break;
    }
    return fk;
  };

  const tables: Table[] = [];
  const enums: Enum[] = [];
  const skipped: string[] = [];

  while (p < toks.length) {
    if (eat(";")) continue;
    const start = p;
    if (is("CREATE")) {
      p++;
      eat("OR") && eat("REPLACE");
      while (eat("TEMPORARY") || eat("TEMP") || eat("UNLOGGED") || eat("GLOBAL") || eat("LOCAL")) {}
      if (is("TYPE")) {
        p++;
        const [, name] = qname();
        if (eat("AS") && eat("ENUM")) {
          enums.push({ name, values: parenList() });
          skipStatement();
          continue;
        }
        skipped.push(`CREATE TYPE ${name}`);
        skipStatement();
        continue;
      }
      const unique = eat("UNIQUE");
      if (is("INDEX")) {
        p++;
        eat("CONCURRENTLY");
        if (eat("IF")) {
          eat("NOT");
          eat("EXISTS");
        }
        const name = is("ON") ? undefined : ident();
        if (!eat("ON")) fail('Expected "ON" in CREATE INDEX');
        eat("ONLY");
        const [, table] = qname();
        if (eat("USING")) p++;
        const cols = parenList().map((c) => c.replace(/\s+(ASC|DESC)$/i, "").replace(/^"(.*)"$/, "$1"));
        const t = tables.find((x) => x.name === table);
        if (t) (unique ? t.uniques : t.indexes).push({ ...(name ? { name } : {}), columns: cols, unique });
        else skipped.push(`index on unknown table ${table}`);
        skipStatement();
        continue;
      }
      if (!is("TABLE")) {
        skipped.push(
          toks
            .slice(start, Math.min(start + 3, toks.length))
            .map((t) => t.v)
            .join(" "),
        );
        skipStatement();
        continue;
      }
      p++;
      if (eat("IF")) {
        eat("NOT");
        eat("EXISTS");
      }
      const [schema, name] = qname();
      if (eat("AS")) {
        skipped.push(`CREATE TABLE ${name} AS …`);
        skipStatement();
        continue;
      }
      if (!eat("(")) fail(`Expected "(" after CREATE TABLE ${name}`);
      const t: Table = {
        ...(schema ? { schema } : {}),
        name,
        columns: [],
        primaryKey: [],
        uniques: [],
        indexes: [],
        foreignKeys: [],
        checks: 0,
      };
      while (!is(")")) {
        if (!peek()) fail(`Missing ")" at the end of CREATE TABLE ${name}`);
        let constraintName: string | undefined;
        if (eat("CONSTRAINT")) constraintName = ident();
        if (is("PRIMARY") && is("KEY", 1)) {
          p += 2;
          t.primaryKey = parenList().map((c) => c.replace(/^"(.*)"$/, "$1"));
        } else if (is("UNIQUE") && (is("(", 1) || is("KEY", 1) || is("INDEX", 1) || is("(", 2))) {
          p++;
          eat("KEY") || eat("INDEX");
          const n = is("(") ? constraintName : ident();
          t.uniques.push({
            ...(n ? { name: n } : {}),
            columns: parenList().map((c) => c.replace(/^"(.*)"$/, "$1")),
            unique: true,
          });
        } else if (is("FOREIGN") && is("KEY", 1)) {
          p += 2;
          const cols = parenList().map((c) => c.replace(/^"(.*)"$/, "$1"));
          if (!eat("REFERENCES")) fail('Expected "REFERENCES"');
          t.foreignKeys.push({ ...references(cols), ...(constraintName ? { name: constraintName } : {}) });
        } else if (is("CHECK")) {
          p++;
          parenList();
          t.checks++;
        } else if ((is("KEY") || is("INDEX")) && (is("(", 1) || (is("(", 2) && !TYPE_NAME.test(peek(1)?.up ?? "")))) {
          // MySQL inline index: KEY idx_name (col)
          p++;
          const n = is("(") ? undefined : ident();
          t.indexes.push({
            ...(n ? { name: n } : {}),
            columns: parenList().map((c) => c.replace(/^"(.*)"$/, "$1").replace(/\(\d+\)$/, "")),
            unique: false,
          });
        } else if (is("EXCLUDE")) {
          expr([]);
          t.checks++;
        } else {
          // Column definition
          const col: Column = {
            name: ident(),
            type: "",
            args: [],
            array: false,
            unsigned: false,
            notNull: false,
            primary: false,
            unique: false,
            autoIncrement: false,
          };
          const typeParts: string[] = [];
          if (peek()?.kind === "word" || peek()?.kind === "quoted") {
            const [, base] = qname();
            typeParts.push(base);
            while (peek()?.kind === "word" && TYPE_WORDS.has(peek()?.up as string)) {
              const w = (toks[p++] as Tok).up;
              if (w === "UNSIGNED") col.unsigned = true;
              else if (w !== "ZEROFILL") typeParts.push(w);
              if (is("(") && typeParts.length > 1) col.args = parenList();
            }
            if (is("(")) {
              col.args = parenList();
              while (peek()?.kind === "word" && TYPE_WORDS.has(peek()?.up as string)) {
                const w = (toks[p++] as Tok).up;
                if (w === "UNSIGNED") col.unsigned = true;
                else if (w !== "ZEROFILL") typeParts.push(w);
              }
            }
            while (is("[")) {
              p++;
              if (peek()?.kind === "num") p++;
              eat("]");
              col.array = true;
            }
            if (eat("ARRAY")) col.array = true;
          }
          col.type = typeParts.join(" ").toLowerCase();
          // Column constraints
          for (;;) {
            if (is(",") || is(")") || !peek()) break;
            if (eat("CONSTRAINT")) {
              ident();
              continue;
            }
            if (eat("NOT")) {
              if (eat("NULL")) col.notNull = true;
              continue;
            }
            if (eat("NULL")) continue;
            if (is("PRIMARY")) {
              p++;
              eat("KEY");
              col.primary = true;
              col.notNull = true;
              if (eat("ASC") || eat("DESC")) {
              }
              if (eat("AUTOINCREMENT")) col.autoIncrement = true;
              continue;
            }
            if (eat("UNIQUE")) {
              eat("KEY");
              col.unique = true;
              continue;
            }
            if (eat("AUTO_INCREMENT") || eat("AUTOINCREMENT")) {
              col.autoIncrement = true;
              continue;
            }
            if (eat("IDENTITY")) {
              col.autoIncrement = true;
              if (is("(")) parenList();
              continue;
            }
            if (eat("DEFAULT")) {
              col.default = expr([
                "NOT",
                "NULL",
                "PRIMARY",
                "UNIQUE",
                "REFERENCES",
                "CHECK",
                "CONSTRAINT",
                "COMMENT",
                "ON",
                "AUTO_INCREMENT",
                "GENERATED",
                "COLLATE",
              ]);
              continue;
            }
            if (eat("GENERATED")) {
              if (eat("ALWAYS") || (eat("BY") && eat("DEFAULT"))) {
                /* */
              }
              if (eat("AS")) {
                if (eat("IDENTITY")) {
                  col.autoIncrement = true;
                  if (is("(")) parenList();
                } else {
                  parenList();
                  eat("STORED") || eat("VIRTUAL");
                  col.comment = "generated column";
                }
              }
              continue;
            }
            if (eat("REFERENCES")) {
              col.references = references([col.name]);
              continue;
            }
            if (eat("CHECK")) {
              parenList();
              t.checks++;
              continue;
            }
            if (eat("COMMENT")) {
              const c = peek();
              if (c?.kind === "str") {
                col.comment = c.v;
                p++;
              }
              continue;
            }
            if (eat("COLLATE") || eat("CHARACTER") || eat("CHARSET")) {
              eat("SET");
              p++;
              continue;
            }
            if (eat("ON")) {
              // MySQL: ON UPDATE CURRENT_TIMESTAMP
              eat("UPDATE");
              expr([]);
              continue;
            }
            p++; // unknown modifier
          }
          if (col.primary) t.primaryKey = [col.name];
          if (col.references) t.foreignKeys.push(col.references);
          t.columns.push(col);
        }
        if (!eat(",") && !is(")")) fail(`Expected "," or ")" in CREATE TABLE ${name}, found "${peek()?.v}"`);
      }
      p++;
      skipStatement(); // table options: ENGINE=..., WITHOUT ROWID, etc.
      for (const c of t.columns) if (t.primaryKey.includes(c.name)) c.notNull = true;
      tables.push(t);
      continue;
    }
    if (is("ALTER") && is("TABLE", 1)) {
      p += 2;
      eat("ONLY");
      if (eat("IF")) eat("EXISTS");
      const [, name] = qname();
      const t = tables.find((x) => x.name === name);
      if (t && eat("ADD")) {
        let cname: string | undefined;
        if (eat("CONSTRAINT")) cname = ident();
        if (is("FOREIGN") && is("KEY", 1)) {
          p += 2;
          const cols = parenList().map((c) => c.replace(/^"(.*)"$/, "$1"));
          if (eat("REFERENCES")) t.foreignKeys.push({ ...references(cols), ...(cname ? { name: cname } : {}) });
        } else if (is("PRIMARY") && is("KEY", 1)) {
          p += 2;
          t.primaryKey = parenList().map((c) => c.replace(/^"(.*)"$/, "$1"));
          for (const c of t.columns) if (t.primaryKey.includes(c.name)) c.notNull = true;
        } else if (eat("UNIQUE")) {
          t.uniques.push({
            ...(cname ? { name: cname } : {}),
            columns: parenList().map((c) => c.replace(/^"(.*)"$/, "$1")),
            unique: true,
          });
        }
      } else skipped.push(`ALTER TABLE ${name}`);
      skipStatement();
      continue;
    }
    const first = peek()?.v ?? "";
    if (first)
      skipped.push(
        toks
          .slice(start, Math.min(start + 2, toks.length))
          .map((t) => t.v)
          .join(" "),
      );
    skipStatement();
  }
  return { tables, enums, skipped };
}
