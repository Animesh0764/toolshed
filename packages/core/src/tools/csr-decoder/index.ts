import { z } from "zod";
import { defineTool } from "../../define";
import { ToolError } from "../../errors";
import { type Node, oid, oidName, parseDer } from "../x509-decoder/der";
import { DEMO_CSR } from "./vectors";

const EXT_REQUEST = "1.2.840.113549.1.9.14";
const CHALLENGE = "1.2.840.113549.1.9.7";
const SAN = "2.5.29.17";

const dec = (b: Uint8Array) => new TextDecoder().decode(b);
const hex = (b: Uint8Array, sep = "") => Array.from(b, (x) => x.toString(16).padStart(2, "0")).join(sep);

function text(n: Node): string {
  if (n.tag === 30) {
    let s = "";
    for (let i = 0; i + 1 < n.value.length; i += 2)
      s += String.fromCharCode(((n.value[i] as number) << 8) | (n.value[i + 1] as number));
    return s;
  }
  return dec(n.value);
}

function nameOf(n: Node): { dn: string; attrs: { attribute: string; value: string }[] } {
  const attrs: { attribute: string; value: string }[] = [];
  for (const rdn of n.children)
    for (const atv of rdn.children)
      attrs.push({ attribute: oidName(oid((atv.children[0] as Node).value)), value: text(atv.children[1] as Node) });
  return { dn: attrs.map((a) => `${a.attribute}=${a.value}`).join(", "), attrs };
}

function ip(b: Uint8Array): string {
  if (b.length === 4) return Array.from(b).join(".");
  const parts: string[] = [];
  for (let i = 0; i < b.length; i += 2) parts.push((((b[i] as number) << 8) | (b[i + 1] as number)).toString(16));
  return parts.join(":").replace(/(^|:)0(:0)+(:|$)/, "::");
}

/** ECDSA signatures in X.509 are DER SEQUENCE { r, s }; WebCrypto wants fixed-size r||s. */
function ecdsaRaw(der: Uint8Array, size: number): Uint8Array {
  const seq = parseDer(der)[0] as Node;
  const out = new Uint8Array(size * 2);
  seq.children.forEach((int, i) => {
    let v = int.value;
    while (v.length > size && v[0] === 0) v = v.slice(1);
    out.set(v, i * size + (size - v.length));
  });
  return out;
}

function decodeCsr(der: Uint8Array) {
  const root = parseDer(der)[0];
  const info = root?.children[0];
  const sigAlg = root?.children[1];
  const sigBits = root?.children[2];
  if (!root || !info || !sigAlg || !sigBits || info.children.length < 3)
    throw new ToolError("bad_csr", "This isn't a PKCS#10 certificate signing request.", {
      hint: "Paste a block starting with -----BEGIN CERTIFICATE REQUEST-----.",
    });
  const version = Number(info.children[0]?.value[0] ?? 0) + 1;
  const subject = nameOf(info.children[1] as Node);
  const spkiNode = info.children[2] as Node;
  const keyAlgOid = oid(((spkiNode.children[0] as Node).children[0] as Node).value);
  const keyParams = spkiNode.children[0]?.children[1];
  const keyBits = (spkiNode.children[1] as Node).value.slice(1);
  let keyType = oidName(keyAlgOid);
  let keySize = 0;
  let curve = "";
  if (keyType === "RSA") {
    const mod = ((parseDer(keyBits)[0] as Node).children[0] as Node).value;
    const lead = mod[0] === 0 ? 1 : 0;
    const top = mod[lead] ?? 0;
    keySize = (mod.length - lead - 1) * 8 + (top ? 32 - Math.clz32(top) : 0);
    keyType = `RSA ${keySize}-bit`;
  } else if (keyType === "EC") {
    curve = keyParams && keyParams.tag === 6 ? oidName(oid(keyParams.value)) : "explicit parameters";
    keySize = curve === "P-256" ? 256 : curve === "P-384" ? 384 : curve === "P-521" ? 521 : 0;
    keyType = `ECDSA ${curve}`;
  } else if (keyType === "Ed25519") keySize = 256;
  const sans: string[] = [];
  const extensions: string[] = [];
  let challengePassword = false;
  const attrsNode = info.children[3];
  if (attrsNode && attrsNode.cls === 2)
    for (const attr of attrsNode.children) {
      const aOid = oid((attr.children[0] as Node).value);
      if (aOid === CHALLENGE) challengePassword = true;
      if (aOid !== EXT_REQUEST) continue;
      const exts = attr.children[1]?.children[0]?.children ?? [];
      for (const ext of exts) {
        const eOid = oid((ext.children[0] as Node).value);
        extensions.push(oidName(eOid));
        if (eOid !== SAN) continue;
        const octet = ext.children[ext.children.length - 1] as Node;
        for (const g of parseDer(octet.value)[0]?.children ?? []) {
          if (g.tag === 2) sans.push(`DNS:${dec(g.value)}`);
          else if (g.tag === 7) sans.push(`IP:${ip(g.value)}`);
          else if (g.tag === 1) sans.push(`email:${dec(g.value)}`);
          else if (g.tag === 6) sans.push(`URI:${dec(g.value)}`);
        }
      }
    }
  return {
    version,
    subject,
    keyType,
    keySize,
    curve,
    keyAlgOid,
    spki: spkiNode.bytes,
    tbs: info.bytes,
    sigAlgOid: oid((sigAlg.children[0] as Node).value),
    signature: sigBits.value.slice(1),
    sans,
    extensions,
    challengePassword,
  };
}

async function verify(c: ReturnType<typeof decodeCsr>): Promise<boolean | null> {
  const subtle = globalThis.crypto?.subtle;
  if (!subtle) return null;
  const s = c.sigAlgOid;
  const hash = /\.(11|4\.3\.2)$/.test(s)
    ? "SHA-256"
    : /\.(12|4\.3\.3)$/.test(s)
      ? "SHA-384"
      : /\.(13|4\.3\.4)$/.test(s)
        ? "SHA-512"
        : /\.5$/.test(s)
          ? "SHA-1"
          : "";
  try {
    if (s.startsWith("1.2.840.113549.1.1.") && hash) {
      const key = await subtle.importKey("spki", c.spki as BufferSource, { name: "RSASSA-PKCS1-v1_5", hash }, false, ["verify"]);
      return await subtle.verify("RSASSA-PKCS1-v1_5", key, c.signature as BufferSource, c.tbs as BufferSource);
    }
    if (s.startsWith("1.2.840.10045.4.3.") && hash && /^P-(256|384|521)$/.test(c.curve)) {
      const size = c.curve === "P-521" ? 66 : c.keySize / 8;
      const key = await subtle.importKey("spki", c.spki as BufferSource, { name: "ECDSA", namedCurve: c.curve }, false, [
        "verify",
      ]);
      return await subtle.verify(
        { name: "ECDSA", hash },
        key,
        ecdsaRaw(c.signature, size) as BufferSource,
        c.tbs as BufferSource,
      );
    }
    if (s === "1.3.101.112") {
      const key = await subtle.importKey("spki", c.spki as BufferSource, { name: "Ed25519" }, false, ["verify"]);
      return await subtle.verify({ name: "Ed25519" }, key, c.signature as BufferSource, c.tbs as BufferSource);
    }
  } catch {
    return null;
  }
  return null;
}

export default defineTool({
  id: "csr-decoder",
  name: "CSR Decoder",
  short: "Decode a certificate signing request: subject, SANs, key type and signature check.",
  category: "security",
  keywords: [
    "csr decoder",
    "decode csr",
    "certificate signing request",
    "pkcs10",
    "check csr",
    "csr san",
    "openssl req",
    "ssl csr",
  ],
  aliases: ["csr", "pkcs10"],
  runtime: "pure",
  input: z.object({
    csr: z
      .string()
      .describe("PEM certificate signing request (-----BEGIN CERTIFICATE REQUEST-----)")
      .meta({ widget: "code", lang: "text", placeholder: "-----BEGIN CERTIFICATE REQUEST-----" }),
  }),
  output: z.object({
    summary: z.string(),
    valid: z.boolean().describe("Well-formed, self-signature verified, and no blocking problems"),
    subject: z.string(),
    subjectFields: z.array(z.object({ attribute: z.string(), value: z.string() })),
    commonName: z.string().nullable(),
    sans: z.array(z.string()),
    publicKey: z.string(),
    signatureAlgorithm: z.string(),
    signatureValid: z.boolean().nullable().describe("null when the algorithm can't be checked in this environment"),
    extensions: z.array(z.string()),
    publicKeySha256: z.string().describe("SHA-256 of the public key (SPKI), to match the CSR with a certificate or key"),
    reasons: z.array(z.string()),
    warnings: z.array(z.string()),
  }),
  primary: "csr",
  async run({ csr }) {
    const t = csr.trim();
    if (!t)
      throw new ToolError("empty_input", "Input is empty.", {
        hint: "Paste a PEM CSR, as made by openssl req -new or your hosting control panel.",
      });
    if (/PRIVATE KEY-----/.test(t))
      throw new ToolError("private_key", "That's a private key, not a CSR.", {
        hint: "Never paste private keys into web tools. Paste the .csr file instead.",
      });
    const pem = /-----BEGIN (NEW )?CERTIFICATE REQUEST-----([\s\S]*?)-----END (NEW )?CERTIFICATE REQUEST-----/.exec(t);
    if (!pem && /BEGIN CERTIFICATE-----/.test(t))
      throw new ToolError("is_certificate", "That's a certificate, not a CSR.", {
        hint: "Use the X.509 certificate decoder for certificates.",
      });
    const b64 = (pem ? (pem[2] as string) : t).replace(/[^A-Za-z0-9+/=]/g, "");
    let der: Uint8Array;
    try {
      der = Uint8Array.from(atob(b64), (c) => c.charCodeAt(0));
    } catch {
      throw new ToolError("bad_base64", "The CSR isn't valid base64.", {
        hint: "Copy the whole block, including the BEGIN and END lines.",
      });
    }
    let c: ReturnType<typeof decodeCsr>;
    try {
      c = decodeCsr(der);
    } catch (e) {
      if (e instanceof ToolError) throw e;
      throw new ToolError("bad_csr", "Couldn't parse the CSR's ASN.1 structure.", {
        hint: "The block may be truncated; copy it again.",
      });
    }
    const signatureValid = await verify(c);
    const reasons: string[] = [];
    const warnings: string[] = [];
    const cn = c.subject.attrs.find((a) => a.attribute === "CN")?.value ?? null;
    if (signatureValid === false)
      reasons.push("The signature doesn't verify: the CSR was modified after signing, or is corrupted.");
    if (c.keyType.startsWith("RSA") && c.keySize < 2048)
      reasons.push(`RSA ${c.keySize}-bit is too small; public CAs require at least 2048 bits.`);
    if (/sha1|md5/i.test(oidName(c.sigAlgOid)))
      reasons.push(`${oidName(c.sigAlgOid)} is no longer accepted by public CAs; sign with SHA-256.`);
    if (c.curve === "explicit parameters")
      reasons.push("The EC key uses explicit curve parameters; CAs expect a named curve such as P-256.");
    if (!c.sans.length)
      warnings.push(
        "No subjectAltName. Browsers ignore the Common Name, so most CAs copy it into a SAN, but add SANs yourself to be sure.",
      );
    if (cn && c.sans.length && !c.sans.some((s) => s.toLowerCase() === `dns:${cn.toLowerCase()}`))
      warnings.push(`The Common Name ${cn} isn't in the SANs.`);
    if (c.challengePassword)
      warnings.push(
        "The CSR includes a challengePassword attribute, which is sent to the CA in the clear and isn't needed for public CAs.",
      );
    if (c.sans.some((s) => s.startsWith("DNS:*.")) || cn?.startsWith("*."))
      warnings.push("Wildcard name: it covers one level of subdomains only, and not the bare domain.");
    const digest = new Uint8Array(await crypto.subtle.digest("SHA-256", c.spki as BufferSource));
    const names = c.sans.length ? c.sans.map((s) => s.replace(/^\w+:/, "")).join(", ") : (cn ?? "no names");
    return {
      summary: `${reasons.length ? "Problems found" : "Valid CSR"} · ${names} · ${c.keyType} · signature ${signatureValid === null ? "not checked" : signatureValid ? "verified" : "INVALID"}`,
      valid: reasons.length === 0 && signatureValid !== false,
      subject: c.subject.dn,
      subjectFields: c.subject.attrs,
      commonName: cn,
      sans: c.sans,
      publicKey: c.keyType,
      signatureAlgorithm: oidName(c.sigAlgOid),
      signatureValid,
      extensions: c.extensions,
      publicKeySha256: hex(digest, ":").toUpperCase(),
      reasons,
      warnings,
    };
  },
  examples: [
    {
      name: "RSA 2048 CSR with SANs (OpenSSL)",
      input: { csr: DEMO_CSR.rsa },
      expect: (o: unknown) => {
        const out = o as { valid: boolean; signatureValid: boolean; sans: string[]; publicKey: string; commonName: string };
        return (
          out.valid &&
          out.signatureValid === true &&
          out.publicKey === "RSA 2048-bit" &&
          out.commonName === "api.example.com" &&
          JSON.stringify(out.sans) === JSON.stringify(["DNS:api.example.com", "DNS:www.example.com", "IP:10.0.0.5"])
        );
      },
    },
    {
      name: "ECDSA P-256 CSR",
      input: { csr: DEMO_CSR.ec },
      expect: (o: unknown) =>
        (o as { publicKey: string; signatureValid: boolean }).publicKey === "ECDSA P-256" &&
        (o as { signatureValid: boolean }).signatureValid === true,
    },
  ],
  related: ["x509-decoder", "keypair-generator", "jwk-pem-converter", "ssh-key-fingerprint"],
  seo: {
    title: "CSR Decoder - check a certificate signing request",
    description:
      "Decode a PEM certificate signing request: subject, SANs, key type and size, and the signature check. Catch mistakes before you send it to your CA.",
    intro:
      "Paste a certificate signing request (CSR) to check what it asks for before you send it to a certificate authority: the names it covers, the key, and whether its signature is valid.",
    body: `## What a CSR contains

A certificate signing request (PKCS#10, RFC 2986) is what you send a certificate authority to get a TLS certificate. It contains:

- **The subject**, a distinguished name such as \`C=IN, ST=Karnataka, L=Bengaluru, O=Toolshed Demo, CN=api.example.com\`. For domain-validated certificates, CAs ignore everything except the names.
- **Requested extensions**, most importantly **subjectAltName** (SAN), the list of DNS names and IP addresses the certificate will cover. Browsers have ignored the Common Name since 2017 and only check SANs.
- **The public key**: RSA (2048 or 3072 bits is typical) or ECDSA (P-256 or P-384).
- **A signature** made with the matching private key, which proves the requester holds that key. The private key never leaves your server and is never in the CSR.

## Checks

- **Signature**: verified against the CSR's own public key with your browser's Web Crypto API, for RSA (PKCS#1 v1.5 with SHA-1/256/384/512), ECDSA (P-256, P-384, P-521) and Ed25519. A failure means the CSR was altered or corrupted.
- **Key strength**: RSA under 2048 bits, SHA-1 or MD5 signatures and EC keys with explicit curve parameters are rejected by public CAs, so they're reported as problems.
- **Names**: a missing SAN list, a Common Name that isn't among the SANs, and wildcards (which cover one subdomain level and not the bare domain) are flagged.
- **challengePassword**: an old attribute that is sent to the CA in plain text.

The public key's SHA-256 hash lets you confirm that a CSR, a certificate and a private key belong together: \`openssl pkey -in key.pem -pubout -outform DER | openssl dgst -sha256\` prints the same hash for the matching key.

## Making a CSR

With OpenSSL 1.1.1 or later, one command makes a key and a CSR with SANs:

\`openssl req -new -newkey rsa:2048 -nodes -keyout site.key -out site.csr -subj "/CN=example.com" -addext "subjectAltName=DNS:example.com,DNS:www.example.com"\`

For ECDSA, use \`-newkey ec -pkeyopt ec_paramgen_curve:P-256 -pkeyopt ec_param_enc:named_curve\`. ACME clients such as certbot make CSRs for you.

Decoding happens in your browser; the CSR isn't uploaded. If you paste a private key by mistake, the tool refuses it.`,
    faq: [
      {
        q: "Does a CSR contain my private key?",
        a: "No. It contains the public key and a signature made with the private key. The private key stays on the machine that generated the CSR; keep it there.",
      },
      {
        q: "Why do I need SANs if I set the Common Name?",
        a: "Browsers only check the subjectAltName extension when matching a certificate to a host name. Most CAs copy the CN into a SAN, but listing every name as a SAN in the CSR avoids surprises.",
      },
      {
        q: "How do I check that a CSR matches my private key?",
        a: "Compare public keys: the SHA-256 shown here should match openssl pkey -in your.key -pubout -outform DER | openssl dgst -sha256. If they differ, the CSR was made with another key.",
      },
    ],
  },
  references: [
    { label: "RFC 2986: PKCS #10 Certification Request Syntax", url: "https://www.rfc-editor.org/rfc/rfc2986" },
    { label: "RFC 5280 §4.2.1.6: Subject Alternative Name", url: "https://www.rfc-editor.org/rfc/rfc5280#section-4.2.1.6" },
  ],
  since: "2026-12-10",
});
