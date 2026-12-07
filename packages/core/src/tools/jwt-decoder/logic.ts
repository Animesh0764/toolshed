import type { JWK } from "jose";
import { ToolError } from "../../errors";
import { base64urlDecode, utf8Decode } from "../../lib/base64url";
import { formatRelative } from "../../lib/time";

export type KeyFormat = "auto" | "secret" | "secret-base64" | "pem" | "jwk";

export interface DecodedJwt {
  header: Record<string, unknown>;
  payload: unknown;
  payloadIsJson: boolean;
  signature: string;
  signingInput: string;
}

function decodePart(part: string, name: "header" | "payload"): { text: string; json: unknown; isJson: boolean } {
  let text: string;
  try {
    text = utf8Decode(base64urlDecode(part));
  } catch {
    throw new ToolError("bad_base64", `The ${name} segment isn't valid base64url.`, {
      hint: "Check that the token wasn't truncated or wrapped across lines.",
    });
  }
  try {
    return { text, json: JSON.parse(text), isJson: true };
  } catch {
    if (name === "header") {
      throw new ToolError("bad_header", "The header segment isn't valid JSON.", {
        hint: "This doesn't look like a JWT.",
      });
    }
    return { text, json: text, isJson: false };
  }
}

export function decodeJwt(token: string): DecodedJwt {
  const t = token
    .trim()
    .replace(/^Bearer\s+/i, "")
    .replace(/\s+/g, "");
  if (!t)
    throw new ToolError("empty_input", "Token is empty.", {
      hint: "Paste a JWT (three base64url parts separated by dots).",
    });
  const parts = t.split(".");
  if (parts.length === 5) {
    throw new ToolError("jwe", "This is an encrypted JWT (JWE, 5 parts). It can't be decoded without the decryption key.", {
      hint: "Only signed JWTs (JWS, 3 parts) are supported.",
    });
  }
  if (parts.length !== 3) {
    throw new ToolError("bad_format", `A JWT has 3 dot-separated parts; this has ${parts.length}.`, {
      hint: "Copy the whole token, including both dots.",
    });
  }
  const [h, p, s] = parts as [string, string, string];
  const header = decodePart(h, "header");
  if (typeof header.json !== "object" || header.json === null || Array.isArray(header.json)) {
    throw new ToolError("bad_header", "The header must be a JSON object.", {
      hint: "This doesn't look like a JWT.",
    });
  }
  const payload = decodePart(p, "payload");
  return {
    header: header.json as Record<string, unknown>,
    payload: payload.json,
    payloadIsJson: payload.isJson,
    signature: s,
    signingInput: `${h}.${p}`,
  };
}

const TIME_CLAIMS: Record<string, string> = { exp: "Expires", nbf: "Not before", iat: "Issued at" };
const CLAIM_LABELS: Record<string, string> = {
  iss: "Issuer",
  sub: "Subject",
  aud: "Audience",
  jti: "JWT ID",
  ...TIME_CLAIMS,
};

export interface Claim {
  name: string;
  label: string;
  value: unknown;
  human?: string;
}

export function describeClaims(payload: unknown, now: Date): Claim[] {
  if (typeof payload !== "object" || payload === null || Array.isArray(payload)) return [];
  return Object.entries(payload as Record<string, unknown>).map(([name, value]) => {
    const c: Claim = { name, label: CLAIM_LABELS[name] ?? name, value };
    if (name in TIME_CLAIMS && typeof value === "number" && Number.isFinite(value)) {
      const d = new Date(value * 1000);
      c.human = `${d.toISOString()} (${formatRelative(d, now)})`;
    }
    return c;
  });
}

type AlgFamily = "hmac" | "asymmetric" | "none" | "unknown";
function algFamily(alg: unknown): AlgFamily {
  if (alg === "none") return "none";
  if (typeof alg !== "string") return "unknown";
  if (/^HS(256|384|512)$/.test(alg)) return "hmac";
  if (/^(RS|PS|ES)(256|384|512)$/.test(alg) || alg === "EdDSA" || alg === "Ed25519" || alg === "ES256K") {
    return "asymmetric";
  }
  return "unknown";
}

function detectFormat(key: string): Exclude<KeyFormat, "auto"> {
  const k = key.trim();
  if (k.startsWith("-----BEGIN")) return "pem";
  if (k.startsWith("{")) return "jwk";
  return "secret";
}

const PRIVATE_JWK_MEMBERS = ["d", "p", "q", "dp", "dq", "qi", "oth"];

export interface Verification {
  attempted: boolean;
  signatureValid: boolean | null;
  keyType?: string;
  reasons: string[];
}

export async function verifySignature(
  token: string,
  decoded: DecodedJwt,
  rawKey: string,
  format: KeyFormat,
): Promise<Verification> {
  const alg = decoded.header.alg;
  const family = algFamily(alg);
  const fmt = format === "auto" ? detectFormat(rawKey) : format;
  const isSecret = fmt === "secret" || fmt === "secret-base64";

  if (family === "none") {
    return {
      attempted: true,
      signatureValid: false,
      reasons: ['Token uses alg "none": it is unsigned and must never be accepted.'],
    };
  }
  if (family === "unknown") {
    return {
      attempted: true,
      signatureValid: false,
      reasons: [`Unsupported or missing alg ${JSON.stringify(alg)}.`],
    };
  }
  if (family === "asymmetric" && isSecret) {
    return {
      attempted: true,
      signatureValid: false,
      reasons: [
        `Token is signed with ${alg} (public-key), but the key looks like a shared secret. Paste the public key as PEM or JWK.`,
      ],
    };
  }
  if (family === "hmac" && fmt === "pem") {
    return {
      attempted: true,
      signatureValid: false,
      reasons: [
        `Token is signed with ${alg} (HMAC) but you supplied a PEM key. HMAC tokens are verified with the shared secret. Using a public key as an HMAC secret is the classic algorithm-confusion attack.`,
      ],
    };
  }

  const jose = await import("jose");
  let key: Uint8Array | CryptoKey;
  let keyType: string;
  try {
    if (fmt === "secret") {
      key = new TextEncoder().encode(rawKey);
      keyType = "shared secret (UTF-8)";
    } else if (fmt === "secret-base64") {
      key = base64urlDecode(rawKey.trim());
      keyType = "shared secret (base64)";
    } else if (fmt === "pem") {
      const pem = rawKey.trim();
      if (pem.includes("PRIVATE KEY")) {
        throw new ToolError("private_key", "That's a private key. Verification needs the public key.", {
          hint: "Paste the public key (-----BEGIN PUBLIC KEY-----) or certificate instead. Never paste production private keys anywhere.",
        });
      }
      if (pem.includes("BEGIN RSA PUBLIC KEY")) {
        throw new ToolError("pkcs1", "PKCS#1 RSA public keys aren't supported yet.", {
          hint: "Convert with: openssl rsa -RSAPublicKey_in -in key.pem -pubout",
        });
      }
      key = pem.includes("CERTIFICATE") ? await jose.importX509(pem, alg as string) : await jose.importSPKI(pem, alg as string);
      keyType = pem.includes("CERTIFICATE") ? "X.509 certificate" : "public key (SPKI PEM)";
    } else {
      let jwk: Record<string, unknown>;
      try {
        jwk = JSON.parse(rawKey);
      } catch {
        throw new ToolError("bad_jwk", "The key isn't valid JSON.", {
          hint: 'Paste a JWK object or a JWKS ({"keys": [...]}).',
        });
      }
      if (Array.isArray(jwk.keys)) {
        const keys = jwk.keys as Record<string, unknown>[];
        const kid = decoded.header.kid;
        const match = kid !== undefined ? keys.find((k) => k.kid === kid) : keys.length === 1 ? keys[0] : undefined;
        if (!match) {
          return {
            attempted: true,
            signatureValid: false,
            reasons: [
              kid !== undefined
                ? `No key in the JWKS has kid ${JSON.stringify(kid)}.`
                : "The JWKS has several keys and the token has no kid.",
            ],
          };
        }
        jwk = match;
      }
      const pub = Object.fromEntries(Object.entries(jwk).filter(([k]) => !PRIVATE_JWK_MEMBERS.includes(k)));
      const imported = await jose.importJWK(pub as JWK, alg as string);
      key = imported;
      keyType = `JWK (${String(jwk.kty)}${jwk.kid ? `, kid ${String(jwk.kid)}` : ""})`;
    }
  } catch (e) {
    if (e instanceof ToolError) throw e;
    throw new ToolError("bad_key", `Couldn't use the key for ${String(alg)}: ${(e as Error).message}`, {
      hint: "Check that the key type matches the token's alg (RSA for RS*/PS*, EC P-256 for ES256, Ed25519 for EdDSA).",
    });
  }

  try {
    await jose.compactVerify(token, key, { algorithms: [alg as string] });
    return { attempted: true, signatureValid: true, keyType, reasons: [] };
  } catch (e) {
    const code = (e as { code?: string }).code;
    const reason =
      code === "ERR_JWS_SIGNATURE_VERIFICATION_FAILED"
        ? "Signature does not match this key."
        : `Verification failed: ${(e as Error).message}`;
    return { attempted: true, signatureValid: false, keyType, reasons: [reason] };
  }
}
