import { z } from "zod";
import { defineTool } from "../../define";
import { ToolError } from "../../errors";
import { base64urlDecode, base64urlEncode, bytesToBase64 } from "../../lib/base64url";

const ALGS = ["ed25519", "ecdsa-p256", "ecdsa-p384", "ecdsa-p521", "rsa-2048", "rsa-3072", "rsa-4096"] as const;
type Alg = (typeof ALGS)[number];

const pem = (label: string, der: ArrayBuffer) =>
  `-----BEGIN ${label}-----\n${bytesToBase64(new Uint8Array(der))
    .replace(/(.{64})/g, "$1\n")
    .replace(/\n$/, "")}\n-----END ${label}-----`;

/** RFC 7638 JWK thumbprint (SHA-256, base64url) over the required public members in lexicographic order. */
export async function jwkThumbprint(jwk: JsonWebKey): Promise<string> {
  const req: Record<string, string[]> = { RSA: ["e", "kty", "n"], EC: ["crv", "kty", "x", "y"], OKP: ["crv", "kty", "x"] };
  const members = req[jwk.kty ?? ""];
  if (!members) throw new ToolError("internal", `Unsupported key type ${jwk.kty}.`);
  const json = `{${members.map((m) => `${JSON.stringify(m)}:${JSON.stringify((jwk as Record<string, unknown>)[m])}`).join(",")}}`;
  return base64urlEncode(new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(json) as BufferSource)));
}

/** OpenSSH public key line (RFC 4253 §6.6, RFC 5656, RFC 8709). */
function sshPublicKey(jwk: JsonWebKey, comment: string): string {
  const parts: Uint8Array[] = [];
  const u32 = (n: number) => new Uint8Array([(n >>> 24) & 255, (n >>> 16) & 255, (n >>> 8) & 255, n & 255]);
  const str = (b: Uint8Array) => parts.push(u32(b.length), b);
  const text = (s: string) => str(new TextEncoder().encode(s));
  const mpint = (b: Uint8Array) => {
    let i = 0;
    while (i < b.length - 1 && b[i] === 0) i++;
    const v = b.slice(i);
    str((v[0] as number) & 0x80 ? new Uint8Array([0, ...v]) : v);
  };
  let type: string;
  if (jwk.kty === "OKP") {
    type = "ssh-ed25519";
    text(type);
    str(base64urlDecode(jwk.x as string));
  } else if (jwk.kty === "EC") {
    const curve = { "P-256": "nistp256", "P-384": "nistp384", "P-521": "nistp521" }[jwk.crv as string] as string;
    type = `ecdsa-sha2-${curve}`;
    text(type);
    text(curve);
    str(new Uint8Array([4, ...base64urlDecode(jwk.x as string), ...base64urlDecode(jwk.y as string)]));
  } else {
    type = "ssh-rsa";
    text(type);
    mpint(base64urlDecode(jwk.e as string));
    mpint(base64urlDecode(jwk.n as string));
  }
  const all = new Uint8Array(parts.reduce((a, p) => a + p.length, 0));
  let o = 0;
  for (const p of parts) {
    all.set(p, o);
    o += p.length;
  }
  return `${type} ${bytesToBase64(all)}${comment ? ` ${comment}` : ""}`;
}

function params(alg: Alg): { gen: RsaHashedKeyGenParams | EcKeyGenParams | Algorithm; jwsAlg: string } {
  if (alg === "ed25519") return { gen: { name: "Ed25519" }, jwsAlg: "EdDSA" };
  if (alg.startsWith("ecdsa")) {
    const bits = alg.slice(-3);
    return { gen: { name: "ECDSA", namedCurve: `P-${bits}` }, jwsAlg: `ES${bits === "521" ? "512" : bits}` };
  }
  return {
    gen: {
      name: "RSASSA-PKCS1-v1_5",
      modulusLength: Number(alg.slice(4)),
      publicExponent: new Uint8Array([1, 0, 1]),
      hash: "SHA-256",
    },
    jwsAlg: "RS256",
  };
}

export default defineTool({
  id: "keypair-generator",
  name: "Key Pair Generator (RSA, ECDSA, Ed25519)",
  short: "Generate Ed25519, ECDSA or RSA key pairs as PEM, JWK and OpenSSH, with a JWK thumbprint.",
  category: "security",
  keywords: [
    "rsa key generator",
    "ed25519 key generator",
    "generate jwk",
    "ecdsa p-256 key pair",
    "pem key pair generator",
    "jwks generator",
    "ssh public key from pem",
  ],
  aliases: ["keygen", "keypair", "jwk-generate"],
  runtime: "pure",
  sensitive: true,
  input: z.object({
    algorithm: z.enum(ALGS).default("ed25519").describe("Algorithm"),
    comment: z.string().default("").describe("Comment for the OpenSSH key (e.g. you@laptop)").meta({ widget: "text" }),
  }),
  output: z.object({
    summary: z.string(),
    privateKeyPem: z.string().describe("PKCS#8 private key"),
    publicKeyPem: z.string().describe("SPKI public key"),
    publicJwk: z.string(),
    privateJwk: z.string(),
    jwks: z.string().describe("Public JWKS document"),
    sshPublicKey: z.string(),
    thumbprint: z.string().describe("RFC 7638 JWK thumbprint, used as kid"),
    warnings: z.array(z.string()),
  }),
  async run({ algorithm, comment }) {
    const { gen, jwsAlg } = params(algorithm);
    let pair: CryptoKeyPair;
    try {
      pair = (await crypto.subtle.generateKey(gen, true, ["sign", "verify"])) as CryptoKeyPair;
    } catch {
      throw new ToolError("unsupported", `This environment can't generate ${algorithm} keys.`, {
        hint: "Ed25519 needs a recent browser (Chrome 137+, Firefox 129+, Safari 17+). Try ECDSA P-256.",
      });
    }
    const [pkcs8, spki, pubJwk, privJwk] = await Promise.all([
      crypto.subtle.exportKey("pkcs8", pair.privateKey),
      crypto.subtle.exportKey("spki", pair.publicKey),
      crypto.subtle.exportKey("jwk", pair.publicKey),
      crypto.subtle.exportKey("jwk", pair.privateKey),
    ]);
    const kid = await jwkThumbprint(pubJwk);
    // Keep only standard members; WebCrypto adds key_ops and ext.
    const clean = (j: JsonWebKey) => {
      const { key_ops: _o, ext: _e, alg: _a, ...rest } = j;
      return { ...rest, kid, alg: jwsAlg, use: "sig" };
    };
    const pub = clean(pubJwk);
    const warnings = [
      "The private key was generated in this browser and is shown only here. Store it in a secret manager; anyone with it can sign as you.",
    ];
    if (algorithm === "rsa-2048")
      warnings.push("RSA-2048 is fine today; prefer Ed25519 or ECDSA P-256 for new keys (smaller and faster).");
    return {
      summary: `${algorithm} key pair · kid ${kid.slice(0, 12)}… · JWS alg ${jwsAlg}`,
      privateKeyPem: pem("PRIVATE KEY", pkcs8),
      publicKeyPem: pem("PUBLIC KEY", spki),
      publicJwk: JSON.stringify(pub, null, 2),
      privateJwk: JSON.stringify(clean(privJwk), null, 2),
      jwks: JSON.stringify({ keys: [pub] }, null, 2),
      sshPublicKey: sshPublicKey(pubJwk, comment.trim()),
      thumbprint: kid,
      warnings,
    };
  },
  examples: [
    {
      name: "Ed25519",
      input: {},
      expect: (o: unknown) => {
        const out = o as { privateKeyPem: string; sshPublicKey: string; thumbprint: string };
        return (
          out.privateKeyPem.startsWith("-----BEGIN PRIVATE KEY-----") &&
          out.sshPublicKey.startsWith("ssh-ed25519 AAAAC3NzaC1lZDI1NTE5") &&
          out.thumbprint.length === 43
        );
      },
    },
    {
      name: "ECDSA P-256 (ES256)",
      input: { algorithm: "ecdsa-p256", comment: "deploy@ci" },
      expect: (o: unknown) => {
        const out = o as { publicJwk: string; sshPublicKey: string };
        return (
          JSON.parse(out.publicJwk).crv === "P-256" &&
          JSON.parse(out.publicJwk).alg === "ES256" &&
          out.sshPublicKey.endsWith(" deploy@ci")
        );
      },
    },
    {
      name: "RSA 3072",
      input: { algorithm: "rsa-3072" },
      expect: (o: unknown) => JSON.parse((o as { publicJwk: string }).publicJwk).alg === "RS256",
    },
  ],
  related: ["jwt-decoder", "x509-decoder", "secret-generator", "hmac-generator", "jwks-verify"],
  references: [
    { label: "RFC 7517: JSON Web Key (JWK)", url: "https://www.rfc-editor.org/rfc/rfc7517" },
    { label: "RFC 7638: JWK Thumbprint", url: "https://www.rfc-editor.org/rfc/rfc7638" },
    { label: "RFC 8037: Ed25519 in JOSE", url: "https://www.rfc-editor.org/rfc/rfc8037" },
    { label: "RFC 4253 §6.6: SSH public key format", url: "https://www.rfc-editor.org/rfc/rfc4253#section-6.6" },
    { label: "RFC 5656: ECDSA in SSH", url: "https://www.rfc-editor.org/rfc/rfc5656" },
  ],
  seo: {
    title: "Key Pair Generator — Ed25519, ECDSA, RSA to PEM and JWK",
    description:
      "Generate Ed25519, ECDSA P-256/384/521 or RSA key pairs in your browser and export PEM (PKCS#8, SPKI), JWK, a JWKS, an OpenSSH public key and the JWK thumbprint.",
    intro:
      "Generate a signing key pair with the browser's Web Crypto API and get it in every format you need: PEM, JWK, a ready-to-publish JWKS, an OpenSSH public key and a thumbprint to use as the key ID.",
    body: `## What this tool does

It creates a new asymmetric key pair with \`crypto.subtle.generateKey\`, the browser's built-in cryptography, and exports it as:

- **PKCS#8 PEM** private key (\`-----BEGIN PRIVATE KEY-----\`) and **SPKI PEM** public key, the formats OpenSSL, Node's \`crypto\`, Go and Java read
- **JWK** public and private keys with \`kid\`, \`alg\` and \`use\` filled in, plus a **JWKS** document (\`{"keys": […]}\`) you can serve at \`/.well-known/jwks.json\`
- an **OpenSSH public key** line (\`ssh-ed25519 AAAA…\`) for \`authorized_keys\` or a deploy key
- the **RFC 7638 JWK thumbprint**, a stable SHA-256 identifier of the public key, used here as the \`kid\`

## Which algorithm?

- **Ed25519** (JWS \`EdDSA\`): small keys, fast, and no way to get the randomness of a signature wrong. The best default for new systems, SSH and JWTs where your libraries support it.
- **ECDSA P-256** (\`ES256\`): widely supported everywhere, including older JOSE libraries, AWS KMS and Apple. P-384 and P-521 exist for policies that require them.
- **RSA** (\`RS256\`): the most compatible choice for JWTs and older systems. Use 3072 or 4096 bits for keys that must last; 2048 is the minimum.

## Keys stay on your device

Key generation and export happen inside your browser; there is no server to send them to, and this page makes no network requests while you work. The input isn't saved and share links are disabled. Still, treat a key generated in any web page as you would one generated on your laptop: move the private key straight into a secret manager or key vault and clear the page.

## Correctness

The test suite loads the generated PEM keys with Node's \`crypto\`, signs and verifies with them, checks the OpenSSH key against \`ssh-keygen\`'s own conversion of the PEM, and verifies the thumbprint against the RFC 7638 example.

## From the terminal or an agent

\`toolshed keygen --algorithm ecdsa-p256 --json\` prints every format. Through MCP, an agent can create a test signing key without shelling out to OpenSSL.`,
    faq: [
      {
        q: "How do I create a JWKS for my JWT issuer?",
        a: "Generate a key pair, keep the private key on your server for signing, and publish the JWKS output at /.well-known/jwks.json. Put the same kid in your JWT headers so verifiers can find the key.",
      },
      {
        q: "Can I use the Ed25519 key with SSH?",
        a: "Yes for the public key: put the OpenSSH line in ~/.ssh/authorized_keys. For an SSH identity file, ssh-keygen -t ed25519 is the usual route, since OpenSSH's support for PKCS#8 Ed25519 private keys depends on its version.",
      },
      {
        q: "What is a JWK thumbprint?",
        a: "A SHA-256 hash of the key's required public members in a canonical JSON form (RFC 7638). It identifies the key uniquely and is commonly used as the kid.",
      },
    ],
  },
  since: "2026-12-05",
});
