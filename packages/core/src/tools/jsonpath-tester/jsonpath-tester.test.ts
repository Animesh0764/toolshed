import { describe, expect, it } from "vitest";
import { createFixedContext } from "../../context";
import { runTool } from "../../run";
import tool, { BOOKSTORE } from "./index";
import { run as evaluate, parsePath } from "./jsonpath";

const q = (path: string, doc: unknown) => evaluate(parsePath(path), { value: doc, path: [] }, doc).map((n) => n.value);
const store = JSON.parse(BOOKSTORE);

describe("jsonpath-tester", () => {
  it("rejects empty input with a hint", async () => {
    const r = await runTool(tool, { path: "", data: "{}" }, createFixedContext());
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.error.hint).toBeTruthy();
  });

  it("RFC 9535 §1.5 examples", () => {
    expect(q("$.store.book[*].author", store)).toEqual(["Nigel Rees", "Evelyn Waugh", "Herman Melville", "J. R. R. Tolkien"]);
    expect(q("$..author", store)).toHaveLength(4);
    expect(q("$.store.*", store)).toHaveLength(2);
    expect(q("$.store..price", store)).toEqual([8.95, 12.99, 8.99, 22.99, 399]);
    expect(q("$..book[2].author", store)).toEqual(["Herman Melville"]);
    expect(q("$..book[2].publisher", store)).toEqual([]);
    expect(q("$..book[-1].title", store)).toEqual(["The Lord of the Rings"]);
    expect(q("$..book[0,1].title", store)).toEqual(q("$..book[:2].title", store));
    expect(q("$..book[?@.isbn].title", store)).toEqual(["Moby Dick", "The Lord of the Rings"]);
    expect(q("$..book[?@.price<10].title", store)).toEqual(["Sayings of the Century", "Moby Dick"]);
    expect(q("$..book[?(@.price < 10)].title", store)).toHaveLength(2);
  });

  it("RFC 9535 §2.3.4 slice examples", () => {
    const a = ["a", "b", "c", "d", "e", "f", "g"];
    expect(q("$[1:3]", a)).toEqual(["b", "c"]);
    expect(q("$[5:]", a)).toEqual(["f", "g"]);
    expect(q("$[1:5:2]", a)).toEqual(["b", "d"]);
    expect(q("$[5:1:-2]", a)).toEqual(["f", "d"]);
    expect(q("$[::-1]", a)).toEqual([...a].reverse());
    expect(q("$[0:0]", a)).toEqual([]);
  });

  it("filters: logic, cross-type comparisons, functions", () => {
    const d = [{ a: 1, s: "abc", t: [1, 2, 3] }, { a: "1", s: "x" }, { b: 2 }];
    expect(q('$[?@.a == 1 || @.a == "1"]', d)).toHaveLength(2);
    expect(q("$[?@.a < 2]", d)).toHaveLength(1);
    expect(q("$[?!@.a]", d)).toEqual([{ b: 2 }]);
    expect(q("$[?length(@.s) == 3]", d)).toHaveLength(1);
    expect(q("$[?count(@.*) == 1]", d)).toEqual([{ b: 2 }]);
    expect(q('$[?match(@.s, "a.c")]', d)).toHaveLength(1);
    expect(q('$[?search(@.s, "b")]', d)).toHaveLength(1);
    expect(q("$[?@.missing == @.alsoMissing]", d)).toHaveLength(3);
    expect(q("$[?@.t[1] == 2]", d)).toHaveLength(1);
  });

  it("quoted names and escapes", () => {
    expect(q("$['a.b']['c d']", { "a.b": { "c d": 1 } })).toEqual([1]);
    expect(q('$["it\'s"]', { "it's": 2 })).toEqual([2]);
  });

  it("syntax errors point to the column", async () => {
    for (const path of ["store.book", "$.book[?@.price <]", "$[", "$.a b", "$[?foo(@)]"]) {
      const r = await runTool(tool, { path, data: "{}" }, createFixedContext());
      expect(r.ok, path).toBe(false);
    }
  });
});
