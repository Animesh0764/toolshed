import { z } from "zod";
import { defineTool } from "../../define";
import { ToolError } from "../../errors";
import { type Node, oid, oidName, parseDer } from "../x509-decoder/der";
import { DEMO_KEYS } from "./vectors";

// --- tiny DER writer, for wrapping PKCS#1 and SEC1 keys into SPKI / PKCS#8 ---
function len(n: number): number[] {
  if (n < 128) return [n];
  const b: number[] = [];
  for (let v = n; v > 0; v >>= 8) b.unshift(v & 0xff);
  return [0x80 | b.length, ...b];
}
const tlv = (tag: number, body: Uint8Array) => Uint8Array.from([tag, ...len(body.length), ...body]);
const cat = (...parts: Uint8Array[]) => {
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let o = 0;
  for (const p of parts) {
    out.set(p, o);
    o += p.length;
  }
  return out;
};
const seq = (...p: Uint8Array[]) => tlv(0x30, cat(...p));
const oidDer = (s: string) => {
  const parts = s.split(".").map(Number);
  const out = [40 * (parts[0] as number) + (parts[1] as number)];
  for (const n of parts.slice(2)) {
    const b = [n & 0x7f];
    for (let v = n >> 7; v > 0; v >>= 7) b.unshift(0x80 | (v & 0x7f));
    out.push(...b);
  }
  return tlv(0x06, Uint8Array.from(out));
};
const NULL = Uint8Array.from([0x05, 0x00]);
const RSA_OID = "1.2.840.113549.1.1.1";
const EC_OID = "1.2.840.10045.2.1";
const CURVES: Record<string, string> = { "1.2.840.10045.3.1.7": "P-256", "1.3.132.0.34": "P-384", "1.3.132.0.35": "P-521" };
const OKP: Record<string, string> = { "1.3.101.112": "Ed25519", "1.3.101.110": "X25519" };

const b64 = (b: Uint8Array) => {
  let s = "";
  for (const x of b) s += String.fromCharCode(x);
  return btoa(s);
};
const b64url = (b: Uint8Array) => b64(b).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
const pem = (label: string, der: Uint8Array) =>
  `-----BEGIN ${label}-----\n${(b64(der).match(/.{1,64}/g) ?? []).join("\n")}\n-----END ${label}-----`;

type Jwk = JsonWebKey & { kid?: string };
type Kind = {
  der: Uint8Array;
  format: "spki" | "pkcs8";
  alg: AlgorithmIdentifier | RsaHashedImportParams | EcKeyImportParams;
  source: string;
};

/** Turn any supported PEM into SPKI or PKCS#8 DER plus the WebCrypto algorithm to import it with. */
function fromPem(text: string): Kind {
  const m = /-----BEGIN ([A-Z0-9 ]+)-----([\s\S]*?)-----END \1-----/.exec(text);
  if (!m)
    throw new ToolError("no_pem", "No PEM block found.", {
      hint: "Paste a block starting with -----BEGIN PUBLIC KEY----- or -----BEGIN PRIVATE KEY-----.",
    });
  const label = m[1] as string;
  const der = Uint8Array.from(atob((m[2] as string).replace(/^[\w-]+:.*$/gm, "").replace(/[^A-Za-z0-9+/=]/g, "")), (c) =>
    c.charCodeAt(0),
  );
  if (/ENCRYPTED/.test(label) || /Proc-Type:.*ENCRYPTED/.test(m[2] as string))
    throw new ToolError("encrypted", "The key is encrypted with a passphrase.", {
      hint: "Decrypt it first: openssl pkey -in key.pem -out plain.pem.",
    });
  if (label === "CERTIFICATE") {
    // TBSCertificate: [0] version (optional), serial, signature, issuer, validity, subject, subjectPublicKeyInfo.
    const tbs = parseDer(der)[0]?.children[0];
    const offset = tbs?.children[0]?.cls === 2 ? 1 : 0;
    const spki = tbs?.children[offset + 5];
    if (!spki) throw new ToolError("bad_cert", "Couldn't find the public key in the certificate.");
    return withAlg(spki.bytes, "spki", "certificate's public key");
  }
  if (label === "RSA PUBLIC KEY")
    return withAlg(seq(seq(oidDer(RSA_OID), NULL), tlv(0x03, cat(Uint8Array.from([0]), der))), "spki", "PKCS#1 RSA public key");
  if (label === "RSA PRIVATE KEY")
    return withAlg(
      seq(tlv(0x02, Uint8Array.from([0])), seq(oidDer(RSA_OID), NULL), tlv(0x04, der)),
      "pkcs8",
      "PKCS#1 RSA private key",
    );
  if (label === "EC PRIVATE KEY") {
    const params = parseDer(der)[0]?.children.find((c) => c.cls === 2 && c.tag === 0);
    const curveOid = params?.children[0] ? oid(params.children[0].value) : "";
    if (!CURVES[curveOid])
      throw new ToolError("curve", "Unsupported or missing EC curve.", { hint: "Supported curves: P-256, P-384, P-521." });
    return withAlg(
      seq(tlv(0x02, Uint8Array.from([0])), seq(oidDer(EC_OID), oidDer(curveOid)), tlv(0x04, der)),
      "pkcs8",
      "SEC1 EC private key",
    );
  }
  if (label === "PUBLIC KEY") return withAlg(der, "spki", "SPKI public key");
  if (label === "PRIVATE KEY") return withAlg(der, "pkcs8", "PKCS#8 private key");
  throw new ToolError("unsupported_pem", `"${label}" blocks aren't supported.`, {
    hint: "Use PUBLIC KEY, PRIVATE KEY, RSA PUBLIC/PRIVATE KEY, EC PRIVATE KEY or CERTIFICATE.",
  });
}

function withAlg(der: Uint8Array, format: "spki" | "pkcs8", source: string): Kind {
  const root = parseDer(der)[0] as Node;
  const algSeq = (format === "spki" ? root.children[0] : root.children[1]) as Node;
  const algOid = oid((algSeq.children[0] as Node).value);
  if (algOid === RSA_OID) return { der, format, alg: { name: "RSASSA-PKCS1-v1_5", hash: "SHA-256" }, source };
  if (algOid === EC_OID) {
    const curve = CURVES[oid((algSeq.children[1] as Node).value)];
    if (!curve) throw new ToolError("curve", "Unsupported EC curve.", { hint: "Supported curves: P-256, P-384, P-521." });
    return { der, format, alg: { name: "ECDSA", namedCurve: curve }, source };
  }
  if (OKP[algOid]) return { der, format, alg: { name: OKP[algOid] as string }, source };
  throw new ToolError("unsupported_key", `Unsupported key algorithm ${oidName(algOid)}.`, {
    hint: "Supported: RSA, EC (P-256/384/521), Ed25519, X25519.",
  });
}

function algFromJwk(j: Jwk): AlgorithmIdentifier | RsaHashedImportParams | EcKeyImportParams {
  if (j.kty === "RSA") return { name: "RSASSA-PKCS1-v1_5", hash: "SHA-256" };
  if (j.kty === "EC") {
    if (!["P-256", "P-384", "P-521"].includes(j.crv ?? ""))
      throw new ToolError("curve", `Unsupported curve ${j.crv}.`, { hint: "Supported: P-256, P-384, P-521." });
    return { name: "ECDSA", namedCurve: j.crv as string };
  }
  if (j.kty === "OKP" && (j.crv === "Ed25519" || j.crv === "X25519")) return { name: j.crv };
  if (j.kty === "oct")
    throw new ToolError("symmetric", "This is a symmetric (oct) key, which has no PEM form.", {
      hint: "PEM is for public/private key pairs: RSA, EC and OKP.",
    });
  throw new ToolError("unsupported_key", `Unsupported key type ${j.kty}${j.crv ? ` ${j.crv}` : ""}.`, {
    hint: "Supported: RSA, EC (P-256/384/521), Ed25519, X25519.",
  });
}

const PUBLIC_MEMBERS: Record<string, string[]> = {
  RSA: ["e", "kty", "n"],
  EC: ["crv", "kty", "x", "y"],
  OKP: ["crv", "kty", "x"],
};

/** RFC 7638 JWK thumbprint: SHA-256 over the required public members in lexicographic order. */
async function thumbprint(j: Jwk): Promise<string> {
  const members = PUBLIC_MEMBERS[j.kty ?? ""] ?? [];
  const canonical = `{${members.map((k) => `"${k}":"${(j as Record<string, unknown>)[k]}"`).join(",")}}`;
  return b64url(new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(canonical))));
}

function describeKey(j: Jwk): string {
  if (j.kty === "RSA") {
    const n = atob((j.n ?? "").replace(/-/g, "+").replace(/_/g, "/"));
    let i = 0;
    while (n.charCodeAt(i) === 0) i++;
    const bits = (n.length - i - 1) * 8 + (32 - Math.clz32(n.charCodeAt(i)));
    return `RSA ${bits}-bit`;
  }
  return j.kty === "EC" ? `EC ${j.crv}` : `${j.crv}`;
}

const keySchema = z.object({
  kid: z.string().describe("RFC 7638 thumbprint, usable as a kid"),
  type: z.string(),
  private: z.boolean(),
  source: z.string(),
  jwk: z.string().describe("The key as JWK"),
  publicJwk: z.string(),
  pem: z.string().describe("The key as PEM (PKCS#8 for private keys, SPKI for public)"),
  publicPem: z.string(),
});

export default defineTool({
  id: "jwk-pem-converter",
  name: "JWK ↔ PEM Converter",
  short: "Convert RSA, EC and Ed25519 keys between JWK and PEM, public or private, with thumbprint.",
  category: "security",
  keywords: [
    "jwk to pem",
    "pem to jwk",
    "jwks to pem",
    "convert jwk",
    "rsa public key jwk",
    "jwk thumbprint",
    "rfc 7638",
    "spki pkcs8",
  ],
  aliases: ["jwk2pem", "pem2jwk", "jwk"],
  runtime: "pure",
  sensitive: true,
  input: z.object({
    key: z
      .string()
      .describe('A JWK, a JWKS ({"keys": [...]}), or a PEM key or certificate')
      .meta({ widget: "code", lang: "text", secret: true, placeholder: '{"kty":"EC","crv":"P-256","x":"…","y":"…"}' }),
  }),
  output: z.object({
    summary: z.string(),
    direction: z.enum(["jwk-to-pem", "pem-to-jwk"]),
    keys: z.array(keySchema),
    warnings: z.array(z.string()),
  }),
  primary: "key",
  async run({ key }) {
    const t = key.trim();
    if (!t) throw new ToolError("empty_input", "Input is empty.", { hint: "Paste a JWK (JSON) or a PEM key." });
    const subtle = crypto.subtle;
    const warnings: string[] = [];
    let entries: { cryptoKey: CryptoKey; source: string; jwkIn?: Jwk }[] = [];
    let direction: "jwk-to-pem" | "pem-to-jwk";
    if (t.startsWith("{") || t.startsWith("[")) {
      direction = "jwk-to-pem";
      let parsed: unknown;
      try {
        parsed = JSON.parse(t);
      } catch (e) {
        throw new ToolError("bad_json", `Not valid JSON: ${(e as Error).message}`, {
          hint: "A JWK is a JSON object with a kty member.",
        });
      }
      const list = (Array.isArray(parsed) ? parsed : ((parsed as { keys?: unknown[] }).keys ?? [parsed])) as Jwk[];
      if (!list.length) throw new ToolError("no_keys", "The JWKS has no keys.", { hint: 'Expected {"keys": [ … ]}.' });
      entries = await Promise.all(
        list.map(async (j, i) => {
          if (!j || typeof j !== "object" || !j.kty)
            throw new ToolError("bad_jwk", `Key ${i + 1} has no kty.`, { hint: "A JWK needs kty: RSA, EC or OKP." });
          const isPrivate = "d" in j;
          const clean: Jwk = { ...j };
          delete clean.key_ops;
          delete clean.alg;
          delete clean.use;
          delete clean.ext;
          try {
            const usages: KeyUsage[] = j.crv === "X25519" ? (isPrivate ? ["deriveBits"] : []) : isPrivate ? ["sign"] : ["verify"];
            const cryptoKey = await subtle.importKey("jwk", clean, algFromJwk(j), true, usages);
            return { cryptoKey, source: `JWK${j.kid ? ` (kid ${j.kid})` : ""}`, jwkIn: j };
          } catch (e) {
            if (e instanceof ToolError) throw e;
            throw new ToolError("bad_jwk", `Key ${i + 1} couldn't be imported: ${(e as Error).message}`, {
              hint: "Check that n/e, x/y or x and d are base64url and complete.",
            });
          }
        }),
      );
    } else {
      direction = "pem-to-jwk";
      const blocks = [...t.matchAll(/-----BEGIN ([A-Z0-9 ]+)-----[\s\S]*?-----END \1-----/g)].map((m) => m[0]);
      if (!blocks.length)
        throw new ToolError("no_pem", "No JWK or PEM found.", {
          hint: "Paste a JWK object, a JWKS or a -----BEGIN … KEY----- block.",
        });
      entries = await Promise.all(
        blocks.map(async (b) => {
          const k = fromPem(b);
          try {
            const usages: KeyUsage[] =
              (k.alg as { name: string }).name === "X25519"
                ? k.format === "pkcs8"
                  ? ["deriveBits"]
                  : []
                : k.format === "pkcs8"
                  ? ["sign"]
                  : ["verify"];
            return { cryptoKey: await subtle.importKey(k.format, k.der as BufferSource, k.alg, true, usages), source: k.source };
          } catch (e) {
            throw new ToolError("bad_key", `The ${k.source} couldn't be imported: ${(e as Error).message}`, {
              hint: "The block may be truncated or use an unsupported algorithm.",
            });
          }
        }),
      );
    }
    const keys = await Promise.all(
      entries.map(async ({ cryptoKey, source, jwkIn }) => {
        const isPrivate = cryptoKey.type === "private";
        const jwk = (await subtle.exportKey("jwk", cryptoKey)) as Jwk;
        delete jwk.key_ops;
        delete jwk.ext;
        delete jwk.alg;
        if (jwkIn?.kid) jwk.kid = jwkIn.kid;
        if (jwkIn?.use) jwk.use = jwkIn.use;
        if (jwkIn?.alg) jwk.alg = jwkIn.alg;
        const members = PUBLIC_MEMBERS[jwk.kty ?? ""] ?? [];
        const pub: Jwk = Object.fromEntries(
          Object.entries(jwk).filter(([k]) => members.includes(k) || ["kid", "use", "alg"].includes(k)),
        );
        const kid = await thumbprint(jwk);
        const pubKey = isPrivate
          ? await subtle.importKey(
              "jwk",
              Object.fromEntries(Object.entries(pub).filter(([k]) => members.includes(k))),
              algFromJwk(jwk),
              true,
              jwk.crv === "X25519" ? [] : ["verify"],
            )
          : cryptoKey;
        const spki = new Uint8Array(await subtle.exportKey("spki", pubKey));
        const pkcs8 = isPrivate ? new Uint8Array(await subtle.exportKey("pkcs8", cryptoKey)) : null;
        const type = describeKey(jwk);
        if (/^RSA (\d+)/.test(type) && Number(/\d+/.exec(type)?.[0]) < 2048)
          warnings.push(`${type} is below the 2048-bit minimum most services require.`);
        return {
          kid,
          type,
          private: isPrivate,
          source,
          jwk: JSON.stringify(jwk, null, 2),
          publicJwk: JSON.stringify(pub, null, 2),
          pem: pkcs8 ? pem("PRIVATE KEY", pkcs8) : pem("PUBLIC KEY", spki),
          publicPem: pem("PUBLIC KEY", spki),
        };
      }),
    );
    if (keys.some((k) => k.private))
      warnings.push(
        "This is a private key. It was converted locally and nothing was sent, but treat it as exposed if you pasted it anywhere else.",
      );
    const first = keys[0] as (typeof keys)[number];
    return {
      summary: `${direction === "jwk-to-pem" ? "JWK → PEM" : "PEM → JWK"} · ${keys.length === 1 ? `${first.type} ${first.private ? "private" : "public"} key · kid ${first.kid}` : `${keys.length} keys`}`,
      direction,
      keys,
      warnings,
    };
  },
  examples: [
    {
      name: "RFC 7517 RSA public JWK to PEM",
      input: { key: DEMO_KEYS.rfc7517Rsa },
      expect: (o: unknown) =>
        (o as { keys: { kid: string; type: string }[] }).keys[0]?.kid === "NzbLsXh8uDCcd-6MNwXF4W_7noWXFZAfHkxZsRGC9Xs",
    },
    {
      name: "EC private key (SEC1 PEM) to JWK",
      input: { key: DEMO_KEYS.ecSec1 },
      expect: (o: unknown) => {
        const k = (o as { keys: { publicPem: string; private: boolean }[] }).keys[0];
        return !!k?.private && k.publicPem === DEMO_KEYS.ecPublic;
      },
    },
  ],
  related: ["jwks-verify", "jwt-decoder", "keypair-generator", "x509-decoder"],
  seo: {
    title: "JWK to PEM Converter - and PEM to JWK",
    description:
      "Convert keys between JWK and PEM: RSA, EC P-256/384/521, Ed25519 and X25519, public or private, from a JWKS or certificate, with the RFC 7638 thumbprint.",
    intro:
      "Paste a JWK, a JWKS or a PEM key and get the other format, plus the public key on its own and the RFC 7638 thumbprint to use as a kid. Conversion uses your browser's Web Crypto API.",
    body: `## JWK and PEM

The same key can be written two ways:

- **JWK** (JSON Web Key, RFC 7517) is JSON: \`{"kty":"EC","crv":"P-256","x":"…","y":"…"}\`. It's what JWKS endpoints publish (\`/.well-known/jwks.json\`), what OAuth and OpenID Connect libraries consume, and what Web Crypto exports.
- **PEM** is base64 DER between \`-----BEGIN …-----\` lines. It's what OpenSSL, nginx, Java, Go's \`crypto/x509\` and most server software read.

This tool converts both ways for RSA, EC (P-256, P-384, P-521), Ed25519 and X25519 keys, public and private.

## PEM formats it reads

| Header | Format |
| --- | --- |
| \`PUBLIC KEY\` | SubjectPublicKeyInfo (SPKI), any algorithm |
| \`PRIVATE KEY\` | PKCS#8, any algorithm |
| \`RSA PUBLIC KEY\` / \`RSA PRIVATE KEY\` | PKCS#1, RSA only |
| \`EC PRIVATE KEY\` | SEC1, as \`openssl ecparam -genkey\` writes |
| \`CERTIFICATE\` | the certificate's public key is extracted |

Output PEM is always SPKI (\`PUBLIC KEY\`) or PKCS#8 (\`PRIVATE KEY\`), the forms every modern library accepts. Encrypted private keys must be decrypted with OpenSSL first.

## Public key and thumbprint

For a private key you also get the public half, as JWK and PEM, so you can publish it in a JWKS. Each key gets its **JWK thumbprint** (RFC 7638): a SHA-256 hash of the key's required public members in a canonical order, base64url-encoded. Many issuers use it as the \`kid\`, and it's the same for the JWK and PEM forms of a key, so it's a quick way to check that two files hold the same key.

Members like \`kid\`, \`use\` and \`alg\` are kept when converting a JWK; PEM has no place for them, so they're lost going the other way.

## Privacy

Private keys are sensitive. The conversion runs entirely in your browser with Web Crypto, nothing is sent, and the tool is marked sensitive so inputs aren't saved to history or share links. If you've pasted a production private key into any website, rotate it.`,
    faq: [
      {
        q: "How do I convert a JWKS from an identity provider to PEM?",
        a: "Paste the JSON from the jwks_uri (such as https://your-tenant/.well-known/jwks.json). Every key in the set is converted to a PUBLIC KEY PEM, with its kid.",
      },
      {
        q: "What is a JWK thumbprint?",
        a: "An RFC 7638 hash that identifies a key: SHA-256 over its required public members (e, kty, n for RSA; crv, kty, x, y for EC) in a fixed order. It's often used as the kid.",
      },
      {
        q: "Why does my PEM start with BEGIN RSA PRIVATE KEY?",
        a: "That's the older PKCS#1 format, written by openssl genrsa before OpenSSL 3. It's supported here; the output uses PKCS#8 (BEGIN PRIVATE KEY), which works for every algorithm.",
      },
    ],
  },
  references: [
    { label: "RFC 7517: JSON Web Key (JWK)", url: "https://www.rfc-editor.org/rfc/rfc7517" },
    { label: "RFC 7638: JWK Thumbprint", url: "https://www.rfc-editor.org/rfc/rfc7638" },
    { label: "RFC 5208: PKCS #8", url: "https://www.rfc-editor.org/rfc/rfc5208" },
  ],
  since: "2026-12-10",
});
