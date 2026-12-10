import { z } from "zod";
import { defineTool } from "../../define";
import { ToolError } from "../../errors";

const enc = new TextEncoder();
const b64 = (b: Uint8Array) => {
  let s = "";
  for (const x of b) s += String.fromCharCode(x);
  return btoa(s);
};
const unb64 = (s: string) =>
  Uint8Array.from(atob(s.replace(/-/g, "+").replace(/_/g, "/").replace(/\s/g, "")), (c) => c.charCodeAt(0));
const hex = (b: Uint8Array) => Array.from(b, (x) => x.toString(16).padStart(2, "0")).join("");
const unhex = (s: string) => {
  const t = s.replace(/^0x/i, "").replace(/[\s:]/g, "");
  if (!/^([0-9a-f]{2})*$/i.test(t))
    throw new ToolError("bad_hex", "Not valid hex.", { hint: "Use pairs of hex digits, such as 00112233…" });
  return Uint8Array.from(t.match(/../g) ?? [], (h) => Number.parseInt(h, 16));
};
const cat = (...p: Uint8Array[]) => {
  const out = new Uint8Array(p.reduce((n, x) => n + x.length, 0));
  let o = 0;
  for (const x of p) {
    out.set(x, o);
    o += x.length;
  }
  return out;
};

async function pbkdf2(pass: string, salt: Uint8Array, iterations: number, bytes: number): Promise<Uint8Array> {
  const base = await crypto.subtle.importKey("raw", enc.encode(pass), "PBKDF2", false, ["deriveBits"]);
  return new Uint8Array(
    await crypto.subtle.deriveBits({ name: "PBKDF2", hash: "SHA-256", salt: salt as BufferSource, iterations }, base, bytes * 8),
  );
}

/** Decode ciphertext given as base64, base64url or hex. */
function readCipher(s: string): Uint8Array {
  const t = s.trim();
  if (/^[0-9a-f\s]+$/i.test(t) && t.replace(/\s/g, "").length % 2 === 0 && !/^U2FsdGVk/.test(t)) return unhex(t);
  try {
    return unb64(t);
  } catch {
    throw new ToolError("bad_ciphertext", "The ciphertext isn't base64 or hex.", {
      hint: "Paste the output of the encrypt step exactly as it was produced.",
    });
  }
}

function text(bytes: Uint8Array): { text: string; isText: boolean } {
  try {
    return { text: new TextDecoder("utf-8", { fatal: true }).decode(bytes), isText: true };
  } catch {
    return { text: hex(bytes), isText: false };
  }
}

const AES = { gcm: "AES-GCM", cbc: "AES-CBC", ctr: "AES-CTR" } as const;

export default defineTool({
  id: "aes-encrypt-decrypt",
  name: "AES Encrypt & Decrypt",
  short: "AES-GCM and AES-CBC encryption with a passphrase or raw key, compatible with openssl enc.",
  category: "security",
  keywords: [
    "aes encryption",
    "aes decrypt",
    "aes-256-gcm",
    "aes-cbc",
    "encrypt text online",
    "openssl enc",
    "pbkdf2",
    "web crypto",
  ],
  aliases: ["aes", "encrypt", "decrypt"],
  runtime: "pure",
  sensitive: true,
  input: z.object({
    action: z.enum(["encrypt", "decrypt"]).default("encrypt").describe("Encrypt or decrypt"),
    text: z
      .string()
      .describe("Text to encrypt, or ciphertext (base64 or hex) to decrypt")
      .meta({ widget: "textarea", placeholder: "Secret message" }),
    format: z
      .enum(["passphrase", "openssl", "raw-key"])
      .default("passphrase")
      .describe(
        "Passphrase: AES-256-GCM with PBKDF2. OpenSSL: compatible with openssl enc -aes-256-cbc -pbkdf2. Raw key: your own key and IV",
      ),
    passphrase: z
      .string()
      .default("")
      .describe("Passphrase")
      .meta({ secret: true, showWhen: { format: ["passphrase", "openssl"] } }),
    iterations: z
      .number()
      .int()
      .min(1000)
      .max(10_000_000)
      .default(600_000)
      .describe("PBKDF2-SHA256 iterations (OpenSSL's -iter defaults to 10,000; OWASP recommends 600,000)")
      .meta({ showWhen: { format: ["passphrase", "openssl"] } }),
    key: z
      .string()
      .default("")
      .describe("Key in hex: 32, 48 or 64 hex digits for AES-128/192/256")
      .meta({ secret: true, showWhen: { format: ["raw-key"] } }),
    iv: z
      .string()
      .default("")
      .describe("IV / nonce in hex; leave empty to generate one when encrypting")
      .meta({ showWhen: { format: ["raw-key"] } }),
    cipher: z
      .enum(["gcm", "cbc", "ctr"])
      .default("gcm")
      .describe("AES mode")
      .meta({ showWhen: { format: ["raw-key"] } }),
    inputHex: z
      .boolean()
      .default(false)
      .describe("The plaintext is hex bytes, not text")
      .meta({ showWhen: { action: ["encrypt"] } }),
  }),
  output: z.object({
    summary: z.string(),
    output: z.string().describe("Ciphertext (base64) when encrypting, plaintext when decrypting"),
    hex: z.string().describe("The same output in hex"),
    parts: z.array(z.object({ part: z.string(), hex: z.string() })).describe("Salt, IV, ciphertext and tag"),
    command: z.string().describe("Equivalent OpenSSL command, where one exists"),
    warnings: z.array(z.string()),
  }),
  primary: "text",
  async run({ action, text: input, format, passphrase, iterations, key, iv, cipher, inputHex }, ctx) {
    if (!input)
      throw new ToolError("empty_input", "Input is empty.", {
        hint: action === "encrypt" ? "Type the text to encrypt." : "Paste the ciphertext to decrypt.",
      });
    const subtle = crypto.subtle;
    const warnings: string[] = [];
    const parts: { part: string; hex: string }[] = [];
    const needPass = () => {
      if (!passphrase)
        throw new ToolError("no_passphrase", "Enter a passphrase.", {
          hint: "Use a long passphrase; a password manager can generate one.",
        });
    };
    let out: Uint8Array;
    let command = "";
    let label: string;

    if (format === "openssl") {
      needPass();
      label = "AES-256-CBC (OpenSSL)";
      command = `openssl enc -aes-256-cbc -pbkdf2 -iter ${iterations} -md sha256 -a ${action === "decrypt" ? "-d " : ""}-pass pass:…`;
      if (action === "encrypt") {
        const salt = ctx.random(8);
        const km = await pbkdf2(passphrase, salt, iterations, 48);
        const k = await subtle.importKey("raw", km.slice(0, 32) as BufferSource, "AES-CBC", false, ["encrypt"]);
        const plain = inputHex ? unhex(input) : enc.encode(input);
        const ct = new Uint8Array(
          await subtle.encrypt({ name: "AES-CBC", iv: km.slice(32, 48) as BufferSource }, k, plain as BufferSource),
        );
        out = cat(enc.encode("Salted__"), salt, ct);
        parts.push({ part: "salt", hex: hex(salt) }, { part: "ciphertext", hex: hex(ct) });
      } else {
        const data = readCipher(input);
        if (new TextDecoder().decode(data.slice(0, 8)) !== "Salted__")
          throw new ToolError("not_openssl", 'This isn\'t OpenSSL salted output (it should start with "U2FsdGVkX1" in base64).', {
            hint: "Encrypt with openssl enc -salt (the default) and -a for base64.",
          });
        const salt = data.slice(8, 16);
        const km = await pbkdf2(passphrase, salt, iterations, 48);
        const k = await subtle.importKey("raw", km.slice(0, 32) as BufferSource, "AES-CBC", false, ["decrypt"]);
        try {
          out = new Uint8Array(
            await subtle.decrypt({ name: "AES-CBC", iv: km.slice(32, 48) as BufferSource }, k, data.slice(16) as BufferSource),
          );
        } catch {
          throw new ToolError("decrypt_failed", "Decryption failed: wrong passphrase, wrong iteration count, or damaged data.", {
            hint: "OpenSSL's default with -pbkdf2 is 10,000 iterations; match the -iter you used.",
          });
        }
        parts.push({ part: "salt", hex: hex(salt) });
      }
    } else if (format === "passphrase") {
      needPass();
      label = "AES-256-GCM";
      if (action === "encrypt") {
        const salt = ctx.random(16);
        const nonce = ctx.random(12);
        const k = await subtle.importKey(
          "raw",
          (await pbkdf2(passphrase, salt, iterations, 32)) as BufferSource,
          "AES-GCM",
          false,
          ["encrypt"],
        );
        const plain = inputHex ? unhex(input) : enc.encode(input);
        const ct = new Uint8Array(await subtle.encrypt({ name: "AES-GCM", iv: nonce as BufferSource }, k, plain as BufferSource));
        out = cat(salt, nonce, ct);
        parts.push(
          { part: "salt (16)", hex: hex(salt) },
          { part: "nonce (12)", hex: hex(nonce) },
          { part: "ciphertext", hex: hex(ct.slice(0, -16)) },
          { part: "tag (16)", hex: hex(ct.slice(-16)) },
        );
      } else {
        const data = readCipher(input);
        if (data.length < 16 + 12 + 16)
          throw new ToolError("too_short", "The ciphertext is too short to contain a salt, nonce and tag.", {
            hint: "Paste the whole base64 output.",
          });
        const salt = data.slice(0, 16);
        const nonce = data.slice(16, 28);
        const k = await subtle.importKey(
          "raw",
          (await pbkdf2(passphrase, salt, iterations, 32)) as BufferSource,
          "AES-GCM",
          false,
          ["decrypt"],
        );
        try {
          out = new Uint8Array(
            await subtle.decrypt({ name: "AES-GCM", iv: nonce as BufferSource }, k, data.slice(28) as BufferSource),
          );
        } catch {
          throw new ToolError(
            "decrypt_failed",
            "Decryption failed: wrong passphrase or iteration count, or the data was changed.",
            {
              hint: "AES-GCM authenticates the data, so any change, even one character, makes decryption fail.",
            },
          );
        }
        parts.push({ part: "salt (16)", hex: hex(salt) }, { part: "nonce (12)", hex: hex(nonce) });
      }
    } else {
      const k = unhex(key);
      if (![16, 24, 32].includes(k.length))
        throw new ToolError("bad_key", `The key is ${k.length} bytes; AES needs 16, 24 or 32.`, {
          hint: "Give 32, 48 or 64 hex digits.",
        });
      label = `AES-${k.length * 8}-${cipher.toUpperCase()}`;
      const name = AES[cipher];
      const ivLen = cipher === "gcm" ? 12 : 16;
      const ivBytes = iv.trim() ? unhex(iv) : action === "encrypt" ? ctx.random(ivLen) : new Uint8Array();
      if (action === "decrypt" && !ivBytes.length)
        throw new ToolError("no_iv", "Decrypting with a raw key needs the IV.", {
          hint: "Enter the IV that was used to encrypt.",
        });
      if (cipher !== "gcm" && ivBytes.length !== 16)
        throw new ToolError("bad_iv", `${cipher.toUpperCase()} needs a 16-byte IV; got ${ivBytes.length}.`, {
          hint: "Give 32 hex digits.",
        });
      if (cipher === "gcm" && ivBytes.length !== 12)
        warnings.push("GCM nonces should be 12 bytes; other lengths are allowed but unusual.");
      if (!iv.trim())
        warnings.push(`Generated a random IV: ${hex(ivBytes)}. Store it with the ciphertext; you need it to decrypt.`);
      const ck = await subtle.importKey("raw", k as BufferSource, name, false, [action]);
      const params =
        cipher === "ctr" ? { name, counter: ivBytes as BufferSource, length: 64 } : { name, iv: ivBytes as BufferSource };
      if (action === "encrypt") {
        out = new Uint8Array(await subtle.encrypt(params, ck, (inputHex ? unhex(input) : enc.encode(input)) as BufferSource));
        parts.push({ part: "iv", hex: hex(ivBytes) });
        if (cipher === "gcm")
          parts.push({ part: "ciphertext", hex: hex(out.slice(0, -16)) }, { part: "tag (16)", hex: hex(out.slice(-16)) });
        else parts.push({ part: "ciphertext", hex: hex(out) });
      } else {
        try {
          out = new Uint8Array(await subtle.decrypt(params, ck, readCipher(input) as BufferSource));
        } catch {
          throw new ToolError("decrypt_failed", "Decryption failed: wrong key or IV, or the data was changed.", {
            hint: "Check the key, IV and mode match the ones used to encrypt.",
          });
        }
      }
      if (cipher === "cbc")
        warnings.push("CBC has no integrity check: anyone can change the ciphertext undetected. Prefer GCM, or add an HMAC.");
      if (cipher === "ctr") warnings.push("CTR has no integrity check and must never reuse a key and counter. Prefer GCM.");
      if (cipher !== "gcm")
        command = `openssl enc -aes-${k.length * 8}-${cipher} -K ${"…"} -iv ${hex(ivBytes)}${action === "decrypt" ? " -d" : ""}${cipher === "cbc" ? "" : " -nopad"}`;
    }
    if (format === "openssl")
      warnings.push(
        "OpenSSL's enc uses CBC, which doesn't detect tampering. Use the passphrase (GCM) format when you control both ends.",
      );
    if (format === "passphrase" && iterations < 100_000)
      warnings.push(
        "Fewer than 100,000 PBKDF2 iterations makes passphrase guessing cheap. OWASP recommends 600,000 for PBKDF2-SHA256.",
      );
    if (passphrase && passphrase.length < 12)
      warnings.push("Short passphrases can be guessed offline; use 12+ characters or several random words.");
    if (action === "encrypt") {
      return {
        summary: `Encrypted with ${label} · ${out.length} bytes`,
        output: b64(out),
        hex: hex(out),
        parts,
        command,
        warnings,
      };
    }
    const t = text(out);
    if (!t.isText) warnings.push("The plaintext isn't valid UTF-8 text, so it's shown as hex.");
    return { summary: `Decrypted with ${label} · ${out.length} bytes`, output: t.text, hex: hex(out), parts, command, warnings };
  },
  examples: [
    {
      name: "Encrypt with a passphrase (AES-256-GCM)",
      input: { action: "encrypt", text: "Meet at the usual place at 9.", passphrase: "correct horse battery staple" },
      expect: (o: unknown) =>
        (o as { output: string; parts: unknown[] }).output.length > 0 && (o as { parts: unknown[] }).parts.length === 4,
    },
    {
      name: "Decrypt OpenSSL output",
      input: {
        action: "decrypt",
        format: "openssl",
        text: "U2FsdGVkX18BAgMEBQYHCCKzBCUCYM+z0oPk9EkmK8WWn4ArzvKyGtVm4MbFUWlY",
        passphrase: "correct-horse",
        iterations: 10000,
      },
      expect: (o: unknown) => (o as { output: string }).output === "Hello from Toolshed",
    },
  ],
  related: ["secret-generator", "hash-generator", "hmac-generator", "base64"],
  seo: {
    title: "AES Encrypt & Decrypt - GCM, CBC, OpenSSL compatible",
    description:
      "Encrypt and decrypt text with AES-256-GCM or AES-CBC using a passphrase (PBKDF2) or a raw key and IV. Decrypts openssl enc output. Runs locally in your browser.",
    intro:
      "Encrypt or decrypt text with AES using your browser's Web Crypto API. Use a passphrase, a raw key and IV, or the format openssl enc produces. Nothing is uploaded.",
    body: `## Three formats

**Passphrase (recommended).** AES-256-GCM with a key derived from your passphrase by PBKDF2-SHA256, 600,000 iterations by default, OWASP's current recommendation. The output is base64 of \`salt (16 bytes) ‖ nonce (12 bytes) ‖ ciphertext ‖ tag (16 bytes)\`, so it carries everything needed to decrypt except the passphrase and iteration count. GCM is authenticated: if anyone changes a single byte, decryption fails instead of returning garbage.

**OpenSSL.** Compatible with \`openssl enc -aes-256-cbc -pbkdf2 -md sha256\` and the \`-a\` (base64) option, OpenSSL 1.1.1 and later. The output starts with \`Salted__\` and an 8-byte salt, so the base64 begins with \`U2FsdGVkX1\`. PBKDF2 derives 48 bytes: the 32-byte key and the 16-byte IV. Set the iterations to the \`-iter\` you use; OpenSSL's default with \`-pbkdf2\` is 10,000. Output made without \`-pbkdf2\` uses the old, weak EVP_BytesToKey derivation and isn't supported.

**Raw key.** Give your own key in hex (128, 192 or 256 bits) and choose GCM, CBC or CTR. When encrypting, leave the IV empty to generate a random one; it's shown in the output, and you'll need it to decrypt. This mode is for interoperating with code that manages its own keys, such as checking a backend's output.

## Getting it right

- **Never reuse a GCM nonce or CTR counter with the same key.** Doing so lets an attacker recover plaintext and, for GCM, forge messages. Random 12-byte nonces are safe for up to about 2³² messages per key.
- **CBC and CTR don't detect tampering.** Use GCM, or add an HMAC over the IV and ciphertext.
- **A passphrase is only as strong as its guessability.** PBKDF2 slows guessing, but a short or common passphrase still falls quickly. Use several random words or a password manager's output.

## Privacy

Encryption happens in your browser through Web Crypto, the same implementation that protects HTTPS. Nothing is sent, and because the tool is marked sensitive, your text, passphrase and key aren't saved to history or share links.`,
    faq: [
      {
        q: "How do I decrypt something encrypted with openssl enc?",
        a: "Choose the OpenSSL format, paste the base64 output (it starts with U2FsdGVkX1), enter the passphrase and set the iteration count to the -iter value used (10,000 if it wasn't set). It must have been encrypted with -pbkdf2 and -md sha256.",
      },
      {
        q: "Is AES-GCM better than AES-CBC?",
        a: "For new designs, yes. GCM authenticates the ciphertext, so tampering is detected, and it doesn't need padding. CBC only provides confidentiality and has a history of padding-oracle attacks.",
      },
      {
        q: "Can you recover my text if I forget the passphrase?",
        a: "No. Nothing is stored, and without the passphrase the ciphertext can't be decrypted. Keep the passphrase in a password manager.",
      },
    ],
  },
  references: [
    { label: "NIST SP 800-38D: GCM", url: "https://csrc.nist.gov/pubs/sp/800/38/d/final" },
    { label: "RFC 8018: PBKDF2", url: "https://www.rfc-editor.org/rfc/rfc8018" },
    {
      label: "OWASP Password Storage Cheat Sheet",
      url: "https://cheatsheetseries.owasp.org/cheatsheets/Password_Storage_Cheat_Sheet.html",
    },
    { label: "openssl-enc(1)", url: "https://docs.openssl.org/master/man1/openssl-enc/" },
  ],
  since: "2026-12-10",
});
