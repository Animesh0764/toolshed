/** Minimal DER (ASN.1) reader and X.509 certificate parser (RFC 5280). */
import { ToolError } from "../../errors";

export interface Node {
  tag: number;
  cls: number; // 0 universal, 1 application, 2 context, 3 private
  constructed: boolean;
  start: number; // offset of the tag byte
  hdr: number; // header length
  len: number;
  bytes: Uint8Array; // whole DER of this node
  value: Uint8Array; // content
  children: Node[];
}

export function parseDer(buf: Uint8Array, offset = 0, end = buf.length): Node[] {
  const out: Node[] = [];
  let p = offset;
  while (p < end) {
    const start = p;
    const t = buf[p++] as number;
    const cls = t >> 6;
    const constructed = Boolean(t & 0x20);
    let tag = t & 0x1f;
    if (tag === 0x1f) {
      tag = 0;
      let b: number;
      do {
        b = buf[p++] as number;
        tag = (tag << 7) | (b & 0x7f);
      } while (b & 0x80);
    }
    let len = buf[p++] as number;
    if (len === undefined) throw bad();
    if (len & 0x80) {
      const n = len & 0x7f;
      if (n === 0 || n > 4) throw bad();
      len = 0;
      for (let i = 0; i < n; i++) len = len * 256 + (buf[p++] as number);
    }
    const hdr = p - start;
    if (p + len > end) throw bad();
    const value = buf.subarray(p, p + len);
    const node: Node = { tag, cls, constructed, start, hdr, len, bytes: buf.subarray(start, p + len), value, children: [] };
    if (constructed) node.children = parseDer(buf, p, p + len);
    out.push(node);
    p += len;
  }
  return out;
}

const bad = () =>
  new ToolError("invalid_der", "The certificate data is corrupt or truncated (invalid DER).", {
    hint: "Paste the whole PEM block, from -----BEGIN CERTIFICATE----- to -----END CERTIFICATE-----.",
  });

export function oid(v: Uint8Array): string {
  const parts: number[] = [Math.floor((v[0] as number) / 40), (v[0] as number) % 40];
  let n = 0;
  for (let i = 1; i < v.length; i++) {
    n = n * 128 + ((v[i] as number) & 0x7f);
    if (!((v[i] as number) & 0x80)) {
      parts.push(n);
      n = 0;
    }
  }
  return parts.join(".");
}

const OIDS: Record<string, string> = {
  "2.5.4.3": "CN",
  "2.5.4.6": "C",
  "2.5.4.7": "L",
  "2.5.4.8": "ST",
  "2.5.4.10": "O",
  "2.5.4.11": "OU",
  "2.5.4.5": "serialNumber",
  "1.2.840.113549.1.9.1": "emailAddress",
  "0.9.2342.19200300.100.1.25": "DC",
  "1.2.840.113549.1.1.1": "RSA",
  "1.2.840.10045.2.1": "EC",
  "1.3.101.112": "Ed25519",
  "1.3.101.113": "Ed448",
  "1.2.840.113549.1.1.5": "sha1WithRSAEncryption",
  "1.2.840.113549.1.1.11": "sha256WithRSAEncryption",
  "1.2.840.113549.1.1.12": "sha384WithRSAEncryption",
  "1.2.840.113549.1.1.13": "sha512WithRSAEncryption",
  "1.2.840.113549.1.1.10": "RSASSA-PSS",
  "1.2.840.113549.1.1.4": "md5WithRSAEncryption",
  "1.2.840.10045.4.3.2": "ecdsa-with-SHA256",
  "1.2.840.10045.4.3.3": "ecdsa-with-SHA384",
  "1.2.840.10045.4.3.4": "ecdsa-with-SHA512",
  "1.2.840.10045.3.1.7": "P-256",
  "1.3.132.0.34": "P-384",
  "1.3.132.0.35": "P-521",
  "2.5.29.17": "subjectAltName",
  "2.5.29.19": "basicConstraints",
  "2.5.29.15": "keyUsage",
  "2.5.29.37": "extKeyUsage",
  "2.5.29.14": "subjectKeyIdentifier",
  "2.5.29.35": "authorityKeyIdentifier",
  "2.5.29.31": "cRLDistributionPoints",
  "2.5.29.32": "certificatePolicies",
  "1.3.6.1.5.5.7.1.1": "authorityInfoAccess",
  "1.3.6.1.4.1.11129.2.4.2": "SCT list (Certificate Transparency)",
  "1.3.6.1.5.5.7.3.1": "serverAuth",
  "1.3.6.1.5.5.7.3.2": "clientAuth",
  "1.3.6.1.5.5.7.3.3": "codeSigning",
  "1.3.6.1.5.5.7.3.4": "emailProtection",
  "1.3.6.1.5.5.7.3.8": "timeStamping",
  "1.3.6.1.5.5.7.3.9": "OCSPSigning",
  "1.3.6.1.5.5.7.48.1": "OCSP",
  "1.3.6.1.5.5.7.48.2": "caIssuers",
};
export const oidName = (o: string) => OIDS[o] ?? o;

const dec = (b: Uint8Array) => new TextDecoder().decode(b);
const hex = (b: Uint8Array) => Array.from(b, (x) => x.toString(16).padStart(2, "0")).join("");

function str(n: Node): string {
  if (n.tag === 30) {
    // BMPString (UTF-16BE)
    let s = "";
    for (let i = 0; i + 1 < n.value.length; i += 2)
      s += String.fromCharCode(((n.value[i] as number) << 8) | (n.value[i + 1] as number));
    return s;
  }
  return dec(n.value);
}

function name(n: Node): { text: string; attrs: [string, string][] } {
  const attrs: [string, string][] = [];
  for (const rdn of n.children)
    for (const atv of rdn.children) attrs.push([oidName(oid((atv.children[0] as Node).value)), str(atv.children[1] as Node)]);
  return { text: attrs.map(([k, v]) => `${k}=${v}`).join(", "), attrs };
}

function time(n: Node): Date {
  const s = dec(n.value);
  const m =
    n.tag === 23
      ? /^(\d{2})(\d{2})(\d{2})(\d{2})(\d{2})(\d{2})Z$/.exec(s)
      : /^(\d{4})(\d{2})(\d{2})(\d{2})(\d{2})(\d{2})Z$/.exec(s);
  if (!m) throw bad();
  let y = Number(m[1]);
  if (n.tag === 23) y += y >= 50 ? 1900 : 2000; // RFC 5280 §4.1.2.5.1
  return new Date(Date.UTC(y, Number(m[2]) - 1, Number(m[3]), Number(m[4]), Number(m[5]), Number(m[6])));
}

export interface Cert {
  der: Uint8Array;
  version: number;
  serial: string;
  signatureAlgorithm: string;
  issuer: string;
  subject: string;
  subjectCN: string | null;
  notBefore: Date;
  notAfter: Date;
  publicKey: string;
  sans: string[];
  isCA: boolean | null;
  pathLen: number | null;
  keyUsage: string[];
  extKeyUsage: string[];
  ski: string | null;
  aki: string | null;
  ocsp: string[];
  caIssuers: string[];
  crl: string[];
  extensions: string[];
  /** Raw TBSCertificate, signature algorithm OID and signature value, for chain checks. */
  tbs: Uint8Array;
  sigAlgOid: string;
  signature: Uint8Array;
  spki: Uint8Array;
}

const KU = [
  "digitalSignature",
  "nonRepudiation",
  "keyEncipherment",
  "dataEncipherment",
  "keyAgreement",
  "keyCertSign",
  "cRLSign",
  "encipherOnly",
  "decipherOnly",
];

export function parseCert(der: Uint8Array): Cert {
  const [cert] = parseDer(der);
  if (cert?.tag !== 16 || cert.children.length !== 3)
    throw new ToolError("not_a_certificate", "This isn't an X.509 certificate.", {
      hint: "Paste a PEM certificate. Private keys and CSRs aren't supported here.",
    });
  const [tbs, sigAlg, sigVal] = cert.children as [Node, Node, Node];
  let i = 0;
  let version = 1;
  if (tbs.children[0]?.cls === 2 && tbs.children[0].tag === 0) {
    version = ((tbs.children[0].children[0] as Node).value[0] as number) + 1;
    i++;
  }
  const serial = hex((tbs.children[i++] as Node).value).replace(/^00(?=[89a-f])/, "");
  const sigAlgOid = oid((sigAlg.children[0] as Node).value);
  i++; // inner signature algorithm
  const issuer = name(tbs.children[i++] as Node);
  const validity = tbs.children[i++] as Node;
  const subject = name(tbs.children[i++] as Node);
  const spki = tbs.children[i++] as Node;
  const keyAlg = oid(((spki.children[0] as Node).children[0] as Node).value);
  let publicKey = oidName(keyAlg);
  if (publicKey === "RSA") {
    const bits = (spki.children[1] as Node).value.subarray(1);
    const rsa = parseDer(bits)[0] as Node;
    const n = (rsa.children[0] as Node).value;
    const lead = n[0] === 0 ? 1 : 0;
    const top = n[lead] as number;
    publicKey = `RSA ${(n.length - lead - 1) * 8 + (top ? 32 - Math.clz32(top) : 0)}-bit`;
  } else if (publicKey === "EC") {
    const curve = (spki.children[0] as Node).children[1];
    publicKey = `ECDSA ${curve ? oidName(oid(curve.value)) : ""}`.trim();
  }
  const out: Cert = {
    der,
    version,
    serial,
    signatureAlgorithm: oidName(sigAlgOid),
    issuer: issuer.text,
    subject: subject.text,
    subjectCN: subject.attrs.find(([k]) => k === "CN")?.[1] ?? null,
    notBefore: time(validity.children[0] as Node),
    notAfter: time(validity.children[1] as Node),
    publicKey,
    sans: [],
    isCA: null,
    pathLen: null,
    keyUsage: [],
    extKeyUsage: [],
    ski: null,
    aki: null,
    ocsp: [],
    caIssuers: [],
    crl: [],
    extensions: [],
    tbs: tbs.bytes,
    sigAlgOid,
    signature: sigVal.value.subarray(1),
    spki: spki.bytes,
  };
  const extWrap = tbs.children.slice(i).find((c) => c.cls === 2 && c.tag === 3);
  for (const ext of extWrap?.children[0]?.children ?? []) {
    const id = oid((ext.children[0] as Node).value);
    const critical = ext.children.length === 3 && (ext.children[1] as Node).tag === 1 && (ext.children[1] as Node).value[0] !== 0;
    const inner = parseDer((ext.children[ext.children.length - 1] as Node).value)[0] as Node;
    out.extensions.push(`${oidName(id)}${critical ? " (critical)" : ""}`);
    switch (id) {
      case "2.5.29.17":
        for (const g of inner.children) {
          if (g.tag === 2) out.sans.push(`DNS:${dec(g.value)}`);
          else if (g.tag === 7)
            out.sans.push(
              `IP:${g.value.length === 4 ? Array.from(g.value).join(".") : (hex(g.value).match(/.{4}/g) ?? []).join(":")}`,
            );
          else if (g.tag === 1) out.sans.push(`email:${dec(g.value)}`);
          else if (g.tag === 6) out.sans.push(`URI:${dec(g.value)}`);
        }
        break;
      case "2.5.29.19":
        out.isCA = inner.children[0]?.tag === 1 ? inner.children[0].value[0] !== 0 : false;
        if (inner.children.find((c) => c.tag === 2))
          out.pathLen = Number(`0x${hex(inner.children.find((c) => c.tag === 2)?.value ?? new Uint8Array([0]))}`);
        break;
      case "2.5.29.15": {
        const unused = inner.value[0] as number;
        let bits = 0;
        for (let k = 1; k < inner.value.length; k++) bits = (bits << 8) | (inner.value[k] as number);
        const total = (inner.value.length - 1) * 8 - unused;
        for (let b = 0; b < total; b++)
          if (bits & (1 << ((inner.value.length - 1) * 8 - 1 - b))) out.keyUsage.push(KU[b] ?? `bit${b}`);
        break;
      }
      case "2.5.29.37":
        out.extKeyUsage = inner.children.map((c) => oidName(oid(c.value)));
        break;
      case "2.5.29.14":
        out.ski = hex(inner.value);
        break;
      case "2.5.29.35":
        out.aki = inner.children.find((c) => c.cls === 2 && c.tag === 0)
          ? hex((inner.children.find((c) => c.cls === 2 && c.tag === 0) as Node).value)
          : null;
        break;
      case "1.3.6.1.5.5.7.1.1":
        for (const ad of inner.children) {
          const method = oid((ad.children[0] as Node).value);
          const loc = dec((ad.children[1] as Node).value);
          if (method === "1.3.6.1.5.5.7.48.1") out.ocsp.push(loc);
          else if (method === "1.3.6.1.5.5.7.48.2") out.caIssuers.push(loc);
        }
        break;
      case "2.5.29.31": {
        const walk = (n: Node) => {
          if (n.cls === 2 && n.tag === 6 && !n.constructed) out.crl.push(dec(n.value));
          for (const c of n.children) walk(c);
        };
        walk(inner);
        break;
      }
    }
  }
  return out;
}

/** Split pasted text into DER certificates (PEM blocks, or a single base64/hex DER blob). */
export function extractDer(text: string): Uint8Array[] {
  const blocks = [...text.matchAll(/-----BEGIN ([A-Z0-9 ]+)-----([\s\S]*?)-----END \1-----/g)];
  const b64 = (s: string) => Uint8Array.from(atob(s.replace(/[^A-Za-z0-9+/=]/g, "")), (c) => c.charCodeAt(0));
  if (blocks.length) {
    const certs = blocks.filter((b) => /CERTIFICATE$/.test(b[1] as string) && !/REQUEST/.test(b[1] as string));
    if (!certs.length) {
      const kinds = [...new Set(blocks.map((b) => b[1]))].join(", ");
      throw new ToolError("not_a_certificate", `This is a ${kinds}, not a certificate.`, {
        hint: /PRIVATE KEY/.test(kinds)
          ? "Private keys don't belong in a certificate decoder. Paste the certificate (the .crt / .pem file) instead."
          : "Paste a -----BEGIN CERTIFICATE----- block.",
      });
    }
    return certs.map((b) => b64((b[2] as string).replace(/^[A-Za-z-]+:.*$/gm, "")));
  }
  const t = text.trim();
  if (/^[0-9a-fA-F\s:]+$/.test(t) && t.replace(/[\s:]/g, "").length % 2 === 0)
    return [Uint8Array.from((t.replace(/[\s:]/g, "").match(/../g) ?? []).map((h) => Number.parseInt(h, 16)))];
  if (/^[A-Za-z0-9+/=\s]+$/.test(t) && t.startsWith("MII")) return [b64(t)];
  throw new ToolError("not_a_certificate", "No certificate found.", {
    hint: "Paste a PEM certificate (-----BEGIN CERTIFICATE-----), or several for a chain.",
  });
}
