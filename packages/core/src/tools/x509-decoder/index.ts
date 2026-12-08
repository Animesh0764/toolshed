import { z } from "zod";
import { defineTool } from "../../define";
import { ToolError } from "../../errors";
import { formatRelative } from "../../lib/time";
import { type Cert, extractDer, parseCert, parseDer } from "./der";
import { DEMO_LEAF, DEMO_ROOT } from "./samples";

const hex = (b: ArrayBuffer) => Array.from(new Uint8Array(b), (x) => x.toString(16).padStart(2, "0").toUpperCase()).join(":");

/** DER ECDSA signature → raw r||s of the curve's size, as WebCrypto expects. */
function ecdsaRaw(der: Uint8Array, size: number): Uint8Array {
  const seq = parseDer(der)[0];
  const out = new Uint8Array(size * 2);
  seq?.children.forEach((n, i) => {
    const v = n.value.subarray(Math.max(0, n.value.length - size));
    out.set(v, i * size + (size - v.length));
  });
  return out;
}

/** Verify that `child` was signed by `issuer`'s key. null = algorithm not supported here. */
async function verifiedBy(child: Cert, issuer: Cert): Promise<boolean | null> {
  const hashFor: Record<string, string> = {
    "1.2.840.113549.1.1.11": "SHA-256",
    "1.2.840.113549.1.1.12": "SHA-384",
    "1.2.840.113549.1.1.13": "SHA-512",
    "1.2.840.113549.1.1.5": "SHA-1",
    "1.2.840.10045.4.3.2": "SHA-256",
    "1.2.840.10045.4.3.3": "SHA-384",
    "1.2.840.10045.4.3.4": "SHA-512",
  };
  const k = issuer.publicKey;
  try {
    if (child.sigAlgOid === "1.3.101.112") {
      const key = await crypto.subtle.importKey("spki", issuer.spki as BufferSource, { name: "Ed25519" }, false, ["verify"]);
      return await crypto.subtle.verify({ name: "Ed25519" }, key, child.signature as BufferSource, child.tbs as BufferSource);
    }
    const hash = hashFor[child.sigAlgOid];
    if (!hash) return null;
    if (k.startsWith("RSA")) {
      const key = await crypto.subtle.importKey("spki", issuer.spki as BufferSource, { name: "RSASSA-PKCS1-v1_5", hash }, false, [
        "verify",
      ]);
      return await crypto.subtle.verify("RSASSA-PKCS1-v1_5", key, child.signature as BufferSource, child.tbs as BufferSource);
    }
    if (k.startsWith("ECDSA")) {
      const curve = k.split(" ")[1] as string;
      const size = { "P-256": 32, "P-384": 48, "P-521": 66 }[curve];
      if (!size) return null;
      const key = await crypto.subtle.importKey(
        "spki",
        issuer.spki as BufferSource,
        { name: "ECDSA", namedCurve: curve },
        false,
        ["verify"],
      );
      return await crypto.subtle.verify(
        { name: "ECDSA", hash },
        key,
        ecdsaRaw(child.signature, size) as BufferSource,
        child.tbs as BufferSource,
      );
    }
  } catch {
    return null;
  }
  return null;
}

function hostMatches(host: string, cert: Cert): boolean {
  const h = host.toLowerCase().replace(/\.$/, "");
  const names = cert.sans.filter((s) => s.startsWith("DNS:")).map((s) => s.slice(4).toLowerCase());
  const ips = cert.sans.filter((s) => s.startsWith("IP:")).map((s) => s.slice(3));
  if (/^[\d.]+$/.test(h) || h.includes(":")) return ips.includes(h);
  return names.some((n) =>
    n.startsWith("*.") ? h.split(".").length === n.split(".").length && h.endsWith(n.slice(1)) : n === h,
  );
}

export default defineTool({
  id: "x509-decoder",
  name: "X.509 Certificate Decoder",
  short: "Decode PEM certificates and chains: subject, SANs, expiry, fingerprints and chain checks.",
  category: "security",
  keywords: [
    "certificate decoder",
    "x509 decoder",
    "pem decoder",
    "ssl certificate checker",
    "decode crt file",
    "certificate chain checker",
    "ssl expiry check",
  ],
  aliases: ["x509", "cert", "pem", "certificate"],
  runtime: "pure",
  input: z.object({
    pem: z
      .string()
      .describe("PEM certificate(s), leaf first")
      .meta({ widget: "code", placeholder: "-----BEGIN CERTIFICATE-----\nMIID…\n-----END CERTIFICATE-----" }),
    hostname: z
      .string()
      .default("")
      .describe("Check that it's valid for this hostname (optional)")
      .meta({ widget: "text", placeholder: "api.example.com" }),
  }),
  output: z.object({
    summary: z.string(),
    valid: z.boolean().describe("Within validity dates, chain consistent, and hostname matches if given"),
    certificates: z.array(
      z.object({
        index: z.number(),
        subject: z.string(),
        issuer: z.string(),
        expires: z.string(),
        key: z.string(),
        signature: z.string(),
      }),
    ),
    leaf: z.object({
      subject: z.string(),
      issuer: z.string(),
      serial: z.string(),
      notBefore: z.string(),
      notAfter: z.string(),
      sans: z.array(z.string()),
      keyUsage: z.array(z.string()),
      extKeyUsage: z.array(z.string()),
      isCA: z.boolean().nullable(),
      sha256: z.string(),
      sha1: z.string(),
      ocsp: z.array(z.string()),
      caIssuers: z.array(z.string()),
      extensions: z.array(z.string()),
    }),
    reasons: z.array(z.string()),
    warnings: z.array(z.string()),
  }),
  primary: "pem",
  async run({ pem, hostname }, ctx) {
    if (!pem.trim())
      throw new ToolError("empty_input", "Paste a certificate.", {
        hint: "PEM text starts with -----BEGIN CERTIFICATE-----. Run openssl s_client -showcerts -connect host:443 to get a server's chain.",
      });
    const certs = extractDer(pem).map(parseCert);
    const now = ctx.now();
    const reasons: string[] = [];
    const warnings: string[] = [];

    for (const [i, c] of certs.entries()) {
      const label = certs.length > 1 ? `Certificate ${i + 1} (${c.subjectCN ?? c.subject})` : "The certificate";
      if (now < c.notBefore) reasons.push(`${label} isn't valid until ${c.notBefore.toISOString()}.`);
      if (now > c.notAfter) reasons.push(`${label} expired ${formatRelative(c.notAfter, now)} (${c.notAfter.toISOString()}).`);
      else if (c.notAfter.getTime() - now.getTime() < 30 * 86400_000)
        warnings.push(`${label} expires ${formatRelative(c.notAfter, now)}.`);
      if (/sha1|md5/i.test(c.signatureAlgorithm) && c.subject !== c.issuer)
        warnings.push(`${label} is signed with ${c.signatureAlgorithm}, which browsers no longer accept.`);
      const rsa = /^RSA (\d+)/.exec(c.publicKey);
      if (rsa && Number(rsa[1]) < 2048) warnings.push(`${label} has a ${rsa[1]}-bit RSA key; 2048 bits is the minimum.`);
    }
    const leaf = certs[0] as Cert;
    const lifetime = (leaf.notAfter.getTime() - leaf.notBefore.getTime()) / 86400_000;
    if (leaf.isCA !== true && leaf.extKeyUsage.includes("serverAuth") && lifetime > 398)
      warnings.push(
        `The leaf is valid for ${Math.round(lifetime)} days. Publicly trusted TLS certificates are limited to 398 days, so browsers will reject it if it's from a public CA.`,
      );
    if (leaf.subjectCN && !leaf.sans.length)
      warnings.push(
        "No Subject Alternative Names. Browsers ignore the CN, so this certificate isn't valid for any hostname in Chrome or Firefox.",
      );

    // Chain
    for (let i = 0; i + 1 < certs.length; i++) {
      const child = certs[i] as Cert;
      const parent = certs[i + 1] as Cert;
      if (child.issuer !== parent.subject) {
        reasons.push(
          `Certificate ${i + 1}'s issuer (${child.issuer}) isn't certificate ${i + 2}'s subject. The chain is out of order or has a gap; it should go leaf → intermediate → root.`,
        );
        continue;
      }
      if (child.aki && parent.ski && child.aki !== parent.ski)
        reasons.push(`Certificate ${i + 1}'s authority key ID doesn't match certificate ${i + 2}'s subject key ID.`);
      const ok = await verifiedBy(child, parent);
      if (ok === false) reasons.push(`Certificate ${i + 1}'s signature doesn't verify with certificate ${i + 2}'s public key.`);
      if (parent.isCA === false)
        reasons.push(`Certificate ${i + 2} signs another certificate but isn't a CA (basicConstraints CA:FALSE).`);
    }
    const last = certs[certs.length - 1] as Cert;
    const selfSigned = last.subject === last.issuer;
    if (certs.length === 1 && selfSigned)
      warnings.push("Self-signed: clients will only trust it if it's installed as a trusted root.");
    else if (!selfSigned)
      warnings.push(
        `The chain ends at ${last.subjectCN ?? last.subject}, issued by ${last.issuer}. Servers normally send leaf + intermediates; the root comes from the client's trust store.`,
      );

    if (hostname.trim()) {
      if (!hostMatches(hostname.trim(), leaf))
        reasons.push(`The leaf isn't valid for ${hostname.trim()}. It covers: ${leaf.sans.join(", ") || "no SANs"}.`);
    }

    const fp = async (algo: string, der: Uint8Array) => hex(await crypto.subtle.digest(algo, der as BufferSource));
    const valid = reasons.length === 0;
    const daysLeft = Math.floor((leaf.notAfter.getTime() - now.getTime()) / 86400_000);
    return {
      summary: `${leaf.subjectCN ?? leaf.subject} · ${now > leaf.notAfter ? "expired" : `expires ${formatRelative(leaf.notAfter, now)}`} · ${leaf.publicKey} · ${certs.length} certificate${certs.length === 1 ? "" : "s"}${valid ? "" : " · problems found"}`,
      valid,
      certificates: certs.map((c, i) => ({
        index: i + 1,
        subject: c.subjectCN ?? c.subject,
        issuer: c.issuer.match(/CN=([^,]+)/)?.[1] ?? c.issuer,
        expires: `${c.notAfter.toISOString().slice(0, 10)} (${formatRelative(c.notAfter, now)})`,
        key: c.publicKey,
        signature: c.signatureAlgorithm,
      })),
      leaf: {
        subject: leaf.subject,
        issuer: leaf.issuer,
        serial: leaf.serial,
        notBefore: leaf.notBefore.toISOString(),
        notAfter: `${leaf.notAfter.toISOString()}${daysLeft >= 0 ? ` (${daysLeft} days left)` : ""}`,
        sans: leaf.sans,
        keyUsage: leaf.keyUsage,
        extKeyUsage: leaf.extKeyUsage,
        isCA: leaf.isCA,
        sha256: await fp("SHA-256", leaf.der),
        sha1: await fp("SHA-1", leaf.der),
        ocsp: leaf.ocsp,
        caIssuers: leaf.caIssuers,
        extensions: leaf.extensions,
      },
      reasons,
      warnings,
    };
  },
  examples: [
    {
      name: "Leaf + root chain, hostname check",
      input: { pem: `${DEMO_LEAF}\n${DEMO_ROOT}`, hostname: "pay.acme.example" },
      expect: (o: unknown) => {
        const out = o as {
          valid: boolean;
          certificates: unknown[];
          leaf: { sans: string[]; extKeyUsage: string[] };
          reasons: string[];
        };
        return (
          out.valid &&
          out.certificates.length === 2 &&
          out.leaf.sans.join() === "DNS:api.acme.example,DNS:*.acme.example,IP:10.0.0.7" &&
          out.leaf.extKeyUsage.join() === "serverAuth"
        );
      },
    },
    {
      name: "Wrong hostname",
      input: { pem: DEMO_LEAF, hostname: "a.b.acme.example" },
      expect: (o: unknown) =>
        (o as { valid: boolean; reasons: string[] }).reasons.some((r) =>
          r.startsWith("The leaf isn't valid for a.b.acme.example"),
        ),
    },
  ],
  related: ["jwt-decoder", "keypair-generator", "base64", "hash-generator", "timestamp-converter"],
  references: [
    { label: "RFC 5280: X.509 certificate profile", url: "https://www.rfc-editor.org/rfc/rfc5280" },
    { label: "RFC 6125: Service identity (hostname matching)", url: "https://www.rfc-editor.org/rfc/rfc6125" },
    { label: "CA/Browser Forum Baseline Requirements", url: "https://cabforum.org/working-groups/server/baseline-requirements/" },
  ],
  seo: {
    title: "X.509 Certificate Decoder - PEM, chain and expiry check",
    description:
      "Decode PEM certificates in your browser: subject, issuer, SANs, expiry, key type and fingerprints, with checks for chain order, signatures and hostnames.",
    intro:
      "Paste a certificate or a whole chain to see who it's for, who issued it, when it expires, and its fingerprints. Chain order, signatures and hostname coverage are checked for you.",
    body: `## What this tool does

It decodes X.509 certificates, the format behind TLS, mTLS, code signing and S/MIME, and shows the parts you usually need:

- **Subject** and **issuer**, **serial number** and **validity** dates with how many days are left
- **Subject Alternative Names**: the DNS names and IPs the certificate is actually valid for
- **Public key** type and size (RSA 2048, ECDSA P-256, Ed25519) and **signature algorithm**
- **Key usage**, **extended key usage** (serverAuth, clientAuth…), **basic constraints** (is it a CA?)
- **SHA-256 and SHA-1 fingerprints**, as shown by browsers and \`openssl x509 -fingerprint\`
- **OCSP** and **CA issuers** URLs, and every extension present

## Chains

Paste several PEM blocks, as in a \`fullchain.pem\` or the output of \`openssl s_client -showcerts\`, and the tool checks the chain: each certificate's issuer must be the next one's subject, key identifiers must match, the issuer must be a CA, and each **signature is verified** with the next certificate's public key (RSA, ECDSA and Ed25519). An out-of-order chain or a missing intermediate is the classic cause of "works in Chrome, fails in curl / Java / Android".

## Hostname check

Enter a hostname and the tool checks it against the leaf's SANs with wildcard rules: \`*.example.com\` matches \`api.example.com\` but not \`example.com\` or \`a.b.example.com\`. Browsers ignore the Common Name, so a certificate without SANs is flagged.

## Warnings

Certificates expiring within 30 days, SHA-1 signatures, RSA keys under 2048 bits, TLS leaf certificates valid for more than 398 days (the public CA limit), and self-signed certificates are all flagged.

## Correctness

The test suite generates certificates with \`openssl\` and compares every decoded field with Node's \`X509Certificate\`, including fingerprints, SANs and validity.

## Privacy

Certificates are public, but internal hostnames in them aren't always. Decoding happens in your browser, and the tool never contacts the CA, OCSP responders or the hostname. Paste only certificates: private keys are refused.`,
    faq: [
      {
        q: "How do I get a server's certificate chain?",
        a: "Run openssl s_client -showcerts -connect example.com:443 -servername example.com </dev/null and paste everything between the BEGIN and END CERTIFICATE lines.",
      },
      {
        q: "What order should a certificate chain be in?",
        a: "Leaf first, then each intermediate, each one signed by the next. The root is usually left out because clients already have it in their trust store.",
      },
      {
        q: "Why does my certificate work in browsers but fail in curl?",
        a: "Usually a missing intermediate: browsers can fetch it from the AIA URL, but curl, Java and many libraries can't. Serve the full chain (leaf + intermediates).",
      },
    ],
  },
  since: "2026-12-05",
});
