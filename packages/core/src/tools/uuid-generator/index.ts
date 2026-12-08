import { z } from "zod";
import { defineTool } from "../../define";
import { ToolError } from "../../errors";
import { bytesToHex } from "../../lib/base64url";

const CROCKFORD = "0123456789ABCDEFGHJKMNPQRSTVWXYZ";
/** 100-ns intervals between 1582-10-15 (Gregorian epoch, UUID v1/v6) and 1970-01-01. */
const GREGORIAN_OFFSET = 0x01b21dd213814000n;

const fmtUuid = (h: string) => `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20)}`;

function uuidV4(rnd: Uint8Array): string {
  const b = rnd.slice(0, 16);
  b[6] = ((b[6] as number) & 0x0f) | 0x40;
  b[8] = ((b[8] as number) & 0x3f) | 0x80;
  return fmtUuid(bytesToHex(b));
}

/** RFC 9562 §5.7, with rand_a used as a counter so a batch generated in one millisecond stays sorted. */
function uuidV7(ms: number, counter: number, rnd: Uint8Array): string {
  const b = new Uint8Array(16);
  let t = BigInt(ms);
  for (let i = 5; i >= 0; i--) {
    b[i] = Number(t & 0xffn);
    t >>= 8n;
  }
  b[6] = 0x70 | ((counter >> 8) & 0x0f);
  b[7] = counter & 0xff;
  b.set(rnd.slice(0, 8), 8);
  b[8] = ((b[8] as number) & 0x3f) | 0x80;
  return fmtUuid(bytesToHex(b));
}

function ulid(ms: number, rand: bigint): string {
  let n = (BigInt(ms) << 80n) | rand;
  let s = "";
  for (let i = 0; i < 26; i++) {
    s = CROCKFORD[Number(n & 31n)] + s;
    n >>= 5n;
  }
  return s;
}

const bigFrom = (bytes: Uint8Array) => BigInt(`0x${bytesToHex(bytes) || "0"}`);

interface Details {
  kind: string;
  version: number | null;
  variant: string;
  canonical: string;
  timestamp: string | null;
  notes: string[];
}

function inspect(raw: string): Details {
  const s = raw.trim();
  if (/^[0-9A-HJKMNP-TV-Z]{26}$/i.test(s) && !/^[0-9a-f]{26}$/i.test(s)) {
    let n = 0n;
    for (const c of s.toUpperCase()) n = n * 32n + BigInt(CROCKFORD.indexOf(c));
    if (n >> 128n) throw new ToolError("invalid_ulid", "ULID out of range: the first character must be 0–7.");
    const ms = Number(n >> 80n);
    return {
      kind: "ULID",
      version: null,
      variant: "n/a",
      canonical: s.toUpperCase(),
      timestamp: new Date(ms).toISOString(),
      notes: ["48-bit millisecond timestamp + 80 bits of randomness, Crockford base32. Sorts by creation time."],
    };
  }
  const hex = s
    .replace(/^urn:uuid:/i, "")
    .replace(/^\{|\}$/g, "")
    .replace(/-/g, "");
  if (!/^[0-9a-f]{32}$/i.test(hex))
    throw new ToolError("invalid_uuid", "That isn't a UUID or ULID.", {
      hint: "A UUID is 32 hex digits, usually 8-4-4-4-12 with hyphens. A ULID is 26 Crockford base32 characters.",
    });
  const h = hex.toLowerCase();
  const canonical = fmtUuid(h);
  if (/^0+$/.test(h))
    return { kind: "Nil UUID", version: null, variant: "n/a", canonical, timestamp: null, notes: ["All zeros (RFC 9562 §5.9)."] };
  if (/^f+$/.test(h))
    return { kind: "Max UUID", version: null, variant: "n/a", canonical, timestamp: null, notes: ["All ones (RFC 9562 §5.10)."] };
  const v = Number.parseInt(h[12] as string, 16);
  const varNibble = Number.parseInt(h[16] as string, 16);
  const variant =
    varNibble < 8
      ? "NCS (reserved)"
      : varNibble < 12
        ? "RFC 9562"
        : varNibble < 14
          ? "Microsoft (reserved)"
          : "future (reserved)";
  const notes: string[] = [];
  let timestamp: string | null = null;
  const names: Record<number, string> = {
    1: "time-based (MAC address)",
    2: "DCE security",
    3: "name-based (MD5)",
    4: "random",
    5: "name-based (SHA-1)",
    6: "reordered time-based",
    7: "Unix time-ordered",
    8: "custom",
  };
  if (variant === "RFC 9562") {
    if (v === 1 || v === 6) {
      const ts =
        v === 1
          ? (BigInt(`0x${h.slice(13, 16)}`) << 48n) | (BigInt(`0x${h.slice(8, 12)}`) << 32n) | BigInt(`0x${h.slice(0, 8)}`)
          : (BigInt(`0x${h.slice(0, 12)}`) << 12n) | BigInt(`0x${h.slice(13, 16)}`);
      const unix100ns = ts - GREGORIAN_OFFSET;
      timestamp = new Date(Number(unix100ns / 10000n)).toISOString();
      const node = h.slice(20);
      const multicast = (Number.parseInt(node.slice(0, 2), 16) & 1) === 1;
      notes.push(
        `Node: ${node.match(/../g)?.join(":")}${multicast ? " (random, multicast bit set)" : " (may be a real MAC address, which leaks the generating machine)"}.`,
      );
    } else if (v === 7) {
      timestamp = new Date(Number.parseInt(h.slice(0, 12), 16)).toISOString();
      notes.push(
        "The first 48 bits are a Unix millisecond timestamp, so v7 UUIDs sort by creation time and index well in B-trees.",
      );
    } else if (v === 4) notes.push("122 random bits. No timestamp or machine information.");
    else if (v === 3 || v === 5) notes.push("Derived from a namespace and a name; the same inputs always give the same UUID.");
  } else notes.push("The variant bits aren't the RFC 9562 variant, so the version field doesn't apply.");
  return {
    kind: variant === "RFC 9562" && names[v] ? `UUID v${v} (${names[v]})` : "UUID",
    version: variant === "RFC 9562" ? v : null,
    variant,
    canonical,
    timestamp,
    notes,
  };
}

export default defineTool({
  id: "uuid-generator",
  name: "UUID Generator (v4, v7, ULID)",
  short: "Generate UUID v4, v7 and ULIDs in bulk, or inspect one for its version and timestamp.",
  category: "generators",
  keywords: [
    "uuid generator",
    "uuid v7",
    "uuid v4",
    "ulid generator",
    "guid generator",
    "bulk uuid",
    "uuid decoder",
    "uuid timestamp",
  ],
  aliases: ["uuid", "guid", "ulid", "uuidv7"],
  runtime: "pure",
  input: z.object({
    value: z
      .string()
      .default("")
      .describe("UUID or ULID to inspect (leave empty to generate)")
      .meta({ widget: "text", placeholder: "0193b0a5-5c00-7…" }),
    kind: z.enum(["v7", "v4", "ulid"]).default("v7").describe("Generate"),
    count: z.number().int().min(1).max(1000).default(5).describe("How many"),
    uppercase: z.boolean().default(false).describe("Uppercase"),
    hyphens: z.boolean().default(true).describe("Hyphens (UUIDs)"),
  }),
  output: z.object({
    summary: z.string(),
    result: z.string().describe("Generated IDs, one per line (or the canonical form of the inspected ID)"),
    details: z
      .object({
        kind: z.string(),
        version: z.number().nullable(),
        variant: z.string(),
        canonical: z.string(),
        timestamp: z.string().nullable(),
        notes: z.array(z.string()),
      })
      .optional()
      .describe("Present when inspecting an ID"),
  }),
  primary: "value",
  async run({ value, kind: version, count, uppercase, hyphens }, ctx) {
    if (value.trim()) {
      const d = inspect(value);
      return { summary: `${d.kind}${d.timestamp ? ` · created ${d.timestamp}` : ""}`, result: d.canonical, details: d };
    }
    const ms = ctx.now().getTime();
    const ids: string[] = [];
    if (version === "v4") for (let i = 0; i < count; i++) ids.push(uuidV4(ctx.random(16)));
    else if (version === "v7") {
      const start = (ctx.random(2)[0] as number) << 2; // ≤ 1020, so +1000 stays within 12 bits
      for (let i = 0; i < count; i++) ids.push(uuidV7(ms, start + i, ctx.random(8)));
    } else {
      // Monotonic ULIDs (spec): random once, then increment within the same millisecond.
      let r = bigFrom(ctx.random(10)) & ~0xffffn;
      for (let i = 0; i < count; i++) ids.push(ulid(ms, r++));
    }
    const out = ids.map((id) => {
      let x = version !== "ulid" && !hyphens ? id.replace(/-/g, "") : id;
      x = uppercase ? x.toUpperCase() : version === "ulid" ? x : x.toLowerCase();
      return x;
    });
    const label = version === "ulid" ? "ULID" : `UUID ${version}`;
    return {
      summary: `${count} × ${label}${version === "v4" ? "" : `, sorted, timestamp ${new Date(ms).toISOString()}`}`,
      result: out.join("\n"),
    };
  },
  examples: [
    {
      name: "Generate UUID v7",
      input: {},
      expect: (o: unknown) => {
        const out = o as { result: string };
        const ids = out.result.split("\n");
        return (
          ids.length === 5 &&
          ids.every((id) => /^01a25d3f-ec00-7[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/.test(id)) &&
          [...ids].sort().join() === ids.join()
        );
      },
    },
    {
      name: "Inspect a v7 UUID",
      input: { value: "01a25d3f-ec00-7abc-8def-0123456789ab" },
      expect: {
        summary: "UUID v7 (Unix time-ordered) · created 2026-12-10T00:00:00.000Z",
        result: "01a25d3f-ec00-7abc-8def-0123456789ab",
        details: {
          kind: "UUID v7 (Unix time-ordered)",
          version: 7,
          variant: "RFC 9562",
          canonical: "01a25d3f-ec00-7abc-8def-0123456789ab",
          timestamp: "2026-12-10T00:00:00.000Z",
          notes: [
            "The first 48 bits are a Unix millisecond timestamp, so v7 UUIDs sort by creation time and index well in B-trees.",
          ],
        },
      },
    },
    {
      name: "Inspect a v1 UUID (RFC 9562 example)",
      input: { value: "C232AB00-9414-11EC-B3C8-9F6BDECED846" },
      expect: (o: unknown) => {
        const d = (o as { details: { version: number; timestamp: string } }).details;
        return d.version === 1 && d.timestamp === "2022-02-22T19:22:22.000Z";
      },
    },
    {
      name: "10 ULIDs",
      input: { kind: "ulid", count: 10 },
      expect: (o: unknown) => (o as { result: string }).result.split("\n").length === 10,
    },
  ],
  related: ["secret-generator", "timestamp-converter", "hash-generator", "number-base"],
  seo: {
    title: "UUID Generator - v4, v7 and ULID, bulk and decoder",
    description:
      "Generate UUID v7, UUID v4 and ULIDs in bulk with secure randomness, or paste any UUID or ULID to see its version, variant and embedded creation timestamp.",
    intro:
      "Generate up to 1,000 UUIDs or ULIDs at once, or paste one to decode it. v7 and ULIDs come out sorted, and everything is generated in your browser with crypto.getRandomValues.",
    body: `## What this tool does

It generates **UUID v7**, **UUID v4** and **ULID** identifiers, from 1 to 1,000 at a time, and it decodes any UUID or ULID you paste: version, variant, canonical form and, for time-based versions, the creation timestamp. Randomness comes from the Web Crypto API (\`crypto.getRandomValues\`), the same cryptographically secure source as \`crypto.randomUUID()\`.

## Which one should I use?

- **UUID v7** (RFC 9562, 2024) starts with a 48-bit Unix millisecond timestamp followed by random bits. IDs created later sort later, so they make good database primary keys: inserts go to the end of a B-tree index instead of random pages, which keeps PostgreSQL and MySQL indexes compact and fast. It's the default here.
- **UUID v4** is 122 random bits with no structure. Use it when the ID must not reveal when it was created.
- **ULID** has the same layout idea as v7 (48-bit time + 80 random bits) but is written as 26 Crockford base32 characters, such as \`01JEVH7W00…\`. It's shorter in URLs and sorts as a string.

Within one batch, v7 and ULID values are **monotonic**: the tool uses RFC 9562's counter method for v7 and the ULID spec's increment method, so a batch created in the same millisecond still sorts in generation order.

## Inspecting a UUID

Paste a UUID with or without hyphens, in braces or as a \`urn:uuid:\` URN. The tool reports the version and variant and extracts the timestamp from v1, v6 and v7 UUIDs (v1 and v6 count 100-nanosecond intervals since 1582-10-15). For v1 it also shows the node field, which is often the generating machine's MAC address, a privacy issue worth knowing about. The nil (all zeros) and max (all ones) UUIDs are recognized.

## Formatting

Choose uppercase or lowercase (RFC 9562 says to output lowercase but accept either), and drop the hyphens for systems that store UUIDs as 32 hex characters.

## From the terminal

\`toolshed uuid\` prints five v7 UUIDs, \`toolshed uuid --version v4 --count 100 --raw\` prints 100 v4 UUIDs one per line, and \`toolshed uuid 0193b0a5-…\` decodes one.`,
    faq: [
      {
        q: "Is UUID v7 better than v4 for database keys?",
        a: "Usually, yes. v7 values increase over time, so new rows go to the end of the index instead of random locations, which reduces page splits and index bloat. The trade-off is that the ID reveals its creation time to the millisecond.",
      },
      {
        q: "Can two generated UUIDs collide?",
        a: "In practice, no. A v4 UUID has 122 random bits; you'd need about 2.7 × 10^18 of them for a 50% chance of one collision. v7 has 74 random bits per millisecond.",
      },
      {
        q: "What's the difference between a UUID and a GUID?",
        a: "Nothing meaningful. GUID is Microsoft's name for the same 128-bit format. Some Microsoft tools display them in uppercase or in braces, which this tool accepts.",
      },
      {
        q: "Does the browser have a built-in UUID generator?",
        a: "crypto.randomUUID() creates v4 UUIDs. There's no built-in for v7 or ULID yet, which is what this tool adds.",
      },
    ],
  },
  since: "2026-12-05",
});
