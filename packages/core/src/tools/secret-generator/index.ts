import { z } from "zod";
import { defineTool } from "../../define";
import { ToolError } from "../../errors";
import { bytesToBase64, bytesToHex } from "../../lib/base64url";

const LOWER = "abcdefghijklmnopqrstuvwxyz";
const UPPER = "ABCDEFGHIJKLMNOPQRSTUVWXYZ";
const DIGITS = "0123456789";
const SYMBOLS = "!#$%&*+-.:=?@^_~";
const AMBIGUOUS = /[Il1O0o]/g;

/** Uniform index in [0, n) from ctx.random, by rejection sampling (no modulo bias). */
function picker(random: (n: number) => Uint8Array) {
  let pool: Uint8Array = new Uint8Array(0);
  let at = 0;
  const byte = () => {
    if (at >= pool.length) {
      pool = random(256);
      at = 0;
    }
    return pool[at++] as number;
  };
  return (n: number): number => {
    if (n <= 256) {
      const limit = 256 - (256 % n);
      for (;;) {
        const b = byte();
        if (b < limit) return b % n;
      }
    }
    const limit = 65536 - (65536 % n);
    for (;;) {
      const v = (byte() << 8) | byte();
      if (v < limit) return v % n;
    }
  };
}

const strength = (bits: number) =>
  bits < 50 ? "weak" : bits < 80 ? "fair (fine behind rate limiting)" : bits < 128 ? "strong" : "very strong (≥128 bits)";

export default defineTool({
  id: "secret-generator",
  name: "Password & Secret Generator",
  short: "Generate passwords, API keys and hex or base64 secrets, with entropy in bits.",
  category: "security",
  keywords: [
    "password generator",
    "random secret generator",
    "api key generator",
    "random hex string",
    "jwt secret generator",
    "generate base64 secret",
    "secure random string",
  ],
  aliases: ["secret", "password", "passgen", "apikey"],
  runtime: "pure",
  sensitive: true,
  input: z.object({
    kind: z
      .enum(["password", "api-key", "hex", "base64url", "base64", "alphanumeric", "pin"])
      .default("password")
      .describe("Kind of secret"),
    length: z.number().int().min(4).max(256).default(24).describe("Length (characters; bytes for hex and base64)"),
    count: z.number().int().min(1).max(100).default(1).describe("How many"),
    lowercase: z
      .boolean()
      .default(true)
      .describe("Lowercase a–z")
      .meta({ showWhen: { kind: ["password"] } }),
    uppercase: z
      .boolean()
      .default(true)
      .describe("Uppercase A–Z")
      .meta({ showWhen: { kind: ["password"] } }),
    digits: z
      .boolean()
      .default(true)
      .describe("Digits 0–9")
      .meta({ showWhen: { kind: ["password"] } }),
    symbols: z
      .boolean()
      .default(true)
      .describe(`Symbols ${SYMBOLS}`)
      .meta({ showWhen: { kind: ["password"] } }),
    excludeAmbiguous: z
      .boolean()
      .default(false)
      .describe("Exclude look-alikes (I l 1 O 0 o)")
      .meta({ showWhen: { kind: ["password", "alphanumeric", "api-key"] } }),
    prefix: z
      .string()
      .max(32)
      .default("sk_")
      .describe("Prefix")
      .meta({ widget: "text", showWhen: { kind: ["api-key"] } }),
  }),
  output: z.object({
    summary: z.string(),
    result: z.string().describe("Generated secrets, one per line"),
    entropyBits: z.number().describe("Bits of entropy per secret"),
    strength: z.string(),
    alphabetSize: z.number(),
    warnings: z.array(z.string()),
  }),
  async run(i, ctx) {
    const pick = picker(ctx.random);
    const warnings: string[] = [];
    const make: () => string = (() => {
      switch (i.kind) {
        case "hex":
          return () => bytesToHex(ctx.random(i.length));
        case "base64":
          return () => bytesToBase64(ctx.random(i.length));
        case "base64url":
          return () => bytesToBase64(ctx.random(i.length)).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
        default: {
          let classes: string[];
          if (i.kind === "password") {
            classes = [i.lowercase && LOWER, i.uppercase && UPPER, i.digits && DIGITS, i.symbols && SYMBOLS].filter(
              Boolean,
            ) as string[];
            if (!classes.length)
              throw new ToolError("no_characters", "Select at least one character set.", {
                hint: "Turn on lowercase, uppercase, digits or symbols.",
              });
          } else if (i.kind === "pin") classes = [DIGITS];
          else classes = [LOWER, UPPER, DIGITS];
          if (i.excludeAmbiguous && i.kind !== "pin") classes = classes.map((c) => c.replace(AMBIGUOUS, "")).filter(Boolean);
          const alphabet = classes.join("");
          const requireEach = i.kind === "password" && i.length >= classes.length;
          return () => {
            for (;;) {
              let s = "";
              for (let n = 0; n < i.length; n++) s += alphabet[pick(alphabet.length)];
              // Rejection keeps the result uniform over passwords that contain every selected class.
              if (!requireEach || classes.every((c) => [...s].some((ch) => c.includes(ch))))
                return i.kind === "api-key" ? i.prefix + s : s;
            }
          };
        }
      }
    })();

    const alphabetSize =
      i.kind === "hex" || i.kind === "base64" || i.kind === "base64url"
        ? 256
        : i.kind === "pin"
          ? 10
          : (() => {
              const sets =
                i.kind === "password"
                  ? [i.lowercase && LOWER, i.uppercase && UPPER, i.digits && DIGITS, i.symbols && SYMBOLS]
                      .filter(Boolean)
                      .join("")
                  : LOWER + UPPER + DIGITS;
              return i.excludeAmbiguous ? sets.replace(AMBIGUOUS, "").length : sets.length;
            })();
    const entropyBits = Math.floor(i.length * Math.log2(alphabetSize));
    const secrets = Array.from({ length: i.count }, make);

    if (i.kind === "pin")
      warnings.push("PINs are only safe with strict attempt limits: a 6-digit PIN has 1,000,000 possibilities.");
    if (i.length < 32 && (i.kind === "hex" || i.kind.startsWith("base64")))
      warnings.push(`${i.length} bytes is ${entropyBits} bits. Use at least 32 bytes for HMAC and JWT signing secrets.`);
    if (i.kind === "password" && entropyBits < 64)
      warnings.push("Under 64 bits of entropy. Increase the length for anything that can be attacked offline.");

    const unit = i.kind === "hex" || i.kind.startsWith("base64") ? "bytes" : "characters";
    return {
      summary: `${i.count} × ${i.kind} · ${i.length} ${unit} · ${entropyBits} bits each · ${strength(entropyBits).split(" (")[0]}`,
      result: secrets.join("\n"),
      entropyBits,
      strength: strength(entropyBits),
      alphabetSize,
      warnings,
    };
  },
  examples: [
    {
      name: "24-character password",
      input: {},
      expect: (o: unknown) => {
        const out = o as { result: string; entropyBits: number };
        return (
          out.result.length === 24 &&
          out.entropyBits === 150 &&
          /[a-z]/.test(out.result) &&
          /[A-Z]/.test(out.result) &&
          /\d/.test(out.result)
        );
      },
    },
    {
      name: "32-byte hex secret (HMAC / JWT HS256)",
      input: { kind: "hex", length: 32 },
      expect: (o: unknown) =>
        /^[0-9a-f]{64}$/.test((o as { result: string }).result) && (o as { entropyBits: number }).entropyBits === 256,
    },
    {
      name: "API keys with a prefix",
      input: { kind: "api-key", length: 32, count: 3, prefix: "ts_live_" },
      expect: (o: unknown) => (o as { result: string }).result.split("\n").every((k) => /^ts_live_[A-Za-z0-9]{32}$/.test(k)),
    },
  ],
  related: ["uuid-generator", "hash-generator", "hmac-generator", "bcrypt", "jwt-decoder"],
  references: [
    {
      label: "NIST SP 800-63B: Digital Identity Guidelines (memorized secrets)",
      url: "https://pages.nist.gov/800-63-4/sp800-63b.html",
    },
    { label: "RFC 7518 §3.2: HMAC key size for HS256/384/512", url: "https://www.rfc-editor.org/rfc/rfc7518#section-3.2" },
    {
      label: "W3C Web Cryptography API: getRandomValues",
      url: "https://www.w3.org/TR/WebCryptoAPI/#Crypto-method-getRandomValues",
    },
  ],
  seo: {
    title: "Password & Secret Generator - API keys, hex, base64",
    description:
      "Generate strong passwords, API keys and hex or base64 secrets in your browser with crypto.getRandomValues. Shows entropy in bits; nothing is stored or sent.",
    intro:
      "Generate passwords, prefixed API keys, PINs and random hex or base64 secrets. Each comes with its entropy in bits, and everything is generated locally with the browser's cryptographic random number generator.",
    body: `## What this tool does

It creates random secrets of several kinds:

- **Passwords** from any combination of lowercase, uppercase, digits and symbols, with at least one character from each set you select.
- **API keys**: a prefix such as \`sk_\` or \`ts_live_\` followed by random letters and digits. Prefixes make leaked keys easy to recognize and let secret scanners find them.
- **Hex, base64 and base64url** secrets of a given number of random bytes, for HMAC keys, JWT HS256 secrets, session secrets, encryption keys and webhook signing secrets.
- **Alphanumeric** strings and numeric **PINs**.

You can generate up to 100 at once, one per line.

## How the randomness works

Every character comes from \`crypto.getRandomValues\`, the browser's cryptographically secure random number generator. Characters are picked by **rejection sampling**, so each one is equally likely. The common shortcut \`byte % alphabetSize\` makes some characters more likely than others; this tool doesn't use it. When a password must contain every selected character set, candidates that miss one are discarded and regenerated, which keeps the result uniform among valid passwords.

Nothing is stored, logged or sent. Generated secrets aren't saved in your browser and can't be shared by link.

## Entropy

Entropy is \`length × log2(alphabet size)\` bits: how many guesses an attacker needs in the worst case. Rough guide:

- **Under 50 bits**: guessable offline. Acceptable only with strict rate limiting, like a PIN.
- **80 bits and up**: strong for passwords.
- **128 bits and up**: beyond brute force. Use this for API keys and anything stored as a plain hash.
- **256 bits (32 bytes)**: the standard size for HMAC-SHA256 and HS256 JWT keys. RFC 7518 requires HS256 keys to be at least 256 bits.

A 24-character password from all four sets has about 150 bits.

## Length or complexity?

NIST SP 800-63B recommends length over forced complexity for passwords people type. For machine-held secrets, use random bytes encoded as hex or base64.

## From the terminal

\`toolshed secret --kind hex --length 32 --raw\` prints a 256-bit hex secret, and \`toolshed password --length 20 --no-symbols\` prints a password without symbols.`,
    faq: [
      {
        q: "How long should a JWT or HMAC secret be?",
        a: "At least 32 random bytes (256 bits) for HS256 and HMAC-SHA256, which RFC 7518 requires. Generate it as hex or base64 and store it in your secret manager.",
      },
      {
        q: "Is Math.random() good enough for passwords?",
        a: "No. Math.random() isn't cryptographically secure, and its output can be predicted. Use crypto.getRandomValues (browser), crypto.randomBytes (Node) or the secrets module (Python), as this tool does.",
      },
      {
        q: "Why exclude look-alike characters?",
        a: "I, l, 1, O, 0 and o are easy to misread when someone types a secret from a screen or paper. Excluding them costs a little entropy per character, which the entropy figure reflects.",
      },
    ],
  },
  since: "2026-12-05",
});
