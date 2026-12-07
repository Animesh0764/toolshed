import { z } from "zod";
import { defineTool } from "../../define";
import { ToolError } from "../../errors";

const ALGS = [
  "HS256",
  "HS384",
  "HS512",
  "RS256",
  "RS384",
  "RS512",
  "PS256",
  "PS384",
  "PS512",
  "ES256",
  "ES384",
  "ES512",
  "EdDSA",
] as const;
const MIN_HMAC_BYTES: Record<string, number> = { HS256: 32, HS384: 48, HS512: 64 };

function parseJsonObject(text: string, what: string): Record<string, unknown> {
  let v: unknown;
  try {
    v = JSON.parse(text);
  } catch {
    throw new ToolError("parse_error", `The ${what} isn't valid JSON.`, {
      hint: `The ${what} must be a JSON object, such as {"sub": "user_123"}.`,
    });
  }
  if (!v || typeof v !== "object" || Array.isArray(v)) throw new ToolError("parse_error", `The ${what} must be a JSON object.`);
  return v as Record<string, unknown>;
}

export default defineTool({
  id: "jwt-encoder",
  name: "JWT Encoder & Signer",
  short: "Create and sign test JWTs with HS256, RS256, ES256 or EdDSA, with exp and iat set for you.",
  category: "security",
  keywords: ["jwt encoder", "jwt generator", "create jwt", "sign jwt online", "jwt builder", "generate test jwt", "hs256 jwt"],
  aliases: ["jwt-sign", "jwt-create", "jwtgen"],
  runtime: "pure",
  sensitive: true,
  input: z.object({
    payload: z
      .string()
      .describe("Claims (JSON)")
      .meta({ widget: "code", lang: "json", placeholder: '{"sub": "user_123", "role": "admin"}' }),
    algorithm: z.enum(ALGS).default("HS256").describe("Algorithm"),
    key: z.string().describe("HMAC secret, or private key (PEM PKCS#8 or JWK)").meta({ widget: "textarea", secret: true }),
    secretEncoding: z
      .enum(["utf8", "base64", "base64url"])
      .default("utf8")
      .describe("HMAC secret is")
      .meta({ showWhen: { algorithm: ["HS256", "HS384", "HS512"] } }),
    expiresIn: z.number().int().min(0).max(31_536_000).default(3600).describe("Expires in (seconds from now; 0 = no exp)"),
    issuedAt: z.boolean().default(true).describe("Set iat to now"),
    kid: z.string().default("").describe("Key ID header (kid), optional").meta({ widget: "text" }),
    extraHeader: z
      .string()
      .default("")
      .describe("Extra header fields (JSON, optional)")
      .meta({ widget: "text", placeholder: '{"typ": "at+jwt"}' }),
  }),
  output: z.object({
    summary: z.string(),
    token: z.string(),
    header: z.string(),
    payload: z.string(),
    warnings: z.array(z.string()),
  }),
  primary: "payload",
  async run(i, ctx) {
    if (!i.key)
      throw new ToolError("empty_key", "Enter a signing key.", {
        hint: "An HMAC secret for HS*, or a private key (PEM or JWK) for RS*, PS*, ES* and EdDSA.",
      });
    const claims = parseJsonObject(i.payload || "{}", "payload");
    const now = Math.floor(ctx.now().getTime() / 1000);
    if (i.issuedAt && claims.iat === undefined) claims.iat = now;
    if (i.expiresIn && claims.exp === undefined) claims.exp = now + i.expiresIn;
    const header: Record<string, unknown> = {
      alg: i.algorithm,
      typ: "JWT",
      ...(i.kid ? { kid: i.kid } : {}),
      ...(i.extraHeader.trim() ? parseJsonObject(i.extraHeader, "extra header") : {}),
    };
    header.alg = i.algorithm;
    const warnings: string[] = [];

    const jose = await import("jose");
    let key: Uint8Array | CryptoKey;
    if (i.algorithm.startsWith("HS")) {
      const s = i.key;
      try {
        key =
          i.secretEncoding === "utf8"
            ? new TextEncoder().encode(s)
            : jose.base64url.decode(s.trim().replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, ""));
      } catch {
        throw new ToolError("invalid_key", "The secret isn't valid base64.", {
          hint: "Switch the secret encoding to utf8 if it's plain text.",
        });
      }
      const min = MIN_HMAC_BYTES[i.algorithm] as number;
      if (key.length < min)
        warnings.push(
          `The secret is ${key.length} bytes. RFC 7518 §3.2 requires at least ${min} bytes for ${i.algorithm}; many libraries will reject this token.`,
        );
      if (/^-----BEGIN/.test(s.trim()))
        warnings.push(
          "The key looks like a PEM key but the algorithm is HMAC; the PEM text was used as a shared secret. Pick RS256/ES256 for asymmetric keys.",
        );
    } else {
      const t = i.key.trim();
      try {
        if (t.startsWith("{")) {
          const jwk = JSON.parse(t);
          if (!jwk.d)
            throw new ToolError("invalid_key", 'That JWK is a public key. Signing needs the private key (with a "d" member).');
          key = (await jose.importJWK(jwk, i.algorithm)) as CryptoKey;
        } else if (/BEGIN (RSA |EC )?PRIVATE KEY/.test(t)) {
          if (/BEGIN (RSA|EC) PRIVATE KEY/.test(t))
            throw new ToolError("invalid_key", "This is a PKCS#1/SEC1 private key; WebCrypto needs PKCS#8.", {
              hint: "Convert it: openssl pkcs8 -topk8 -nocrypt -in key.pem -out key-pkcs8.pem",
            });
          key = await jose.importPKCS8(t, i.algorithm);
        } else if (/BEGIN PUBLIC KEY|BEGIN CERTIFICATE/.test(t)) {
          throw new ToolError("invalid_key", "That's a public key. Signing needs the private key.", {
            hint: "Paste the -----BEGIN PRIVATE KEY----- block, or use the key pair generator to create one.",
          });
        } else
          throw new ToolError("invalid_key", `${i.algorithm} needs a private key as PEM (PKCS#8) or JWK.`, {
            hint: "Use the key pair generator to create a test key.",
          });
      } catch (e) {
        if (e instanceof ToolError) throw e;
        throw new ToolError("invalid_key", `The key doesn't work with ${i.algorithm}.`, {
          hint: "RS*/PS* need an RSA key, ES256/384/512 an ECDSA P-256/384/521 key, EdDSA an Ed25519 key.",
        });
      }
    }
    const payloadJson = JSON.stringify(claims);
    const token = await new jose.CompactSign(new TextEncoder().encode(payloadJson)).setProtectedHeader(header as never).sign(key);
    if (claims.exp === undefined)
      warnings.push("No exp claim: this token never expires. Fine for a local test; never for a real one.");
    return {
      summary: `${i.algorithm} · ${Object.keys(claims).length} claims${typeof claims.exp === "number" ? ` · expires ${new Date(claims.exp * 1000).toISOString()}` : ""}`,
      token,
      header: JSON.stringify(header, null, 2),
      payload: JSON.stringify(JSON.parse(payloadJson), null, 2),
      warnings,
    };
  },
  examples: [
    {
      name: "HS256 test token",
      input: { payload: '{"sub":"user_123","role":"admin"}', key: "toolshed-demo-secret-0123456789abcdef" },
      expect: (o: unknown) => {
        const out = o as { token: string; payload: string };
        const p = JSON.parse(out.payload);
        return out.token.split(".").length === 3 && p.iat === 1796860800 && p.exp === 1796864400;
      },
    },
    {
      name: "jwt.io example (fixed claims, no exp)",
      input: { payload: '{"sub":"1234567890","name":"John Doe","iat":1516239022}', key: "your-256-bit-secret", expiresIn: 0 },
      expect: (o: unknown) =>
        (o as { token: string }).token ===
        "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJzdWIiOiIxMjM0NTY3ODkwIiwibmFtZSI6IkpvaG4gRG9lIiwiaWF0IjoxNTE2MjM5MDIyfQ.SflKxwRJSMeKKF2QT4fwpMeJf36POk6yJV_adQssw5c",
    },
  ],
  related: ["jwt-decoder", "keypair-generator", "hmac-generator", "secret-generator", "jwks-verify"],
  references: [
    { label: "RFC 7519: JSON Web Token", url: "https://www.rfc-editor.org/rfc/rfc7519" },
    { label: "RFC 7515: JSON Web Signature", url: "https://www.rfc-editor.org/rfc/rfc7515" },
    { label: "RFC 7518: JSON Web Algorithms", url: "https://www.rfc-editor.org/rfc/rfc7518" },
  ],
  seo: {
    title: "JWT Encoder — create and sign test tokens",
    description:
      "Create signed JWTs for testing in your browser: HS256/384/512 with a secret, or RS, PS, ES and EdDSA with a PEM or JWK private key. exp and iat are set for you.",
    intro:
      "Write the claims, pick an algorithm and paste a key to get a signed JSON Web Token. iat and exp are filled in from the current time, and weak secrets are flagged. Keys never leave your browser.",
    body: `## What this tool does

It builds a JSON Web Token (RFC 7519): a header naming the algorithm, your claims as the payload, and a signature over both, each base64url-encoded and joined with dots. Use it to create tokens for local development, integration tests, Postman collections and debugging an API's authorization rules without running your identity provider.

## Algorithms and keys

- **HS256 / HS384 / HS512**: HMAC with a shared secret. The secret can be text, base64 or base64url. RFC 7518 requires at least as many bytes as the hash output (32 for HS256); shorter secrets are flagged because libraries such as \`jose\` reject them.
- **RS256 / RS384 / RS512** and **PS256 / PS384 / PS512**: RSA PKCS#1 v1.5 and RSA-PSS.
- **ES256 / ES384 / ES512**: ECDSA with P-256, P-384 and P-521.
- **EdDSA**: Ed25519.

Asymmetric algorithms need a **private** key, as a PKCS#8 PEM (\`-----BEGIN PRIVATE KEY-----\`) or a JWK with the \`d\` member. Old-style \`BEGIN RSA PRIVATE KEY\` / \`BEGIN EC PRIVATE KEY\` files get a one-line \`openssl\` command to convert them. The key pair generator on this site creates matching key pairs and a JWKS for the verifying side.

## Claims and time

\`iat\` (issued at) is set to the current time and \`exp\` to a number of seconds later unless your payload already has them. Set the lifetime to 0 for a token without \`exp\`. Times are Unix seconds, as RFC 7519 requires; a common bug is putting milliseconds there, which makes a token "expire" in the year 57,000. The header gets \`typ: "JWT"\`, an optional \`kid\` so verifiers can pick the key from a JWKS, and any extra fields you add, such as \`typ: "at+jwt"\` for OAuth access tokens.

## Checking the result

Open the token in the JWT decoder to see it decoded and verify the signature with the matching secret or public key. The test suite reproduces jwt.io's reference token byte for byte and verifies tokens for every algorithm with Node's \`crypto\`.

## Privacy

Signing keys can impersonate your users, so everything happens in your browser: the input isn't saved and share links are disabled. Only use real production keys if you understand that risk; test keys are better.`,
    faq: [
      {
        q: "How do I create a JWT for testing?",
        a: "Enter the claims your API expects (sub, scopes, roles), choose the algorithm your API verifies, and paste the matching secret or private key. Copy the token into the Authorization: Bearer header.",
      },
      {
        q: "Why is my HS256 secret rejected?",
        a: "HS256 requires at least 256 bits (32 bytes) of key material under RFC 7518, and strict libraries enforce it. Use a longer secret; the secret generator can create a 32-byte one.",
      },
      {
        q: "What's the difference between RS256 and ES256?",
        a: "Both are asymmetric: you sign with a private key and verify with the public key. RS256 uses RSA (larger keys and signatures); ES256 uses ECDSA P-256 (smaller and faster). Choose what your verifier supports.",
      },
    ],
  },
  since: "2026-12-05",
});
