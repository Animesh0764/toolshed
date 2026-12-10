import { z } from "zod";
import { defineTool } from "../../define";
import { ToolError } from "../../errors";
import { DEMO_KEYS } from "./vectors";

const TYPES = new Set([
  "ssh-ed25519",
  "ssh-rsa",
  "ssh-dss",
  "ecdsa-sha2-nistp256",
  "ecdsa-sha2-nistp384",
  "ecdsa-sha2-nistp521",
  "sk-ssh-ed25519@openssh.com",
  "sk-ecdsa-sha2-nistp256@openssh.com",
  "ssh-ed448",
]);

/** Reads SSH wire-format fields (RFC 4251 §5): uint32 length + bytes. */
class Reader {
  private o = 0;
  constructor(private b: Uint8Array) {}
  bytes(): Uint8Array {
    if (this.o + 4 > this.b.length) throw new Error("truncated");
    const n =
      (((this.b[this.o] as number) << 24) |
        ((this.b[this.o + 1] as number) << 16) |
        ((this.b[this.o + 2] as number) << 8) |
        (this.b[this.o + 3] as number)) >>>
      0;
    this.o += 4;
    if (this.o + n > this.b.length) throw new Error("truncated");
    const out = this.b.subarray(this.o, this.o + n);
    this.o += n;
    return out;
  }
  string(): string {
    return new TextDecoder().decode(this.bytes());
  }
}

/** Bit length of an mpint (big-endian, possibly with a leading zero byte). */
function bits(m: Uint8Array): number {
  let i = 0;
  while (i < m.length && m[i] === 0) i++;
  if (i === m.length) return 0;
  return (m.length - i - 1) * 8 + (32 - Math.clz32(m[i] as number));
}

const b64 = (b: Uint8Array) => btoa(String.fromCharCode(...b));

interface Parsed {
  line: number;
  type: string;
  blob: Uint8Array;
  comment: string;
  options: string;
  host: string;
}

/** Find keys in authorized_keys / known_hosts / .pub lines, or RFC 4716 (SECSH) blocks. */
function findKeys(text: string): Parsed[] {
  const out: Parsed[] = [];
  const secsh = /---- BEGIN SSH2 PUBLIC KEY ----([\s\S]*?)---- END SSH2 PUBLIC KEY ----/g;
  for (const m of text.matchAll(secsh)) {
    const body = (m[1] as string).replace(/\\\n/g, "");
    const comment = /^Comment:\s*"?(.*?)"?\s*$/m.exec(body)?.[1] ?? "";
    const data = body
      .split("\n")
      .filter((l) => l.trim() && !/^[\w-]+:/.test(l))
      .join("")
      .replace(/\s/g, "");
    const blob = Uint8Array.from(atob(data), (c) => c.charCodeAt(0));
    out.push({
      line: text.slice(0, m.index).split("\n").length,
      type: new Reader(blob).string(),
      blob,
      comment,
      options: "",
      host: "",
    });
  }
  if (out.length) return out;
  text.split(/\r?\n/).forEach((raw, i) => {
    const l = raw.trim();
    if (!l || l.startsWith("#")) return;
    const words = l.match(/(?:[^\s"]+|"[^"]*")+/g) ?? [];
    const at = words.findIndex((w) => TYPES.has(w) || /^(ssh|ecdsa|sk)-[\w@.-]+$/.test(w));
    if (at === -1 || !words[at + 1]) return;
    const blob = Uint8Array.from(atob(words[at + 1] as string), (c) => c.charCodeAt(0));
    const before = words.slice(0, at);
    // known_hosts: "host1,host2 type key"; authorized_keys: "options type key comment".
    const looksHost = before.length === 1 && !/[="]/.test(before[0] as string) && /[.:[\]|]/.test(before[0] as string);
    out.push({
      line: i + 1,
      type: words[at] as string,
      blob,
      comment: words.slice(at + 2).join(" "),
      options: looksHost ? "" : before.join(" "),
      host: looksHost ? (before[0] as string) : "",
    });
  });
  return out;
}

export default defineTool({
  id: "ssh-key-fingerprint",
  name: "SSH Key Fingerprint",
  short: "Get SHA256 and MD5 fingerprints, type and size of SSH public keys, as ssh-keygen -l shows.",
  category: "security",
  keywords: [
    "ssh fingerprint",
    "ssh-keygen -l",
    "ssh key fingerprint",
    "sha256 fingerprint",
    "md5 fingerprint",
    "authorized_keys",
    "known_hosts",
    "github ssh key",
  ],
  aliases: ["ssh-fp", "ssh-fingerprint", "sshkey"],
  runtime: "pure",
  input: z.object({
    keys: z
      .string()
      .describe("SSH public keys: .pub files, authorized_keys or known_hosts lines, or an RFC 4716 block")
      .meta({ widget: "textarea", placeholder: "ssh-ed25519 AAAAC3NzaC1lZDI1NTE5AAAA… you@laptop" }),
  }),
  output: z.object({
    summary: z.string(),
    keys: z.array(
      z.object({
        line: z.number().int(),
        type: z.string(),
        bits: z.number().int(),
        sha256: z.string().describe("SHA256:… as ssh-keygen and GitHub show it"),
        md5: z.string().describe("MD5:aa:bb:… as older tools and AWS show it"),
        comment: z.string(),
        host: z.string().describe("Host pattern, for known_hosts lines"),
        options: z.string().describe("authorized_keys options, such as from= or command="),
        warnings: z.array(z.string()),
      }),
    ),
  }),
  primary: "keys",
  async run({ keys: input }) {
    if (!input.trim())
      throw new ToolError("empty_input", "Input is empty.", {
        hint: "Paste a public key such as the contents of ~/.ssh/id_ed25519.pub.",
      });
    if (/PRIVATE KEY-----/.test(input))
      throw new ToolError("private_key", "That's a private key.", {
        hint: "Never paste private keys into web tools. Use the .pub file, or run ssh-keygen -y -f yourkey to print the public key.",
      });
    let found: Parsed[];
    try {
      found = findKeys(input);
    } catch {
      throw new ToolError("bad_key", "A key's base64 data is damaged.", {
        hint: "Copy the whole line; keys are long and easy to cut off.",
      });
    }
    if (!found.length)
      throw new ToolError("no_keys", "No SSH public keys found.", { hint: 'Lines look like "ssh-ed25519 AAAA… comment".' });
    const { md5 } = await import("@noble/hashes/legacy.js");
    const keys = await Promise.all(
      found.map(async (k) => {
        const warnings: string[] = [];
        let size = 0;
        let blobType = "";
        try {
          const r = new Reader(k.blob);
          blobType = r.string();
          if (blobType === "ssh-rsa") {
            r.bytes();
            size = bits(r.bytes());
          } else if (blobType === "ssh-dss") size = bits(r.bytes());
          else if (blobType.startsWith("ecdsa-sha2-") || blobType.startsWith("sk-ecdsa-"))
            size = Number(/nistp(\d+)/.exec(blobType)?.[1] ?? 0);
          else if (blobType.includes("ed25519")) size = 256;
          else if (blobType.includes("ed448")) size = 456;
        } catch {
          warnings.push("The key data is truncated or malformed.");
        }
        if (blobType && blobType !== k.type)
          warnings.push(`The line says ${k.type} but the key data is ${blobType}; the line was edited or mixed up.`);
        if (blobType === "ssh-dss")
          warnings.push("DSA keys are disabled by default since OpenSSH 7.0 and removed in OpenSSH 10. Replace it with Ed25519.");
        if (blobType === "ssh-rsa" && size < 2048)
          warnings.push(
            `RSA ${size}-bit is too weak; OpenSSH refuses RSA keys under 1024 bits and GitHub requires 2048+. Use Ed25519.`,
          );
        if (blobType === "ssh-rsa" && size >= 2048)
          warnings.push(
            "RSA keys work, but servers now refuse the old ssh-rsa (SHA-1) signature; clients use rsa-sha2-256/512 automatically. Ed25519 is shorter and faster.",
          );
        if (blobType.startsWith("sk-")) warnings.push("Hardware security key (FIDO): the private part lives on the device.");
        const digest = new Uint8Array(await crypto.subtle.digest("SHA-256", k.blob as BufferSource));
        const m = md5(k.blob);
        return {
          line: k.line,
          type: blobType || k.type,
          bits: size,
          sha256: `SHA256:${b64(digest).replace(/=+$/, "")}`,
          md5: `MD5:${Array.from(m, (x) => x.toString(16).padStart(2, "0")).join(":")}`,
          comment: k.comment,
          host: k.host,
          options: k.options,
          warnings,
        };
      }),
    );
    const first = keys[0] as (typeof keys)[number];
    return {
      summary:
        keys.length === 1
          ? `${first.bits} ${first.sha256} ${first.comment || "no comment"} (${first.type.replace(/^ssh-|^ecdsa-sha2-/, "").toUpperCase()})`
          : `${keys.length} keys · ${[...new Set(keys.map((k) => k.type))].join(", ")}`,
      keys,
    };
  },
  examples: [
    {
      name: "Ed25519 public key",
      input: { keys: DEMO_KEYS.ed25519 },
      expect: (o: unknown) =>
        (o as { keys: { sha256: string }[] }).keys[0]?.sha256 === "SHA256:o3T0ogUCNOOFiyiUJ0rnWag25M8pO/JpVZLYMZZ8V+I",
    },
    {
      name: "authorized_keys with several keys",
      input: { keys: `# team keys\n${DEMO_KEYS.rsa}\nfrom="10.0.0.0/8",no-pty ${DEMO_KEYS.ecdsa}` },
      expect: (o: unknown) => {
        const k = (o as { keys: { bits: number; options: string; md5: string }[] }).keys;
        return (
          k.length === 2 &&
          k[0]?.bits === 3072 &&
          k[1]?.options === 'from="10.0.0.0/8",no-pty' &&
          k[1]?.md5 === "MD5:7a:14:fe:bd:62:f4:b4:52:8f:4f:ed:73:74:24:74:02"
        );
      },
    },
  ],
  related: ["keypair-generator", "x509-decoder", "hash-generator", "csr-decoder"],
  seo: {
    title: "SSH Key Fingerprint - SHA256 and MD5 like ssh-keygen",
    description:
      "Get the SHA256 and MD5 fingerprints, type and size of SSH public keys from .pub, authorized_keys or known_hosts lines, matching ssh-keygen -l. In your browser.",
    intro:
      "Paste SSH public keys to get the fingerprints ssh-keygen -l prints, in SHA256 and MD5 form, with key type and size. Use it to match a key against GitHub, a server prompt or AWS.",
    body: `## What a fingerprint is

An SSH key fingerprint is a hash of the public key's binary form, the base64 blob after the key type in an \`id_ed25519.pub\` line. It's short enough to compare by eye, and it's what you see when:

- SSH asks "The authenticity of host … can't be established. ED25519 key fingerprint is SHA256:…".
- GitHub, GitLab and Bitbucket list the keys on your account.
- AWS shows an EC2 key pair, and \`ssh-add -l\` lists your agent's keys.

Two formats are in use:

- **SHA256**, the default since OpenSSH 6.8: \`SHA256:\` followed by the unpadded base64 of the SHA-256 hash. GitHub and current OpenSSH show this.
- **MD5**, the older format: 16 bytes as colon-separated hex, \`MD5:1d:b2:…\`. Get it from OpenSSH with \`ssh-keygen -E md5 -lf key.pub\`. AWS shows MD5 for imported keys (and a SHA-1 hash of the private key for keys it created, which can't be computed from the public key).

The tool computes both from the decoded key blob, exactly as \`ssh-keygen -l\` does, so the values match character for character.

## Accepted input

- A \`.pub\` file's line: \`ssh-ed25519 AAAA… comment\`.
- An \`authorized_keys\` file, including lines with options such as \`from="…"\`, \`command="…"\` or \`no-pty\` in front.
- A \`known_hosts\` file: the host pattern is shown next to each key. Hashed host names (\`|1|…\`) can't be reversed.
- RFC 4716 "SSH2" blocks (\`---- BEGIN SSH2 PUBLIC KEY ----\`), as exported by PuTTYgen and some vendors.

Key types: Ed25519, ECDSA (P-256, P-384, P-521), RSA, DSA, and the FIDO security-key variants (\`sk-ssh-ed25519@openssh.com\`, \`sk-ecdsa-sha2-nistp256@openssh.com\`).

## Warnings

You're told when a key is DSA (removed from OpenSSH 10), RSA under 2048 bits, or when the type at the start of the line doesn't match the type inside the key data, which happens when lines are edited by hand.

Only public keys are accepted; if you paste a private key, the tool refuses it. Nothing is uploaded.`,
    faq: [
      {
        q: "How do I see my SSH key's fingerprint?",
        a: "Run ssh-keygen -lf ~/.ssh/id_ed25519.pub, or paste the .pub file's contents here. Add -E md5 to ssh-keygen for the older MD5 format.",
      },
      {
        q: "How do I check which key GitHub has?",
        a: "GitHub's SSH keys settings page shows each key's SHA256 fingerprint. Paste your local .pub file here and compare the SHA256 values.",
      },
      {
        q: "Why does AWS show a different fingerprint?",
        a: "For key pairs AWS generated, the console shows a SHA-1 hash of the private key, which can't be computed from the public key. For keys you imported, it shows the MD5 fingerprint of the public key, which this tool computes.",
      },
    ],
  },
  references: [
    { label: "RFC 4253 §6.6: Public Key Algorithms", url: "https://www.rfc-editor.org/rfc/rfc4253#section-6.6" },
    { label: "RFC 4716: The Secure Shell Public Key File Format", url: "https://www.rfc-editor.org/rfc/rfc4716" },
    { label: "ssh-keygen(1)", url: "https://man.openbsd.org/ssh-keygen.1" },
  ],
  since: "2026-12-10",
});
