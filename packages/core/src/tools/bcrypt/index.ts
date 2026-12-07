import { z } from "zod";
import { defineTool } from "../../define";
import { ToolError } from "../../errors";

/** bcrypt's own base64 alphabet (not RFC 4648). */
const BC64 = "./ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789";
const HASH_RE = /^\$(2[abxy])\$(\d{2})\$([./A-Za-z0-9]{22})([./A-Za-z0-9]{31})$/;

/** Encode 16 salt bytes as 22 bcrypt-base64 characters (the last carries 2 meaningful bits). */
export function encodeSalt(bytes: Uint8Array): string {
  let out = "";
  let i = 0;
  while (i < 16) {
    const c1 = bytes[i++] as number;
    out += BC64[c1 >> 2];
    let c = (c1 & 0x03) << 4;
    if (i >= 16) {
      out += BC64[c];
      break;
    }
    const c2 = bytes[i++] as number;
    out += BC64[c | (c2 >> 4)];
    c = (c2 & 0x0f) << 2;
    const c3 = bytes[i++] as number;
    out += BC64[c | (c3 >> 6)];
    out += BC64[c3 & 0x3f];
  }
  return out;
}

export default defineTool({
  id: "bcrypt",
  name: "bcrypt Hash Generator & Checker",
  short: "Hash a password with bcrypt (cost 4–14) or check a password against a bcrypt hash.",
  category: "security",
  keywords: [
    "bcrypt generator",
    "bcrypt hash",
    "bcrypt verify",
    "bcrypt online",
    "password hash",
    "bcrypt cost factor",
    "$2b$ hash checker",
  ],
  aliases: ["bcrypt-hash", "bcrypt-verify"],
  runtime: "pure",
  sensitive: true,
  heavy: true,
  input: z.object({
    password: z.string().describe("Password").meta({ widget: "text", secret: true, placeholder: "correct horse battery staple" }),
    hash: z
      .string()
      .default("")
      .describe("Existing bcrypt hash to check against (leave empty to create one)")
      .meta({ widget: "text", placeholder: "$2b$10$…" }),
    cost: z.number().int().min(4).max(14).default(10).describe("Cost (log2 rounds; each +1 doubles the time)"),
    prefix: z.enum(["2b", "2a", "2y"]).default("2b").describe("Version prefix"),
  }),
  output: z.object({
    summary: z.string(),
    valid: z.boolean().nullable().describe("Whether the password matches the given hash; null when creating"),
    hash: z.string(),
    details: z.object({ version: z.string(), cost: z.number(), salt: z.string(), rounds: z.number() }),
    warnings: z.array(z.string()),
  }),
  primary: "password",
  async run({ password, hash: existing, cost, prefix: version }, ctx) {
    const bcrypt = (await import("bcryptjs")).default;
    const warnings: string[] = [];
    const bytes = new TextEncoder().encode(password).length;
    if (bytes > 72)
      warnings.push(
        `The password is ${bytes} bytes. bcrypt uses only the first 72 bytes, so anything after that is ignored. Pre-hash long passwords or use Argon2id.`,
      );
    const t0 = performance.now();

    if (existing.trim()) {
      const h = existing.trim();
      const m = HASH_RE.exec(h);
      if (!m)
        throw new ToolError("invalid_hash", "That isn't a bcrypt hash.", {
          hint: "A bcrypt hash is 60 characters: $2b$10$ followed by a 22-character salt and a 31-character hash.",
        });
      const c = Number(m[2]);
      if (c < 4 || c > 31) throw new ToolError("invalid_hash", `Cost ${c} is outside bcrypt's 4–31 range.`);
      if (c > 14)
        throw new ToolError("cost_too_high", `Cost ${c} would take too long to check here (each step doubles the time).`, {
          hint: "This tool checks hashes with cost up to 14.",
        });
      if (m[1] === "2x")
        warnings.push(
          "$2x$ marks hashes made by a buggy pre-2011 crypt_blowfish with 8-bit characters; they may not verify correctly.",
        );
      // $2y$ (PHP) and $2b$ (OpenBSD) are the same algorithm as $2a$ for these purposes.
      const valid = await bcrypt.compare(password, h.replace(/^\$2y\$/, "$2b$"));
      if (c < 10) warnings.push(`Cost ${c} is low for passwords today; OWASP recommends 10 or more.`);
      return {
        summary: valid ? `Password matches (cost ${c})` : `Password doesn't match (cost ${c})`,
        valid,
        hash: h,
        details: { version: m[1] as string, cost: c, salt: m[3] as string, rounds: 2 ** c },
        warnings,
      };
    }

    const salt = `$${version}$${String(cost).padStart(2, "0")}$${encodeSalt(ctx.random(16))}`;
    const hash = await bcrypt.hash(password, salt.replace(/^\$2y\$/, "$2b$"));
    const out = version === "2y" ? hash.replace(/^\$2b\$/, "$2y$") : hash;
    if (cost < 10) warnings.push(`Cost ${cost} is low for passwords today; OWASP recommends 10 or more.`);
    if (!password) warnings.push("The password is empty.");
    const ms = Math.round(performance.now() - t0);
    return {
      summary: `bcrypt $${version}$ · cost ${cost} (${(2 ** cost).toLocaleString("en-US")} rounds) · ${ms} ms here`,
      valid: null,
      hash: out,
      details: { version, cost, salt: out.slice(7, 29), rounds: 2 ** cost },
      warnings,
    };
  },
  examples: [
    {
      name: "Hash a password",
      input: { password: "correct horse battery staple" },
      expect: (o: unknown) => /^\$2b\$10\$[./A-Za-z0-9]{53}$/.test((o as { hash: string }).hash),
    },
    {
      name: "Check against a hash (Openwall test vector)",
      input: { password: "U*U", hash: "$2a$05$CCCCCCCCCCCCCCCCCCCCC.E5YPO9kmyuRGyh0XouQYb4YMJKvyOeW" },
      expect: (o: unknown) =>
        (o as { valid: boolean; warnings: string[] }).valid === true &&
        (o as { warnings: string[] }).warnings[0]?.startsWith("Cost 5 is low") === true,
    },
  ],
  related: ["hash-generator", "secret-generator", "hmac-generator", "jwt-decoder"],
  references: [
    {
      label: "Provos & Mazières: A Future-Adaptable Password Scheme (bcrypt)",
      url: "https://www.usenix.org/legacy/events/usenix99/provos/provos_html/",
    },
    { label: "Openwall crypt_blowfish (test vectors)", url: "https://www.openwall.com/crypt/" },
    {
      label: "OWASP Password Storage Cheat Sheet",
      url: "https://cheatsheetseries.owasp.org/cheatsheets/Password_Storage_Cheat_Sheet.html",
    },
  ],
  seo: {
    title: "bcrypt Generator & Checker — hash and verify passwords",
    description:
      "Create bcrypt password hashes with a chosen cost, or check whether a password matches a $2a$, $2b$ or $2y$ hash. Runs in your browser in a background worker.",
    intro:
      "Type a password to get a bcrypt hash, or paste an existing hash to check a password against it. The cost, salt and version are shown, and long passwords and low costs are flagged.",
    body: `## What this tool does

bcrypt is a password hashing function designed to be slow on purpose, so that guessing passwords from a stolen database is expensive. This tool creates bcrypt hashes with a random 16-byte salt and the cost you choose, and verifies a password against an existing hash, such as one from your users table or an \`.htpasswd\` file. Hashing runs in a background worker, so even cost 14 won't freeze the page.

## Reading a bcrypt hash

\`$2b$10$N9qo8uLOickgx2ZMRZoMyeIjZAgcfl7p92ldGxad68LJZdL17lhWy\` breaks down as:

- \`2b\`: the version. \`2a\`, \`2b\` (OpenBSD) and \`2y\` (PHP) are interchangeable for passwords; \`2x\` marks hashes from an old buggy implementation.
- \`10\`: the cost, so 2^10 = 1,024 rounds of the expensive key setup.
- the next 22 characters: the salt, in bcrypt's own base64 alphabet.
- the last 31 characters: the hash itself.

Everything needed to verify is inside the string, which is why you store only the hash.

## Choosing the cost

Each +1 doubles the time. OWASP recommends at least 10; pick the highest cost that keeps logins acceptably fast on your servers, often 100–300 ms. The tool shows how long the hash took in this browser as a rough guide; servers are usually faster, and attackers with GPUs faster still.

## The 72-byte limit

bcrypt only uses the first **72 bytes** of the password, so two long passwords that share their first 72 bytes produce the same hash. Multi-byte characters count more than once: an emoji is 4 bytes. The tool warns when you're over the limit. If you need longer inputs, use Argon2id, or pre-hash with HMAC-SHA256 and a server-side pepper.

## Correctness

The test suite checks the Openwall crypt_blowfish vectors and cross-verifies hashes with Apache's \`htpasswd\`, an independent implementation.

## Privacy

Passwords never leave your browser, aren't saved, and can't be shared by link. Still, don't type real production passwords into any web page you don't control; use this tool for test accounts, seed data and debugging.`,
    faq: [
      {
        q: "Why does the same password give a different hash each time?",
        a: "Each hash gets a new random salt, stored inside the hash string. Verification reads the salt from the stored hash, so different hashes of the same password all verify.",
      },
      {
        q: "Are $2a$, $2b$ and $2y$ hashes compatible?",
        a: "For practical purposes, yes: they're the same algorithm with fixes for edge cases in old implementations. Most libraries verify all three; this tool does.",
      },
      {
        q: "What bcrypt cost should I use?",
        a: "At least 10. Benchmark on your production hardware and choose the highest cost that keeps a login under a few hundred milliseconds, and raise it as hardware gets faster.",
      },
    ],
  },
  since: "2026-12-05",
});
