import { z } from "zod";
import { defineTool } from "../../define";
import { fromBytes, HASH_ALGOS, HASH_LABELS, type HashAlgo, hashFns, normalizeDigest, toBytes, WEAK } from "../../lib/digest";

export default defineTool({
  id: "hash-generator",
  name: "Hash Generator (MD5, SHA-256, SHA-3)",
  short: "MD5, SHA-1, SHA-2, SHA-3 and Keccak-256 hashes of text or bytes, and checksum comparison.",
  category: "security",
  keywords: [
    "sha256 hash generator",
    "md5 hash",
    "sha1 online",
    "sha512",
    "sha3-256",
    "keccak256",
    "checksum calculator",
    "verify checksum",
  ],
  aliases: ["hash", "sha256", "md5", "sha1", "checksum"],
  runtime: "pure",
  input: z.object({
    text: z.string().describe("Text (or hex/base64 bytes) to hash").meta({ widget: "textarea", exact: true, placeholder: "abc" }),
    algorithm: z
      .enum(["all", ...HASH_ALGOS])
      .default("all")
      .describe("Algorithm"),
    inputEncoding: z.enum(["utf8", "hex", "base64"]).default("utf8").describe("Input is"),
    outputEncoding: z.enum(["hex", "base64"]).default("hex").describe("Digest encoding"),
    uppercase: z.boolean().default(false).describe("Uppercase hex"),
    expected: z
      .string()
      .default("")
      .describe("Expected digest to compare (optional)")
      .meta({ widget: "text", placeholder: "paste a checksum to check it" }),
  }),
  output: z.object({
    summary: z.string(),
    valid: z.boolean().nullable().describe("Whether `expected` matches one of the digests; null if no expected digest"),
    result: z.string().optional().describe("The digest, when a single algorithm is selected"),
    digests: z.array(z.object({ algorithm: z.string(), digest: z.string() })),
    matchedAlgorithm: z.string().nullable(),
    inputBytes: z.number(),
    warnings: z.array(z.string()),
  }),
  primary: "text",
  async run({ text, algorithm, inputEncoding, outputEncoding, uppercase, expected }) {
    const bytes = toBytes(text, inputEncoding, "input");
    const fns = await hashFns();
    const algos: HashAlgo[] = algorithm === "all" ? [...HASH_ALGOS] : [algorithm];
    const digests = algos.map((a) => {
      const d = fromBytes(fns[a](bytes), outputEncoding);
      return { algorithm: HASH_LABELS[a], digest: uppercase && outputEncoding === "hex" ? d.toUpperCase() : d };
    });
    const warnings: string[] = [];
    if (algorithm !== "all" && WEAK.includes(algorithm))
      warnings.push(
        `${HASH_LABELS[algorithm]} is broken for collision resistance. It's fine as a checksum against accidental corruption, not for signatures or anything an attacker controls.`,
      );
    if (inputEncoding === "utf8" && /\r?\n$/.test(text))
      warnings.push(
        "The input ends with a newline, and it is part of what's hashed (as with `echo text | sha256sum`). Remove it if you meant the text alone.",
      );

    let valid: boolean | null = null;
    let matchedAlgorithm: string | null = null;
    if (expected.trim()) {
      const want = normalizeDigest(expected);
      for (const a of algos) {
        const raw = fns[a](bytes);
        if (want === fromBytes(raw, "hex") || want === fromBytes(raw, "base64").replace(/=+$/, "")) {
          matchedAlgorithm = HASH_LABELS[a];
          break;
        }
      }
      valid = matchedAlgorithm !== null;
      if (!valid) {
        const len = /^[0-9a-f]+$/.test(want) ? want.length / 2 : Math.floor((want.length * 3) / 4);
        const sizes: Record<number, string> = {
          16: "MD5",
          20: "SHA-1",
          28: "SHA-224",
          32: "SHA-256 / SHA3-256 / Keccak-256",
          48: "SHA-384",
          64: "SHA-512 / SHA3-512",
        };
        warnings.push(
          sizes[len]
            ? `The expected digest is ${len} bytes, the size of ${sizes[len]}, but it doesn't match. The input differs (check trailing newlines and encoding) or the checksum is for another file.`
            : `The expected digest is ${len} bytes, which isn't the size of any supported hash. It may be truncated.`,
        );
      }
    }

    const single = algorithm !== "all" ? (digests[0]?.digest as string) : undefined;
    const summary =
      valid === null
        ? single
          ? `${HASH_LABELS[algorithm as HashAlgo]} of ${bytes.length} bytes`
          : `${digests.length} digests of ${bytes.length} bytes`
        : valid
          ? `Matches ${matchedAlgorithm}`
          : "No digest matches the expected value";
    return {
      summary,
      valid,
      ...(single ? { result: single } : {}),
      digests,
      matchedAlgorithm,
      inputBytes: bytes.length,
      warnings,
    };
  },
  examples: [
    {
      name: 'All digests of "abc"',
      input: { text: "abc" },
      expect: (o: unknown) => {
        const out = o as { digests: { algorithm: string; digest: string }[]; valid: null };
        return (
          out.valid === null &&
          out.digests.length === 9 &&
          out.digests.find((d) => d.algorithm === "SHA-256")?.digest ===
            "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad"
        );
      },
    },
    {
      name: "Verify a SHA-256 checksum",
      input: {
        text: "Hello, World!",
        algorithm: "sha256",
        expected: "dffd6021bb2bd5b0af676290809ec3a53191dd81c7f70a4b28688a362182986f",
      },
      expect: {
        summary: "Matches SHA-256",
        valid: true,
        result: "dffd6021bb2bd5b0af676290809ec3a53191dd81c7f70a4b28688a362182986f",
        digests: [{ algorithm: "SHA-256", digest: "dffd6021bb2bd5b0af676290809ec3a53191dd81c7f70a4b28688a362182986f" }],
        matchedAlgorithm: "SHA-256",
        inputBytes: 13,
        warnings: [],
      },
    },
    {
      name: "Subresource Integrity (SHA-384, base64)",
      input: { text: "alert('Hello, world.');", algorithm: "sha384", outputEncoding: "base64" },
      expect: {
        summary: "SHA-384 of 23 bytes",
        valid: null,
        result: "H8BRh8j48O9oYatfu5AZzq6A9RINhZO5H16dQZngK7T62em8MUt1FLm52t+eX6xO",
        digests: [{ algorithm: "SHA-384", digest: "H8BRh8j48O9oYatfu5AZzq6A9RINhZO5H16dQZngK7T62em8MUt1FLm52t+eX6xO" }],
        matchedAlgorithm: null,
        inputBytes: 23,
        warnings: [],
      },
    },
  ],
  related: ["hmac-generator", "base64", "bcrypt", "webhook-signature-verifier", "secret-generator"],
  references: [
    { label: "RFC 1321: MD5", url: "https://www.rfc-editor.org/rfc/rfc1321" },
    { label: "FIPS 180-4: Secure Hash Standard (SHA-1, SHA-2)", url: "https://csrc.nist.gov/pubs/fips/180-4/upd1/final" },
    { label: "FIPS 202: SHA-3 Standard", url: "https://csrc.nist.gov/pubs/fips/202/final" },
    { label: "NIST example values", url: "https://csrc.nist.gov/projects/cryptographic-standards-and-guidelines/example-values" },
    { label: "W3C Subresource Integrity", url: "https://www.w3.org/TR/SRI/" },
  ],
  seo: {
    title: "Hash Generator - MD5, SHA-256, SHA-512, SHA-3 online",
    description:
      "Generate MD5, SHA-1, SHA-256, SHA-512, SHA-3 and Keccak-256 hashes of text, hex or base64 in your browser, and check a file checksum against an expected digest.",
    intro:
      "Paste text to see its MD5, SHA-1, SHA-2, SHA-3 and Keccak-256 digests at once, or paste an expected checksum to find out whether it matches. Hashing runs locally in your browser.",
    body: `## What this tool does

A cryptographic hash function turns any input into a fixed-size digest. The same input always gives the same digest, and changing a single bit changes the whole result. This tool computes **MD5**, **SHA-1**, **SHA-224**, **SHA-256**, **SHA-384**, **SHA-512**, **SHA3-256**, **SHA3-512** and **Keccak-256** at once, or just the one you pick, as hex or base64.

## Check a checksum

Paste a published digest into **Expected digest** and the tool tells you whether it matches, and with which algorithm, so you don't have to know whether a 64-character checksum is SHA-256 or SHA3-256. Prefixes such as \`sha256:\` or \`sha256=\` are ignored, and hex is compared case-insensitively. When nothing matches, the tool reports the digest's size so you can tell a wrong algorithm from a wrong input.

## Bytes, not characters

Hashes are computed over bytes. Text is encoded as UTF-8, which is what \`sha256sum\`, Node's \`crypto\`, Python's \`hashlib\` (after \`.encode()\`) and Go's \`sha256.Sum256([]byte(s))\` hash. Choose **hex** or **base64** input to hash raw bytes instead, for example a key or a binary message copied from a log.

The most common reason a digest doesn't match is a **trailing newline**: \`echo abc | sha256sum\` hashes \`abc\\n\`, not \`abc\`. The tool warns when your input ends with a newline. Use \`printf\` or \`echo -n\` on the command line to leave it out.

## Choosing an algorithm

- **SHA-256** is the default choice for integrity checks, content addressing and signatures.
- **SHA-384 in base64** is what Subresource Integrity \`integrity="sha384-…"\` attributes use.
- **SHA-3** is a different construction from SHA-2 with the same security levels, used where an alternative to SHA-2 is wanted.
- **Keccak-256** is the pre-standard version of SHA3-256 used by Ethereum. It gives different output from SHA3-256, a frequent source of confusion.
- **MD5 and SHA-1** are broken for collision resistance and must not be used for signatures or certificates. They're still fine for detecting accidental corruption.

None of these is a password hash: they're designed to be fast, which makes guessing easy. Store passwords with bcrypt, scrypt or Argon2.

## Correctness

The test suite checks every algorithm against the RFC 1321 and NIST FIPS 180 / FIPS 202 example values and cross-checks against Node's \`crypto\` module.`,
    faq: [
      {
        q: "Why is my SHA-256 different from the command line?",
        a: "Usually a trailing newline: echo adds one, so `echo abc | sha256sum` hashes 4 bytes. Use `printf abc | sha256sum` or `echo -n`. Different text encodings (UTF-16 vs UTF-8) also change the digest.",
      },
      {
        q: "Is SHA3-256 the same as Keccak-256?",
        a: "No. Ethereum adopted Keccak before NIST standardized SHA-3 with different padding, so the outputs differ. Keccak-256 of an empty input is c5d246…a470, while SHA3-256 of an empty input is a7ffc6…434a.",
      },
      {
        q: "Can a hash be reversed?",
        a: "No, but short or common inputs can be guessed by hashing candidates, which is why plain hashes are unsafe for passwords. Use bcrypt or Argon2 for those.",
      },
      {
        q: "Is MD5 still safe to use?",
        a: "Not for anything security-related: collisions can be produced in seconds. It's acceptable only as a checksum for accidental corruption, where nobody is trying to forge a match.",
      },
    ],
  },
  since: "2026-12-05",
});
