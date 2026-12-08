export type ArrayMode = "index" | "unordered" | "key";

export interface Change {
  op: "added" | "removed" | "changed";
  path: string;
  left?: unknown;
  right?: unknown;
}

export interface PatchOp {
  op: "add" | "remove" | "replace";
  path: string;
  value?: unknown;
}

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);

/** Canonical JSON (sorted keys) for equality and multiset comparison. */
export function canon(v: unknown): string {
  if (Array.isArray(v)) return `[${v.map(canon).join(",")}]`;
  if (isObj(v))
    return `{${Object.keys(v)
      .sort()
      .map((k) => `${JSON.stringify(k)}:${canon(v[k])}`)
      .join(",")}}`;
  return JSON.stringify(v) ?? "null";
}

const ident = /^[A-Za-z_$][A-Za-z0-9_$]*$/;
const childPath = (p: string, k: string) => (ident.test(k) ? `${p}.${k}` : `${p}[${JSON.stringify(k)}]`);
const ptr = (p: string, k: string | number) => `${p}/${String(k).replace(/~/g, "~0").replace(/\//g, "~1")}`;

export function diff(a: unknown, b: unknown, mode: ArrayMode, key: string): { changes: Change[]; patch: PatchOp[] } {
  const changes: Change[] = [];
  const patch: PatchOp[] = [];

  const walk = (x: unknown, y: unknown, path: string, pointer: string): void => {
    if (canon(x) === canon(y)) return;
    if (isObj(x) && isObj(y)) {
      for (const k of Object.keys(x)) {
        if (!Object.hasOwn(y, k)) {
          changes.push({ op: "removed", path: childPath(path, k), left: x[k] });
          patch.push({ op: "remove", path: ptr(pointer, k) });
        } else walk(x[k], y[k], childPath(path, k), ptr(pointer, k));
      }
      for (const k of Object.keys(y))
        if (!Object.hasOwn(x, k)) {
          changes.push({ op: "added", path: childPath(path, k), right: y[k] });
          patch.push({ op: "add", path: ptr(pointer, k), value: y[k] });
        }
      return;
    }
    if (Array.isArray(x) && Array.isArray(y)) {
      if (mode === "index") {
        const n = Math.min(x.length, y.length);
        for (let i = 0; i < n; i++) walk(x[i], y[i], `${path}[${i}]`, ptr(pointer, i));
        for (let i = x.length - 1; i >= n; i--) {
          changes.push({ op: "removed", path: `${path}[${i}]`, left: x[i] });
          patch.push({ op: "remove", path: ptr(pointer, i) });
        }
        for (let i = n; i < y.length; i++) {
          changes.push({ op: "added", path: `${path}[${i}]`, right: y[i] });
          patch.push({ op: "add", path: ptr(pointer, i), value: y[i] });
        }
        return;
      }
      // Match elements: by key field, or by identical content (unordered).
      const keyOf = (v: unknown, i: number) =>
        mode === "key" && isObj(v) && Object.hasOwn(v, key)
          ? `k:${canon(v[key])}`
          : mode === "key"
            ? `i:${i}:${canon(v)}`
            : canon(v);
      const pool = new Map<string, number[]>();
      y.forEach((v, j) => {
        const list = pool.get(keyOf(v, j)) ?? [];
        list.push(j);
        pool.set(keyOf(v, j), list);
      });
      const matched = new Set<number>();
      const removed: number[] = [];
      x.forEach((v, i) => {
        const j = pool.get(keyOf(v, i))?.shift();
        if (j === undefined) removed.push(i);
        else {
          matched.add(j);
          const label =
            mode === "key" && isObj(v) && Object.hasOwn(v, key) ? `${path}[${key}=${JSON.stringify(v[key])}]` : `${path}[${i}]`;
          walk(v, y[j], label, ptr(pointer, i));
        }
      });
      for (const i of [...removed].reverse()) {
        const v = x[i];
        changes.push({
          op: "removed",
          path:
            mode === "key" && isObj(v) && Object.hasOwn(v, key) ? `${path}[${key}=${JSON.stringify(v[key])}]` : `${path}[${i}]`,
          left: v,
        });
        patch.push({ op: "remove", path: ptr(pointer, i) });
      }
      y.forEach((v, j) => {
        if (matched.has(j)) return;
        changes.push({
          op: "added",
          path: mode === "key" && isObj(v) && Object.hasOwn(v, key) ? `${path}[${key}=${JSON.stringify(v[key])}]` : `${path}[+]`,
          right: v,
        });
        patch.push({ op: "add", path: ptr(pointer, "-"), value: v });
      });
      return;
    }
    changes.push({ op: "changed", path, left: x, right: y });
    patch.push({ op: "replace", path: pointer, value: y });
  };

  walk(a, b, "$", "");
  return { changes, patch };
}

/** RFC 6902 apply (add/remove/replace only), used by tests and to self-check. */
export function applyPatch(doc: unknown, ops: PatchOp[]): unknown {
  let root = structuredClone(doc);
  for (const op of ops) {
    if (op.path === "") {
      if (op.op === "remove") root = undefined;
      else root = structuredClone(op.value);
      continue;
    }
    const parts = op.path
      .slice(1)
      .split("/")
      .map((p) => p.replace(/~1/g, "/").replace(/~0/g, "~"));
    const last = parts.pop() as string;
    let target: unknown = root;
    // Own properties only: a JSON key named "__proto__" must not walk into or replace the prototype.
    for (const p of parts)
      target = Array.isArray(target) ? target[Number(p)] : Object.getOwnPropertyDescriptor(target as object, p)?.value;
    if (Array.isArray(target)) {
      const i = last === "-" ? target.length : Number(last);
      if (op.op === "add") target.splice(i, 0, structuredClone(op.value));
      else if (op.op === "remove") target.splice(i, 1);
      else target[i] = structuredClone(op.value);
    } else {
      const o = target as Record<string, unknown>;
      if (op.op === "remove") delete o[last];
      else
        Object.defineProperty(o, last, {
          value: structuredClone(op.value),
          writable: true,
          enumerable: true,
          configurable: true,
        });
    }
  }
  return root;
}
