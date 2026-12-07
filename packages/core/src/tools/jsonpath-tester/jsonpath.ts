/** RFC 9535 JSONPath: parser and evaluator (filters, slices, recursive descent, standard functions). */
import { ToolError } from "../../errors";

type J = unknown;
export interface Node {
  value: J;
  path: (string | number)[];
}

type Selector =
  | { k: "name"; name: string }
  | { k: "wild" }
  | { k: "index"; i: number }
  | { k: "slice"; start?: number; end?: number; step?: number }
  | { k: "filter"; expr: Expr };
interface Segment {
  descendant: boolean;
  selectors: Selector[];
}
type Expr =
  | { t: "or"; a: Expr; b: Expr }
  | { t: "and"; a: Expr; b: Expr }
  | { t: "not"; a: Expr }
  | { t: "cmp"; op: string; a: Expr; b: Expr }
  | { t: "lit"; v: J }
  | { t: "query"; rel: boolean; segs: Segment[] }
  | { t: "fn"; name: string; args: Expr[] };

const NOTHING = Symbol("nothing");

class Parser {
  i = 0;
  constructor(readonly s: string) {}
  err(msg: string): never {
    throw new ToolError("invalid_path", `${msg} at position ${this.i + 1}.`, {
      hint: "Examples: $.store.book[*].author, $..price, $.items[?@.qty > 2]",
      column: this.i + 1,
    });
  }
  ws() {
    while (/\s/.test(this.s[this.i] ?? "")) this.i++;
  }
  eat(t: string) {
    if (this.s.startsWith(t, this.i)) {
      this.i += t.length;
      return true;
    }
    return false;
  }
  expect(t: string) {
    if (!this.eat(t)) this.err(`Expected "${t}"`);
  }
  query(): Segment[] {
    const segs: Segment[] = [];
    for (;;) {
      this.ws();
      if (this.eat("..")) {
        if (this.s[this.i] === "[") segs.push({ descendant: true, selectors: this.bracket() });
        else if (this.eat("*")) segs.push({ descendant: true, selectors: [{ k: "wild" }] });
        else segs.push({ descendant: true, selectors: [{ k: "name", name: this.ident() }] });
      } else if (this.eat(".")) {
        if (this.eat("*")) segs.push({ descendant: false, selectors: [{ k: "wild" }] });
        else segs.push({ descendant: false, selectors: [{ k: "name", name: this.ident() }] });
      } else if (this.s[this.i] === "[") segs.push({ descendant: false, selectors: this.bracket() });
      else return segs;
    }
  }
  ident(): string {
    const m = /^[\p{L}_][\p{L}\p{N}_]*/u.exec(this.s.slice(this.i));
    if (!m) this.err("Expected a member name");
    this.i += m[0].length;
    return m[0];
  }
  str(): string {
    const q = this.s[this.i] as string;
    let j = this.i + 1;
    let out = "";
    while (j < this.s.length && this.s[j] !== q) {
      if (this.s[j] === "\\") {
        const n = this.s[j + 1] as string;
        if (n === "u") {
          out += String.fromCharCode(Number.parseInt(this.s.slice(j + 2, j + 6), 16));
          j += 6;
          continue;
        }
        out +=
          ({ b: "\b", f: "\f", n: "\n", r: "\r", t: "\t", "/": "/", "\\": "\\", "'": "'", '"': '"' } as Record<string, string>)[
            n
          ] ?? this.err(`Invalid escape \\${n}`);
        j += 2;
      } else out += this.s[j++];
    }
    if (j >= this.s.length) this.err("Unterminated string");
    this.i = j + 1;
    return out;
  }
  int(): number | undefined {
    const m = /^-?\d+/.exec(this.s.slice(this.i));
    if (!m) return undefined;
    this.i += m[0].length;
    return Number(m[0]);
  }
  bracket(): Selector[] {
    this.expect("[");
    const sels: Selector[] = [];
    do {
      this.ws();
      const c = this.s[this.i];
      if (c === "'" || c === '"') sels.push({ k: "name", name: this.str() });
      else if (this.eat("*")) sels.push({ k: "wild" });
      else if (this.eat("?")) sels.push({ k: "filter", expr: this.or() });
      else {
        const start = this.int();
        this.ws();
        if (this.eat(":")) {
          this.ws();
          const end = this.int();
          this.ws();
          let step: number | undefined;
          if (this.eat(":")) {
            this.ws();
            step = this.int();
          }
          sels.push({ k: "slice", start, end, step });
        } else if (start !== undefined) sels.push({ k: "index", i: start });
        else this.err("Expected a name, index, slice, * or filter");
      }
      this.ws();
    } while (this.eat(","));
    this.expect("]");
    return sels;
  }
  or(): Expr {
    let a = this.and();
    for (;;) {
      this.ws();
      if (!this.eat("||")) return a;
      a = { t: "or", a, b: this.and() };
    }
  }
  and(): Expr {
    let a = this.unary();
    for (;;) {
      this.ws();
      if (!this.eat("&&")) return a;
      a = { t: "and", a, b: this.unary() };
    }
  }
  unary(): Expr {
    this.ws();
    if (this.eat("!")) return { t: "not", a: this.unary() };
    if (this.eat("(")) {
      const e = this.or();
      this.ws();
      this.expect(")");
      return e;
    }
    const a = this.operand();
    this.ws();
    const op = /^(==|!=|<=|>=|<|>)/.exec(this.s.slice(this.i))?.[0];
    if (!op) return a;
    this.i += op.length;
    return { t: "cmp", op, a, b: this.operand() };
  }
  operand(): Expr {
    this.ws();
    const c = this.s[this.i];
    if (c === "'" || c === '"') return { t: "lit", v: this.str() };
    if (c === "@" || c === "$") {
      this.i++;
      return { t: "query", rel: c === "@", segs: this.query() };
    }
    const num = /^-?(0|[1-9]\d*)(\.\d+)?([eE][+-]?\d+)?/.exec(this.s.slice(this.i));
    if (num) {
      this.i += num[0].length;
      return { t: "lit", v: Number(num[0]) };
    }
    for (const [w, v] of [
      ["true", true],
      ["false", false],
      ["null", null],
    ] as const)
      if (this.eat(w)) return { t: "lit", v };
    const fn = /^([a-z][a-z0-9_]*)\(/.exec(this.s.slice(this.i));
    if (fn) {
      this.i += fn[0].length;
      const args: Expr[] = [];
      this.ws();
      if (!this.eat(")")) {
        do {
          args.push(this.or());
          this.ws();
        } while (this.eat(","));
        this.ws();
        this.expect(")");
      }
      if (!["length", "count", "match", "search", "value"].includes(fn[1] as string)) this.err(`Unknown function ${fn[1]}()`);
      return { t: "fn", name: fn[1] as string, args };
    }
    return this.err("Expected a value, @, $ or a function");
  }
}

const isObj = (v: J): v is Record<string, J> => typeof v === "object" && v !== null && !Array.isArray(v);

function children(n: Node): Node[] {
  if (Array.isArray(n.value)) return n.value.map((v, i) => ({ value: v, path: [...n.path, i] }));
  if (isObj(n.value))
    return Object.keys(n.value).map((k) => ({ value: (n.value as Record<string, J>)[k], path: [...n.path, k] }));
  return [];
}
function descendants(n: Node): Node[] {
  const out: Node[] = [n];
  for (const c of children(n)) out.push(...descendants(c));
  return out;
}

function select(n: Node, s: Selector, root: J): Node[] {
  const v = n.value;
  switch (s.k) {
    case "name":
      return isObj(v) && Object.hasOwn(v, s.name) ? [{ value: v[s.name], path: [...n.path, s.name] }] : [];
    case "wild":
      return children(n);
    case "index": {
      if (!Array.isArray(v)) return [];
      const i = s.i < 0 ? v.length + s.i : s.i;
      return i >= 0 && i < v.length ? [{ value: v[i], path: [...n.path, i] }] : [];
    }
    case "slice": {
      if (!Array.isArray(v)) return [];
      const len = v.length;
      const step = s.step ?? 1;
      if (step === 0) return [];
      const norm = (x: number) => (x >= 0 ? x : len + x);
      const out: Node[] = [];
      if (step > 0) {
        const lo = Math.min(Math.max(norm(s.start ?? 0), 0), len);
        const hi = Math.min(Math.max(norm(s.end ?? len), 0), len);
        for (let i = lo; i < hi; i += step) out.push({ value: v[i], path: [...n.path, i] });
      } else {
        const hi = Math.min(Math.max(norm(s.start ?? len - 1), -1), len - 1);
        const lo = Math.min(Math.max(norm(s.end ?? -len - 1), -1), len - 1);
        for (let i = hi; i > lo; i += step) out.push({ value: v[i], path: [...n.path, i] });
      }
      return out;
    }
    case "filter":
      return children(n).filter((c) => truthy(evalExpr(s.expr, c.value, root)));
  }
}

export function run(segs: Segment[], start: Node, root: J): Node[] {
  let nodes = [start];
  for (const seg of segs) {
    const next: Node[] = [];
    for (const n of nodes)
      for (const d of seg.descendant ? descendants(n) : [n]) for (const sel of seg.selectors) next.push(...select(d, sel, root));
    nodes = next;
  }
  return nodes;
}

/** Query results, tagged so they can't be confused with a JSON array value. */
const NL = Symbol("nodelist");
type NodeList = { [NL]: true; nodes: Node[] };
const isNL = (v: unknown): v is NodeList => typeof v === "object" && v !== null && NL in v;
type Val = J | typeof NOTHING | NodeList;
function evalExpr(e: Expr, cur: J, root: J): Val {
  switch (e.t) {
    case "lit":
      return e.v;
    case "query":
      return { [NL]: true, nodes: run(e.segs, { value: e.rel ? cur : root, path: [] }, root) } as NodeList;
    case "not":
      return !truthy(evalExpr(e.a, cur, root));
    case "and":
      return truthy(evalExpr(e.a, cur, root)) && truthy(evalExpr(e.b, cur, root));
    case "or":
      return truthy(evalExpr(e.a, cur, root)) || truthy(evalExpr(e.b, cur, root));
    case "cmp":
      return compare(e.op, single(evalExpr(e.a, cur, root)), single(evalExpr(e.b, cur, root)));
    case "fn": {
      const args = e.args.map((a) => evalExpr(a, cur, root));
      const one = (i: number) => single(args[i] as Val);
      switch (e.name) {
        case "length": {
          const v = one(0);
          if (typeof v === "string") return [...v].length;
          if (Array.isArray(v)) return v.length;
          if (isObj(v)) return Object.keys(v).length;
          return NOTHING;
        }
        case "count":
          return isNL(args[0]) ? args[0].nodes.length : NOTHING;
        case "value": {
          const a = args[0];
          return isNL(a) && a.nodes.length === 1 ? (a.nodes[0] as Node).value : NOTHING;
        }
        case "match":
        case "search": {
          const [v, re] = [one(0), one(1)];
          if (typeof v !== "string" || typeof re !== "string") return false;
          try {
            return new RegExp(e.name === "match" ? `^(?:${re})$` : re, "u").test(v);
          } catch {
            return false;
          }
        }
      }
      return NOTHING;
    }
  }
}

/** A query used as a comparable must yield exactly one node; otherwise it's "Nothing". */
function single(v: Val): J | typeof NOTHING {
  if (isNL(v)) return v.nodes.length === 1 ? (v.nodes[0] as Node).value : NOTHING;
  return v;
}
function truthy(v: Val): boolean {
  if (isNL(v)) return v.nodes.length > 0;
  return v === true;
}
function deepEq(a: J, b: J): boolean {
  if (a === b) return true;
  if (Array.isArray(a) && Array.isArray(b)) return a.length === b.length && a.every((x, i) => deepEq(x, b[i]));
  if (isObj(a) && isObj(b)) {
    const ka = Object.keys(a);
    return ka.length === Object.keys(b).length && ka.every((k) => Object.hasOwn(b, k) && deepEq(a[k], b[k]));
  }
  return false;
}
function compare(op: string, a: J | typeof NOTHING, b: J | typeof NOTHING): boolean {
  const eq = () => (a === NOTHING || b === NOTHING ? a === b : deepEq(a, b));
  const lt = () =>
    a !== NOTHING &&
    b !== NOTHING &&
    ((typeof a === "number" && typeof b === "number") || (typeof a === "string" && typeof b === "string")) &&
    (a as number) < (b as number);
  switch (op) {
    case "==":
      return eq();
    case "!=":
      return !eq();
    case "<":
      return lt();
    case "<=":
      return lt() || eq();
    case ">":
      return compare("<", b, a);
    default:
      return compare("<", b, a) || eq();
  }
}

export function parsePath(path: string): Segment[] {
  const p = new Parser(path.trim());
  if (!p.eat("$")) p.err('A JSONPath starts with "$"');
  const segs = p.query();
  p.ws();
  if (p.i < p.s.length) p.err(`Unexpected "${p.s[p.i]}"`);
  return segs;
}

/** RFC 9535 normalized path, e.g. $['store']['book'][0]. */
export const normalized = (path: (string | number)[]) =>
  `$${path.map((p) => (typeof p === "number" ? `[${p}]` : `['${p.replace(/\\/g, "\\\\").replace(/'/g, "\\'")}']`)).join("")}`;
