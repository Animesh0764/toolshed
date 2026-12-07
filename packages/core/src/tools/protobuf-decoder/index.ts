import { z } from "zod";
import { defineTool } from "../../define";
import { ToolError } from "../../errors";
import { decodeTyped, type RType } from "./typed";
import { decodeMessage, type RawField, toJson, WireError } from "./wire";

const SAMPLE_PROTO = `syntax = "proto3";
package shop.v1;

message Order {
  int64 id = 1;
  string customer = 2;
  repeated Item items = 3;
  Status status = 4;
  double total = 5;

  enum Status {
    STATUS_UNSPECIFIED = 0;
    PAID = 1;
    SHIPPED = 2;
  }
}

message Item {
  string sku = 1;
  sint32 qty = 2;
}`;
// Order{ id: 1042, customer: "Asha Rao", items: [{sku:"TEE-M", qty:2}, {sku:"CAP", qty:-1}], status: PAID, total: 899.5 }
const SAMPLE_HEX =
  "08 92 08 12 08 41 73 68 61 20 52 61 6f 1a 09 0a 05 54 45 45 2d 4d 10 04 1a 07 0a 03 43 41 50 10 01 20 01 29 00 00 00 00 00 1c 8c 40";

function parseInput(data: string, encoding: string): { bytes: Uint8Array; detected: string } {
  const s = data.trim();
  const isHex = /^(0x)?[0-9a-f\s:,]+$/i.test(s) && s.replace(/^0x|[\s:,]/gi, "").length % 2 === 0;
  const isEsc = /\\x[0-9a-f]{2}|\\[0-7]{1,3}/i.test(s);
  const kind = encoding !== "auto" ? encoding : isEsc ? "escaped" : isHex ? "hex" : "base64";
  if (kind === "hex") {
    const h = s.replace(/^0x|[\s:,]/gi, "");
    if (!/^[0-9a-f]*$/i.test(h) || h.length % 2)
      throw new ToolError("bad_input", "That isn't valid hex: it needs an even number of 0-9/a-f digits.", {
        hint: "Spaces and colons between bytes are fine.",
      });
    return { bytes: Uint8Array.from(h.match(/../g) ?? [], (b) => Number.parseInt(b, 16)), detected: "hex" };
  }
  if (kind === "escaped") {
    const out: number[] = [];
    for (let i = 0; i < s.length; ) {
      const m = /^\\x([0-9a-f]{2})|^\\([0-7]{1,3})|^\\(.)/i.exec(s.slice(i));
      if (m) {
        out.push(
          m[1]
            ? Number.parseInt(m[1], 16)
            : m[2]
              ? Number.parseInt(m[2], 8)
              : (({ n: 10, r: 13, t: 9, "\\": 92, '"': 34, "'": 39 } as Record<string, number>)[m[3] as string] ??
                (m[3] as string).charCodeAt(0)),
        );
        i += m[0].length;
      } else {
        out.push(...new TextEncoder().encode(s[i] as string));
        i++;
      }
    }
    return { bytes: Uint8Array.from(out), detected: "escaped string" };
  }
  const b64 = s.replace(/\s/g, "").replace(/-/g, "+").replace(/_/g, "/").replace(/=+$/, "");
  if (!/^[A-Za-z0-9+/]*$/.test(b64) || b64.length % 4 === 1)
    throw new ToolError("bad_input", "That isn't hex, base64 or an escaped byte string.", {
      hint: "Paste bytes as hex (08 96 01), base64 (CJYB) or escapes (\\x08\\x96\\x01).",
    });
  const bin = atob(b64.padEnd(Math.ceil(b64.length / 4) * 4, "="));
  return { bytes: Uint8Array.from(bin, (c) => c.charCodeAt(0)), detected: "base64" };
}

/** gRPC wire framing: 1 byte compressed flag + 4 byte big-endian length, possibly several frames. */
function grpcFrames(b: Uint8Array): Uint8Array[] | undefined {
  const frames: Uint8Array[] = [];
  let p = 0;
  while (p < b.length) {
    if (p + 5 > b.length || (b[p] !== 0 && b[p] !== 1)) return undefined;
    const len = new DataView(b.buffer, b.byteOffset + p + 1, 4).getUint32(0, false);
    if (p + 5 + len > b.length) return undefined;
    if (b[p] === 1)
      throw new ToolError("compressed", "This gRPC frame is compressed (flag 1); decompress it first.", {
        hint: "Check the grpc-encoding header (usually gzip).",
      });
    frames.push(b.subarray(p + 5, p + 5 + len));
    p += 5 + len;
  }
  return frames.length ? frames : undefined;
}

function tree(fields: RawField[], indent = ""): string[] {
  const lines: string[] = [];
  for (const f of fields) {
    const v = f.value;
    const label = `${indent}${f.field} [${f.wire}]`;
    if (f.wire === "varint") {
      const extra = [
        v.int !== undefined && `int ${v.int}`,
        v.sint !== undefined && `sint ${v.sint}`,
        v.bool !== undefined && `bool ${v.bool}`,
      ]
        .filter(Boolean)
        .join(", ");
      lines.push(`${label} ${v.uint}${extra ? `  (${extra})` : ""}`);
    } else if (f.wire === "i64")
      lines.push(
        `${label} double ${v.double}, fixed64 ${v.fixed64}${v.sfixed64 !== undefined ? `, sfixed64 ${v.sfixed64}` : ""}`,
      );
    else if (f.wire === "i32")
      lines.push(`${label} float ${v.float}, fixed32 ${v.fixed32}${v.sfixed32 !== undefined ? `, sfixed32 ${v.sfixed32}` : ""}`);
    else {
      const parts = [
        v.string !== undefined && JSON.stringify(v.string),
        v.bytes !== undefined && `bytes ${v.bytes}`,
        v.packedVarints !== undefined && `packed varints [${(v.packedVarints as unknown[]).join(", ")}]`,
      ].filter(Boolean);
      lines.push(`${label} ${parts.join("  or  ")}${f.message ? `${parts.length ? "  or message:" : "message:"}` : ""}`);
      if (f.message) lines.push(...tree(f.message, `${indent}  `));
    }
  }
  return lines;
}

export default defineTool({
  id: "protobuf-decoder",
  name: "Protobuf Decoder",
  short: "Decode protobuf bytes with or without a .proto file: hex, base64 or gRPC frames to JSON.",
  category: "backend",
  keywords: [
    "protobuf decoder",
    "decode protobuf online",
    "protobuf to json",
    "protobuf without proto",
    "grpc message decoder",
    "protoc decode_raw",
    "protobuf hex decoder",
  ],
  aliases: ["protobuf", "proto", "pb"],
  runtime: "pure",
  sensitive: true,
  input: z.object({
    data: z
      .string()
      .describe("Encoded message (hex, base64 or \\x escapes)")
      .meta({ widget: "textarea", placeholder: "08 96 01" }),
    proto: z
      .string()
      .default("")
      .describe(".proto schema (optional: without it, fields are decoded by wire type)")
      .meta({ widget: "code", lang: "protobuf" }),
    messageType: z
      .string()
      .default("")
      .describe("Message type (e.g. shop.v1.Order; default: the first message)")
      .meta({ widget: "text" }),
    encoding: z.enum(["auto", "hex", "base64", "escaped"]).default("auto").describe("Input encoding"),
    grpc: z.enum(["auto", "on", "off"]).default("auto").describe("gRPC length-prefixed frames"),
  }),
  output: z.object({
    summary: z.string(),
    json: z.string(),
    tree: z.string().describe("Wire-level view"),
    warnings: z.array(z.string()),
  }),
  primary: "data",
  async run({ data, proto, messageType, encoding, grpc }) {
    if (!data.trim())
      throw new ToolError("empty_input", "Paste an encoded protobuf message.", {
        hint: "As hex (08 96 01), base64 (CJYB), or a string with \\x escapes.",
      });
    const { bytes, detected } = parseInput(data, encoding);
    const warnings: string[] = [];
    let messages = [bytes];
    if (grpc !== "off") {
      const frames = grpcFrames(bytes);
      if (
        frames &&
        (grpc === "on" || (bytes[0] === 0 && frames.reduce((a, f) => a + f.length + 5, 0) === bytes.length && bytes.length > 5))
      ) {
        // In auto mode only treat as gRPC when the frame header is unambiguous and the raw bytes don't parse as a message on their own.
        let rawOk = true;
        try {
          decodeMessage(bytes);
        } catch {
          rawOk = false;
        }
        if (grpc === "on" || !rawOk) {
          messages = frames;
          warnings.push(`Stripped ${frames.length} gRPC frame header${frames.length === 1 ? "" : "s"} (5 bytes each).`);
        }
      } else if (grpc === "on")
        throw new ToolError("bad_frame", "These bytes don't start with a valid gRPC frame header.", {
          hint: "A frame is 1 flag byte (0) + 4-byte big-endian length + message.",
        });
    }

    const raws = messages.map((m) => {
      try {
        return decodeMessage(m);
      } catch (e) {
        if (e instanceof WireError)
          throw new ToolError("bad_wire", `Not a valid protobuf message: ${e.message} at byte ${e.offset}.`, {
            hint: "Check the encoding (hex vs base64), and whether a length prefix or gRPC header needs removing.",
          });
        throw e;
      }
    });
    const treeText = raws
      .map((r, i) => (raws.length > 1 ? [`── message ${i + 1}`, ...tree(r)] : tree(r)).join("\n"))
      .join("\n\n");

    let json: unknown[];
    let typeName = "";
    if (proto.trim()) {
      const pb = (await import("protobufjs")).default;
      let root: InstanceType<typeof pb.Root>;
      try {
        root = pb.parse(proto, { keepCase: true }).root;
        root.resolveAll();
      } catch (e) {
        const msg = (e as Error).message;
        const line = Number(/line (\d+)/.exec(msg)?.[1]) || undefined;
        throw new ToolError("bad_proto", `The .proto file has an error: ${msg}`, {
          ...(line ? { line } : {}),
          hint: "Imports of other files aren't available here; paste the imported messages into the same schema.",
        });
      }
      const types: InstanceType<typeof pb.Type>[] = [];
      const walk = (ns: { nestedArray: unknown[] }) => {
        for (const n of ns.nestedArray) {
          if (n instanceof pb.Type) types.push(n);
          if ((n as { nestedArray?: unknown[] }).nestedArray) walk(n as { nestedArray: unknown[] });
        }
      };
      walk(root);
      if (!types.length)
        throw new ToolError("no_messages", "The .proto file doesn't define any message.", {
          hint: "Add a message definition, or clear the schema to decode by wire type.",
        });
      const wanted = messageType.trim().replace(/^\./, "");
      const type = wanted ? types.find((t) => t.fullName.replace(/^\./, "") === wanted || t.name === wanted) : types[0];
      if (!type)
        throw new ToolError("unknown_type", `No message named ${wanted} in the schema.`, {
          hint: `Available: ${types
            .map((t) => t.fullName.replace(/^\./, ""))
            .slice(0, 12)
            .join(", ")}.`,
        });
      typeName = type.fullName.replace(/^\./, "");
      if (!wanted && types.length > 1)
        warnings.push(`Decoded as ${typeName}, the first message in the schema; set the message type if that's wrong.`);
      json = messages.map((m, i) => {
        let obj: Record<string, unknown>;
        try {
          obj = decodeTyped(m, type as unknown as RType);
        } catch (e) {
          throw new ToolError("decode_failed", `The bytes don't match ${typeName}: ${(e as Error).message}.`, {
            hint: "Check the message type, or clear the schema to see the raw fields.",
          });
        }
        const known = new Set(type.fieldsArray.map((f) => f.id));
        const unknown = [...new Set((raws[i] as RawField[]).map((f) => f.field).filter((n) => !known.has(n)))];
        if (unknown.length)
          warnings.push(
            `Field number${unknown.length === 1 ? "" : "s"} ${unknown.join(", ")} ${unknown.length === 1 ? "isn't" : "aren't"} in ${typeName}: the schema may be older than the sender's.`,
          );
        return obj;
      });
    } else {
      json = raws.map(toJson);
      warnings.push(
        "Without a .proto, field names and exact types are unknown: numbers are field numbers, and each value shows its most likely reading. The wire view lists every interpretation.",
      );
    }
    const count = new Set(raws.flatMap((r) => r.map((f) => f.field))).size;
    return {
      summary: `${bytes.length} bytes (${detected})${messages.length > 1 ? ` · ${messages.length} gRPC frames` : ""} · ${count} field${count === 1 ? "" : "s"}${typeName ? ` · decoded as ${typeName}` : " · raw"}`,
      json: JSON.stringify(json.length === 1 ? json[0] : json, null, 2),
      tree: treeText,
      warnings: [...new Set(warnings)],
    };
  },
  examples: [
    {
      name: "With a .proto schema",
      input: { data: SAMPLE_HEX, proto: SAMPLE_PROTO, messageType: "shop.v1.Order" },
      expect: {
        summary: "44 bytes (hex) · 5 fields · decoded as shop.v1.Order",
        json: '{\n  "id": "1042",\n  "customer": "Asha Rao",\n  "items": [\n    {\n      "sku": "TEE-M",\n      "qty": 2\n    },\n    {\n      "sku": "CAP",\n      "qty": -1\n    }\n  ],\n  "status": "PAID",\n  "total": 899.5\n}',
        tree: '1 [varint] 1042  (sint 521)\n2 [len] "Asha Rao"\n3 [len] message:\n  1 [len] "TEE-M"\n  2 [varint] 4  (sint 2)\n3 [len] message:\n  1 [len] "CAP"\n  2 [varint] 1  (sint -1, bool true)\n4 [varint] 1  (sint -1, bool true)\n5 [i64] double 899.5, fixed64 4651123301492457472',
        warnings: [],
      },
    },
    {
      name: "Without a schema (base64)",
      input: { data: "CJIIEghBc2hhIFJhbxoJCgVURUUtTRAEGgcKA0NBUBABIAEpAAAAAAAcjEA=" },
      expect: (o: unknown) =>
        (o as { json: string }).json.startsWith('{\n  "1": 1042,\n  "2": "Asha Rao",\n  "3": [\n    {\n      "1": "TEE-M"'),
    },
  ],
  related: ["base64", "hex-encoder", "json-formatter", "curl-converter"],
  references: [
    { label: "Protocol Buffers: encoding", url: "https://protobuf.dev/programming-guides/encoding/" },
    {
      label: "gRPC over HTTP/2: length-prefixed messages",
      url: "https://github.com/grpc/grpc/blob/master/doc/PROTOCOL-HTTP2.md",
    },
  ],
  seo: {
    title: "Protobuf Decoder — to JSON, with or without a .proto",
    description:
      "Decode Protocol Buffers messages from hex, base64 or gRPC frames. Paste a .proto for typed JSON, or decode raw by wire type like protoc --decode_raw.",
    intro:
      "Paste protobuf bytes as hex or base64. With a .proto schema you get typed JSON with field names and enums; without one, every field is decoded by wire type.",
    body: `## Two ways to decode

**With a schema.** Paste the \`.proto\` definitions and, if there's more than one message, the type to decode as. The message is decoded with protobufjs and shown as JSON with field names, enum names, nested messages and repeated fields. 64-bit integers are shown as strings so they don't lose precision. Field numbers present in the bytes but missing from the schema are listed, which usually means your schema is older than the sender's.

**Without a schema.** Protobuf's wire format records each field's number and wire type, but not its name or exact type. Like \`protoc --decode_raw\`, the tool walks the bytes and shows every plausible reading: a varint as unsigned, signed (two's complement) and ZigZag \`sint\`, and as a bool when it's 0 or 1; 64-bit and 32-bit fields as double/float and fixed integers; length-delimited fields as a UTF-8 string, raw bytes, a nested message and packed repeated numbers when those parse. The JSON view picks the most likely reading for each field.

## Input formats

Bytes can be pasted as **hex** (\`08 96 01\`, \`0x089601\`, with spaces or colons), **base64** or base64url, or an **escaped string** (\`\\\\x08\\\\x96\\\\x01\`) as printed by many logs and debuggers. **gRPC** messages captured from HTTP/2 traffic carry a 5-byte header per message (a compression flag and a big-endian length); the tool detects and strips these, including several messages in one body. Compressed frames need decompressing first.

## Wire types

| Wire type | Used for |
| --- | --- |
| 0 varint | int32, int64, uint32, uint64, sint32, sint64, bool, enum |
| 1 i64 | fixed64, sfixed64, double |
| 2 len | string, bytes, nested messages, packed repeated fields |
| 5 i32 | fixed32, sfixed32, float |

Group wire types (3 and 4) are deprecated proto2 features and are reported as errors.

## Privacy

Captured messages often contain personal data or tokens. Decoding runs entirely in your browser, and inputs aren't kept in share links.`,
    faq: [
      {
        q: "How do I decode protobuf without the .proto file?",
        a: "Paste the bytes and leave the schema empty. Fields are shown by number with every possible interpretation, the same information protoc --decode_raw prints.",
      },
      {
        q: "Why is my int64 shown as a string?",
        a: "JavaScript numbers lose precision above 2^53, so 64-bit integers are shown as strings, the same convention protobuf's JSON mapping uses.",
      },
      {
        q: "How do I decode a gRPC message?",
        a: "Paste the HTTP/2 DATA payload; the 5-byte gRPC frame header is detected and removed, then the message is decoded. Set gRPC framing to on if detection guesses wrong.",
      },
    ],
  },
  since: "2026-12-05",
});
