/**
 * Schema-aware decoding without code generation. protobufjs compiles decoders with `new Function`,
 * which the site's CSP (no 'unsafe-eval') forbids, so we only use its parser for reflection
 * and decode here. Output matches protobufjs `toObject(msg, { longs: String, enums: String,
 * bytes: String, defaults: false, arrays: false, oneofs: true })`.
 */

/** The subset of protobufjs reflection we use. */
export interface RField {
  name: string;
  id: number;
  type: string;
  repeated: boolean;
  map: boolean;
  keyType?: string;
  resolvedType: RType | REnum | null;
  partOf?: { name: string } | null;
}
export interface RType {
  fullName: string;
  fieldsArray: RField[];
  oneofsArray: { name: string; fieldsArray: RField[] }[];
}
export interface REnum {
  valuesById: Record<number, string>;
}
const isEnum = (t: unknown): t is REnum => typeof t === "object" && t !== null && "valuesById" in t;

class Reader {
  pos = 0;
  constructor(public buf: Uint8Array) {}
  varint(): bigint {
    let r = 0n;
    let s = 0n;
    for (let i = 0; i < 10; i++) {
      if (this.pos >= this.buf.length) throw new Error("truncated varint");
      const b = this.buf[this.pos++] as number;
      r |= BigInt(b & 0x7f) << s;
      if (!(b & 0x80)) return r;
      s += 7n;
    }
    throw new Error("varint too long");
  }
  bytes(n: number): Uint8Array {
    if (this.pos + n > this.buf.length) throw new Error(`length ${n} runs past the end`);
    const b = this.buf.subarray(this.pos, this.pos + n);
    this.pos += n;
    return b;
  }
  len(): Uint8Array {
    return this.bytes(Number(this.varint()));
  }
  skip(wt: number) {
    if (wt === 0) this.varint();
    else if (wt === 1) this.bytes(8);
    else if (wt === 2) this.len();
    else if (wt === 5) this.bytes(4);
    else throw new Error(`unsupported wire type ${wt}`);
  }
}

const VARINT = new Set(["int32", "int64", "uint32", "uint64", "sint32", "sint64", "bool", "enum"]);
const I64 = new Set(["fixed64", "sfixed64", "double"]);
const I32 = new Set(["fixed32", "sfixed32", "float"]);

function b64(b: Uint8Array): string {
  let s = "";
  for (const x of b) s += String.fromCharCode(x);
  return btoa(s);
}

function scalarFromVarint(type: string, v: bigint, field: RField): unknown {
  switch (type) {
    case "int32":
      return Number(BigInt.asIntN(32, v));
    case "uint32":
      return Number(BigInt.asUintN(32, v));
    case "int64":
      return BigInt.asIntN(64, v).toString();
    case "uint64":
      return BigInt.asUintN(64, v).toString();
    case "sint32": {
      const u = BigInt.asUintN(32, v);
      return Number(BigInt.asIntN(32, (u >> 1n) ^ -(u & 1n)));
    }
    case "sint64": {
      const u = BigInt.asUintN(64, v);
      return BigInt.asIntN(64, (u >> 1n) ^ -(u & 1n)).toString();
    }
    case "bool":
      return v !== 0n;
    default: {
      // enum
      const n = Number(BigInt.asIntN(32, v));
      const e = field.resolvedType;
      return isEnum(e) && e.valuesById[n] !== undefined ? e.valuesById[n] : n;
    }
  }
}

function scalarFromFixed(type: string, b: Uint8Array): unknown {
  const dv = new DataView(b.buffer, b.byteOffset, b.length);
  switch (type) {
    case "fixed64":
      return dv.getBigUint64(0, true).toString();
    case "sfixed64":
      return dv.getBigInt64(0, true).toString();
    case "double":
      return dv.getFloat64(0, true);
    case "fixed32":
      return dv.getUint32(0, true);
    case "sfixed32":
      return dv.getInt32(0, true);
    default:
      return dv.getFloat32(0, true);
  }
}

const utf8 = new TextDecoder();

function readValue(r: Reader, wt: number, field: RField, type: string): unknown[] {
  const resolved = field.resolvedType;
  const t = isEnum(resolved) ? "enum" : type;
  if (resolved && !isEnum(resolved)) {
    if (wt !== 2) throw new Error(`field ${field.name} expects a message`);
    return [decodeTyped(r.len(), resolved)];
  }
  if (t === "string") return [utf8.decode(r.len())];
  if (t === "bytes") return [b64(r.len())];
  if (VARINT.has(t)) {
    if (wt === 2) {
      // packed
      const inner = new Reader(r.len());
      const out: unknown[] = [];
      while (inner.pos < inner.buf.length) out.push(scalarFromVarint(t, inner.varint(), field));
      return out;
    }
    return [scalarFromVarint(t, r.varint(), field)];
  }
  const size = I64.has(t) ? 8 : I32.has(t) ? 4 : 0;
  if (!size) throw new Error(`unknown type ${type}`);
  if (wt === 2) {
    const inner = r.len();
    const out: unknown[] = [];
    for (let i = 0; i + size <= inner.length; i += size) out.push(scalarFromFixed(t, inner.subarray(i, i + size)));
    return out;
  }
  return [scalarFromFixed(t, r.bytes(size))];
}

export function decodeTyped(buf: Uint8Array, type: RType): Record<string, unknown> {
  const r = new Reader(buf);
  const out: Record<string, unknown> = {};
  const byId = new Map(type.fieldsArray.map((f) => [f.id, f]));
  while (r.pos < buf.length) {
    const tag = r.varint();
    const id = Number(tag >> 3n);
    const wt = Number(tag & 7n);
    const f = byId.get(id);
    if (!f) {
      r.skip(wt);
      continue;
    }
    if (f.map) {
      const entry = new Reader(r.len());
      let key: unknown;
      let value: unknown;
      const valueField: RField = { ...f, map: false, repeated: false };
      while (entry.pos < entry.buf.length) {
        const et = entry.varint();
        const eid = Number(et >> 3n);
        const ewt = Number(et & 7n);
        if (eid === 1) key = readValue(entry, ewt, { ...f, resolvedType: null, map: false }, f.keyType as string)[0];
        else if (eid === 2) value = readValue(entry, ewt, valueField, f.type)[0];
        else entry.skip(ewt);
      }
      if (out[f.name] === undefined) out[f.name] = {};
      const m = out[f.name] as Record<string, unknown>;
      m[String(key ?? (f.keyType === "string" ? "" : f.keyType === "bool" ? false : 0))] = value ?? defaultFor(f);
      continue;
    }
    const values = readValue(r, wt, f, f.type);
    if (f.repeated) {
      const list = (out[f.name] as unknown[] | undefined) ?? [];
      list.push(...values);
      out[f.name] = list;
    } else {
      out[f.name] = values.at(-1);
      if (f.partOf) {
        // A later field of the same oneof clears the earlier one.
        for (const other of type.oneofsArray.find((o) => o.name === f.partOf?.name)?.fieldsArray ?? [])
          if (other.name !== f.name) delete out[other.name];
      }
    }
  }
  for (const o of type.oneofsArray) {
    const set = o.fieldsArray.find((f) => out[f.name] !== undefined);
    if (set) out[o.name] = set.name;
  }
  // Field order as declared, like protobufjs toObject.
  const ordered: Record<string, unknown> = {};
  for (const f of type.fieldsArray)
    if (out[f.name] !== undefined && !(Array.isArray(out[f.name]) && !(out[f.name] as unknown[]).length))
      ordered[f.name] = out[f.name];
  for (const o of type.oneofsArray) if (out[o.name] !== undefined) ordered[o.name] = out[o.name];
  return ordered;
}

function defaultFor(f: RField): unknown {
  if (f.resolvedType && !isEnum(f.resolvedType)) return {};
  if (isEnum(f.resolvedType)) return f.resolvedType.valuesById[0] ?? 0;
  if (f.type === "string") return "";
  if (f.type === "bytes") return "";
  if (f.type === "bool") return false;
  if (/64/.test(f.type)) return "0";
  return 0;
}
