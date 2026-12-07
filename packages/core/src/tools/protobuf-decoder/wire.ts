/**
 * Schema-less protobuf wire-format decoder (https://protobuf.dev/programming-guides/encoding/).
 * Without a .proto the wire type tells us the size of each field but not its meaning,
 * so every plausible interpretation is shown.
 */

export interface RawField {
  field: number;
  wire: "varint" | "i64" | "len" | "i32" | "group";
  /** Byte offset of the tag in the input. */
  offset: number;
  /** Interpretations: uint, sint (ZigZag), bool, double, float, string, hex, message, packed… */
  value: Record<string, unknown>;
  /** Nested message, if the bytes parse as one. */
  message?: RawField[];
}

export class WireError extends Error {
  constructor(
    message: string,
    public offset: number,
  ) {
    super(message);
  }
}

function varint(buf: Uint8Array, pos: number): [bigint, number] {
  let result = 0n;
  let shift = 0n;
  for (let i = 0; i < 10; i++) {
    if (pos >= buf.length) throw new WireError("Truncated varint", pos);
    const b = buf[pos++] as number;
    result |= BigInt(b & 0x7f) << shift;
    if (!(b & 0x80)) return [result, pos];
    shift += 7n;
  }
  throw new WireError("Varint longer than 10 bytes", pos);
}

const toSigned64 = (u: bigint) => (u >= 1n << 63n ? u - (1n << 64n) : u);
const zigzag = (u: bigint) => (u >> 1n) ^ -(u & 1n);
const num = (b: bigint) =>
  b >= BigInt(Number.MIN_SAFE_INTEGER) && b <= BigInt(Number.MAX_SAFE_INTEGER) ? Number(b) : b.toString();
const hex = (b: Uint8Array) => Array.from(b, (x) => x.toString(16).padStart(2, "0")).join(" ");

const utf8 = new TextDecoder("utf-8", { fatal: true });
function asText(b: Uint8Array): string | undefined {
  try {
    const s = utf8.decode(b);
    // Mostly printable: allow tabs/newlines, reject other C0 controls.
    if (/[^\P{Cc}\t\n\r]/u.test(s)) return undefined;
    return s;
  } catch {
    return undefined;
  }
}

function packedVarints(b: Uint8Array): bigint[] | undefined {
  const out: bigint[] = [];
  let p = 0;
  try {
    while (p < b.length) {
      const [v, n] = varint(b, p);
      out.push(v);
      p = n;
    }
  } catch {
    return undefined;
  }
  return out.length > 1 ? out : undefined;
}

/** Decode a whole buffer as a message; throws WireError when it isn't one. */
export function decodeMessage(buf: Uint8Array, base = 0, depth = 0): RawField[] {
  const fields: RawField[] = [];
  let pos = 0;
  while (pos < buf.length) {
    const offset = base + pos;
    const [tag, p1] = varint(buf, pos);
    pos = p1;
    const field = Number(tag >> 3n);
    const wt = Number(tag & 7n);
    if (field < 1 || field > 536870911) throw new WireError(`Invalid field number ${field}`, offset);
    if (wt === 0) {
      const [v, p2] = varint(buf, pos);
      pos = p2;
      const value: Record<string, unknown> = { uint: num(v) };
      const s = toSigned64(v);
      if (s < 0n) value.int = num(s);
      if (v > 0n) value.sint = num(zigzag(v));
      if (v <= 1n) value.bool = v === 1n;
      fields.push({ field, wire: "varint", offset, value });
    } else if (wt === 1) {
      if (pos + 8 > buf.length) throw new WireError("Truncated 64-bit field", offset);
      const dv = new DataView(buf.buffer, buf.byteOffset + pos, 8);
      const u = dv.getBigUint64(0, true);
      const value: Record<string, unknown> = { fixed64: num(u), double: dv.getFloat64(0, true) };
      if (toSigned64(u) < 0n) value.sfixed64 = num(toSigned64(u));
      fields.push({ field, wire: "i64", offset, value });
      pos += 8;
    } else if (wt === 5) {
      if (pos + 4 > buf.length) throw new WireError("Truncated 32-bit field", offset);
      const dv = new DataView(buf.buffer, buf.byteOffset + pos, 4);
      const u = dv.getUint32(0, true);
      const value: Record<string, unknown> = { fixed32: u, float: Number(dv.getFloat32(0, true).toPrecision(7)) };
      if (u >= 0x80000000) value.sfixed32 = dv.getInt32(0, true);
      fields.push({ field, wire: "i32", offset, value });
      pos += 4;
    } else if (wt === 2) {
      const [lenB, p2] = varint(buf, pos);
      pos = p2;
      const len = Number(lenB);
      if (pos + len > buf.length) throw new WireError(`Length ${len} runs past the end of the data`, offset);
      const bytes = buf.subarray(pos, pos + len);
      const value: Record<string, unknown> = {};
      const f: RawField = { field, wire: "len", offset, value };
      const text = asText(bytes);
      let nested: RawField[] | undefined;
      if (len > 0 && depth < 32) {
        try {
          nested = decodeMessage(bytes, base + pos, depth + 1);
        } catch {
          nested = undefined;
        }
      }
      // Short printable strings often also parse as messages; prefer the string when it's readable text.
      // Priority: readable text, then a nested message, then raw bytes with packed readings.
      if (text !== undefined) value.string = text;
      if (nested) f.message = nested;
      if (text === undefined && !nested) value.bytes = hex(bytes);
      if (text === undefined && !nested) {
        const packed = packedVarints(bytes);
        if (packed) value.packedVarints = packed.map(num);
        if (len % 4 === 0 && len >= 8)
          value.packedFixed32 = Array.from({ length: len / 4 }, (_, i) =>
            new DataView(bytes.buffer, bytes.byteOffset + i * 4, 4).getUint32(0, true),
          );
      }
      fields.push(f);
      pos += len;
    } else if (wt === 3 || wt === 4) {
      throw new WireError(`Field ${field} uses the deprecated group wire type ${wt}`, offset);
    } else throw new WireError(`Invalid wire type ${wt} for field ${field}`, offset);
  }
  return fields;
}

/** Compact JSON view: field numbers as keys, repeated fields as arrays, best interpretation per field. */
export function toJson(fields: RawField[]): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const f of fields) {
    const v =
      f.message && !(f.value.string !== undefined && /[A-Za-z0-9 ]{2,}/.test(String(f.value.string)))
        ? toJson(f.message)
        : best(f);
    const k = String(f.field);
    if (k in out) {
      const prev = out[k];
      out[k] = Array.isArray(prev) && (prev as unknown[] & { __rep?: true }).__rep ? [...prev, v] : rep([prev, v]);
    } else out[k] = v;
  }
  // Strip markers.
  return JSON.parse(JSON.stringify(out));
}
function rep(a: unknown[]): unknown[] {
  return Object.assign(a, { __rep: true as const });
}
function best(f: RawField): unknown {
  const v = f.value;
  switch (f.wire) {
    case "varint":
      return v.uint;
    case "i64": {
      // A plausible double (0 or magnitude 1e-9..1e15) reads better than a huge integer.
      const d = v.double as number;
      return d === 0 || (Number.isFinite(d) && Math.abs(d) >= 1e-9 && Math.abs(d) < 1e15) ? d : v.fixed64;
    }
    case "i32":
      return v.fixed32;
    default:
      return v.string ?? v.bytes ?? v.packedVarints;
  }
}
