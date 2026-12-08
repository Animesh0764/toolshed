import { z } from "zod";
import { defineTool } from "../../define";
import { ToolError } from "../../errors";
import {
  type ByteEncoding,
  fromBytes,
  HASH_LABELS,
  type HashAlgo,
  hmacBytes,
  normalizeDigest,
  toBytes,
  WEAK,
} from "../../lib/digest";
import { timingSafeEqual } from "../../lib/timing-safe-equal";

const ALGOS = ["sha256", "sha1", "sha224", "sha384", "sha512", "sha3-256", "sha3-512", "md5"] as const;
const OUT_LEN: Record<(typeof ALGOS)[number], number> = {
  md5: 16,
  sha1: 20,
  sha224: 28,
  sha256: 32,
  sha384: 48,
  sha512: 64,
  "sha3-256": 32,
  "sha3-512": 64,
};

function encodeOut(bytes: Uint8Array, enc: "hex" | "base64" | "base64url"): string {
  if (enc === "base64url") return fromBytes(bytes, "base64").replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
  return fromBytes(bytes, enc);
}

export default defineTool({
  id: "hmac-generator",
  name: "HMAC Generator & Verifier",
  short: "Compute HMAC-SHA256 (and SHA-1/384/512, SHA-3, MD5) signatures and check an expected one.",
  category: "security",
  keywords: [
    "hmac sha256 generator",
    "hmac generator",
    "hmac sha256 online",
    "hmac sha512",
    "verify hmac signature",
    "hmac base64",
    "api request signing",
  ],
  aliases: ["hmac", "hmac-sha256"],
  runtime: "pure",
  sensitive: true,
  input: z.object({
    message: z
      .string()
      .describe("Message to sign")
      .meta({ widget: "textarea", exact: true, placeholder: "what do ya want for nothing?" }),
    key: z.string().describe("Secret key").meta({ widget: "text", secret: true, placeholder: "Jefe" }),
    algorithm: z.enum(ALGOS).default("sha256").describe("Hash"),
    keyEncoding: z.enum(["utf8", "hex", "base64"]).default("utf8").describe("Key is"),
    messageEncoding: z.enum(["utf8", "hex", "base64"]).default("utf8").describe("Message is"),
    outputEncoding: z.enum(["hex", "base64", "base64url"]).default("hex").describe("Signature encoding"),
    expected: z.string().default("").describe("Expected signature to check (optional)").meta({ widget: "text" }),
  }),
  output: z.object({
    summary: z.string(),
    valid: z.boolean().nullable(),
    result: z.string(),
    algorithm: z.string(),
    keyBytes: z.number(),
    messageBytes: z.number(),
    diagnostics: z.array(z.string()),
    warnings: z.array(z.string()),
  }),
  primary: "message",
  async run({ message, key, algorithm, keyEncoding, messageEncoding, outputEncoding, expected }) {
    if (!key) throw new ToolError("empty_key", "Enter the secret key.", { hint: "HMAC needs a key. Paste it in the key field." });
    const k = toBytes(key, keyEncoding, "key");
    const m = toBytes(message, messageEncoding, "message");
    const mac = await hmacBytes(algorithm, k, m);
    const result = encodeOut(mac, outputEncoding);
    const label = `HMAC-${HASH_LABELS[algorithm as HashAlgo]}`;
    const warnings: string[] = [];
    const diagnostics: string[] = [];
    if (k.length < OUT_LEN[algorithm])
      warnings.push(
        `The key is ${k.length} bytes. RFC 2104 recommends at least the hash output size (${OUT_LEN[algorithm]} bytes) for full strength.`,
      );
    if (WEAK.includes(algorithm as HashAlgo))
      warnings.push(`${label} is still considered secure as a MAC, but prefer HMAC-SHA256 for anything new.`);
    if (keyEncoding === "utf8" && /^(?:[0-9a-f]{2}){16,}$/i.test(key.trim()))
      warnings.push(
        "The key looks like hex. Many providers hand out hex-encoded secrets that must be decoded first; if so, set the key encoding to hex.",
      );

    let valid: boolean | null = null;
    if (expected.trim()) {
      const want = normalizeDigest(expected);
      const matches = (bytes: Uint8Array) =>
        timingSafeEqual(want, fromBytes(bytes, "hex")) || timingSafeEqual(want, fromBytes(bytes, "base64").replace(/=+$/, ""));
      valid = matches(mac);
      if (!valid) {
        const tries: [string, () => Promise<Uint8Array | undefined>][] = [
          [
            "the message without its trailing newline",
            async () =>
              /\r?\n$/.test(message)
                ? hmacBytes(algorithm, k, toBytes(message.replace(/\r?\n$/, ""), messageEncoding, "message"))
                : undefined,
          ],
          [
            "the key without surrounding whitespace",
            async () => (key.trim() !== key ? hmacBytes(algorithm, toBytes(key.trim(), keyEncoding, "key"), m) : undefined),
          ],
          ...(["utf8", "hex", "base64"] as ByteEncoding[])
            .filter((e) => e !== keyEncoding)
            .map((e): [string, () => Promise<Uint8Array | undefined>] => [
              `the key decoded as ${e}`,
              async () => {
                try {
                  return await hmacBytes(algorithm, toBytes(key, e, "key"), m);
                } catch {
                  return undefined;
                }
              },
            ]),
          ...ALGOS.filter((a) => a !== algorithm).map((a): [string, () => Promise<Uint8Array | undefined>] => [
            `HMAC-${HASH_LABELS[a as HashAlgo]}`,
            () => hmacBytes(a, k, m),
          ]),
        ];
        for (const [why, f] of tries) {
          const b = await f();
          if (b && matches(b)) {
            diagnostics.push(`The expected signature matches with ${why}.`);
            break;
          }
        }
        if (!diagnostics.length)
          diagnostics.push("No common variation matches. The key or the exact message bytes differ from what the signer used.");
      }
    }
    return {
      summary:
        valid === null
          ? `${label} · ${mac.length}-byte signature`
          : valid
            ? `${label} · signature matches`
            : `${label} · signature doesn't match`,
      valid,
      result,
      algorithm: label,
      keyBytes: k.length,
      messageBytes: m.length,
      diagnostics,
      warnings,
    };
  },
  examples: [
    {
      name: "RFC 4231 test case 2",
      input: { message: "what do ya want for nothing?", key: "Jefe" },
      expect: {
        summary: "HMAC-SHA-256 · 32-byte signature",
        valid: null,
        result: "5bdcc146bf60754e6a042426089575c75a003f089d2739839dec58b964ec3843",
        algorithm: "HMAC-SHA-256",
        keyBytes: 4,
        messageBytes: 28,
        diagnostics: [],
        warnings: ["The key is 4 bytes. RFC 2104 recommends at least the hash output size (32 bytes) for full strength."],
      },
    },
    {
      name: "Check a signature (hex key)",
      input: {
        message: '{"event":"order.paid","id":42}',
        key: "8f3c1a6b2e9d4f7a0c5b8e1d3f6a9c2b4e7d0a3c6f9b2e5d8a1c4f7b0e3d6a9c",
        keyEncoding: "hex",
        expected: "sha256=8515917a014fb484cddd26b329bb3797fe3c2f494f8b7b3937d3c34965914c2b",
      },
      expect: (o: unknown) => {
        const out = o as { valid: boolean; keyBytes: number; result: string };
        return (
          out.valid === true &&
          out.keyBytes === 32 &&
          out.result === "8515917a014fb484cddd26b329bb3797fe3c2f494f8b7b3937d3c34965914c2b"
        );
      },
    },
    {
      name: "Base64 signature, SHA-512",
      input: {
        message: "GET\n/v1/orders\n1733990400",
        key: "toolshed-demo-signing-key-32-bytes!!",
        algorithm: "sha512",
        outputEncoding: "base64",
      },
      expect: (o: unknown) => (o as { result: string }).result.length === 88,
    },
  ],
  related: ["hash-generator", "webhook-signature-verifier", "jwt-decoder", "base64", "secret-generator"],
  references: [
    { label: "RFC 2104: HMAC", url: "https://www.rfc-editor.org/rfc/rfc2104" },
    { label: "RFC 4231: HMAC-SHA-224/256/384/512 test vectors", url: "https://www.rfc-editor.org/rfc/rfc4231" },
    { label: "RFC 2202: HMAC-MD5 and HMAC-SHA-1 test cases", url: "https://www.rfc-editor.org/rfc/rfc2202" },
  ],
  seo: {
    title: "HMAC Generator - HMAC-SHA256 online, hex or base64",
    description:
      "Compute HMAC-SHA256, SHA-1, SHA-512, SHA-3 or MD5 signatures in your browser with a text, hex or base64 key, and check a signature you received.",
    intro:
      "Enter a message and a secret key to get its HMAC signature in hex, base64 or base64url, or paste a signature you received to check it. Keys never leave your browser.",
    body: `## What this tool does

HMAC (RFC 2104) combines a secret key with a hash function to produce a signature that only someone with the key can create. It's how webhooks, AWS SigV4, many payment APIs and signed cookies prove that a message is authentic and unmodified. This tool computes **HMAC-SHA256** by default, plus SHA-1, SHA-224, SHA-384, SHA-512, SHA3-256, SHA3-512 and MD5, and outputs hex, base64 or base64url.

## Check a signature

Paste the signature you received into **Expected signature**. Prefixes like \`sha256=\` are removed, hex is compared case-insensitively, and the comparison runs in constant time, as your server code should. If it doesn't match, the tool tries the usual mistakes and tells you which one explains the difference:

- the message has a **trailing newline** the signer didn't include,
- the key has **surrounding whitespace**,
- the key is **hex or base64** and should be decoded before use (or was decoded when it shouldn't be),
- the signer used a **different hash**.

## Key encoding matters

The same characters can mean different keys. \`8f3c…\` as text is 64 bytes of ASCII, while as hex it's 32 bytes, and the signatures differ completely. Providers' documentation usually says which form to use, and the tool warns when a text key looks like hex.

## Webhooks

For provider-specific webhook formats (Stripe's \`t=…,v1=…\`, Slack's \`v0:\` basestring, Shopify's base64 header), use the **webhook signature verifier**, which builds the signed content for you and diagnoses re-serialized bodies.

## Correctness

The implementation is tested against the RFC 4231 (SHA-2) and RFC 2202 (SHA-1, MD5) test vectors and cross-checked with Node's \`crypto\` module. Keys shorter than the hash output are allowed but flagged, since RFC 2104 recommends at least that length.

## From the terminal

\`toolshed hmac "message" --key "$SECRET" --raw\` prints only the signature. Add \`--expected <sig>\` to get exit code 0 for a match and 1 for a mismatch. Piped stdin is signed exactly as received, including a final newline.`,
    faq: [
      {
        q: "Why doesn't my HMAC match the one from my code?",
        a: "The bytes differ somewhere: a trailing newline, JSON that was re-serialized, a key used as text when it should be hex-decoded, or base64 vs hex output. Paste the expected signature and the tool tries these variations for you.",
      },
      {
        q: "Is HMAC-SHA1 or HMAC-MD5 still secure?",
        a: "As MACs they're not broken the way plain SHA-1 and MD5 are, because HMAC doesn't rely on collision resistance. Use HMAC-SHA256 for new systems anyway.",
      },
      {
        q: "How long should an HMAC key be?",
        a: "At least as long as the hash output: 32 random bytes for HMAC-SHA256. Longer keys than the hash's block size are hashed first, so they add no strength.",
      },
    ],
  },
  since: "2026-12-05",
});
