import { z } from "zod";
import { defineTool } from "../../define";
import { base64urlDecode } from "../../lib/base64url";
import { formatRelative } from "../../lib/time";
import { decodeJwt, describeClaims, verifySignature } from "./logic";

const HMAC_MIN_BYTES: Record<string, number> = { HS256: 32, HS384: 48, HS512: 64 };

export default defineTool({
  id: "jwt-decoder",
  name: "JWT Decoder & Verifier",
  short: "Decode a JWT's header and claims, see expiry as relative time, and verify the signature.",
  category: "security",
  keywords: ["jwt decoder", "jwt verify", "decode jwt", "json web token", "jwt signature", "jws", "bearer token", "jwt expiry"],
  aliases: ["jwt"],
  runtime: "pure",
  sensitive: true,
  input: z.object({
    token: z
      .string()
      .describe('JWT to decode (a leading "Bearer " is ignored)')
      .meta({ widget: "code", lang: "text", placeholder: "eyJhbGciOi…" }),
    key: z
      .string()
      .default("")
      .describe("Key to verify the signature: HMAC secret, PEM public key/certificate, JWK or JWKS. Leave empty to only decode")
      .meta({ widget: "textarea", secret: true }),
    keyFormat: z
      .enum(["auto", "secret", "secret-base64", "pem", "jwk"])
      .default("auto")
      .describe("How to read the key. Auto detects PEM and JWK; anything else is a UTF-8 secret"),
    clockSkewSec: z.number().int().min(0).max(3600).default(0).describe("Clock skew allowed for exp/nbf, in seconds"),
  }),
  output: z.object({
    summary: z.string(),
    valid: z.boolean().nullable().describe("null when no key was given (decode only)"),
    header: z.record(z.string(), z.unknown()),
    payload: z.unknown(),
    claims: z.array(z.object({ name: z.string(), label: z.string(), value: z.unknown(), human: z.string().optional() })),
    signature: z.string(),
    verification: z.object({
      attempted: z.boolean(),
      signatureValid: z.boolean().nullable(),
      keyType: z.string().optional(),
      reasons: z.array(z.string()),
    }),
    expired: z.boolean().nullable(),
    notYetValid: z.boolean().nullable(),
    reasons: z.array(z.string()),
    warnings: z.array(z.string()),
  }),
  primary: "token",
  async run({ token, key, keyFormat, clockSkewSec }, ctx) {
    const decoded = decodeJwt(token);
    const now = ctx.now();
    const nowSec = now.getTime() / 1000;
    const alg = String(decoded.header.alg ?? "?");
    const p = (
      decoded.payloadIsJson && typeof decoded.payload === "object" && decoded.payload !== null ? decoded.payload : {}
    ) as Record<string, unknown>;

    const exp = typeof p.exp === "number" ? p.exp : undefined;
    const nbf = typeof p.nbf === "number" ? p.nbf : undefined;
    const expired = exp === undefined ? null : nowSec > exp + clockSkewSec;
    const notYetValid = nbf === undefined ? null : nowSec < nbf - clockSkewSec;

    const warnings: string[] = [];
    if (!decoded.payloadIsJson) warnings.push("The payload isn't JSON, so this is a JWS but not a JWT. Claims can't be checked.");
    if (decoded.payloadIsJson && exp === undefined) warnings.push("No exp claim: this token never expires.");
    if (alg === "none") warnings.push('alg is "none": the token is unsigned. Never accept it.');

    const trimmedKey = key.trim();
    const verification = trimmedKey
      ? await verifySignature(`${decoded.signingInput}.${decoded.signature}`, decoded, trimmedKey, keyFormat)
      : { attempted: false, signatureValid: null, reasons: [] as string[] };

    const minBytes = HMAC_MIN_BYTES[alg];
    if (trimmedKey && minBytes && (keyFormat === "auto" || keyFormat === "secret" || keyFormat === "secret-base64")) {
      const len =
        keyFormat === "secret-base64" ? base64urlDecode(trimmedKey).length : new TextEncoder().encode(trimmedKey).length;
      if (len < minBytes) {
        warnings.push(
          `The ${alg} secret is ${len} bytes. RFC 7518 §3.2 requires at least ${minBytes} bytes, and short secrets can be brute-forced.`,
        );
      }
    }

    const reasons = [...verification.reasons];
    if (trimmedKey) {
      if (expired && exp !== undefined) reasons.push(`Token expired ${formatRelative(new Date(exp * 1000), now)}.`);
      if (notYetValid && nbf !== undefined)
        reasons.push(`Token isn't valid yet (nbf is ${formatRelative(new Date(nbf * 1000), now)}).`);
    }
    const valid = trimmedKey ? verification.signatureValid === true && !expired && !notYetValid : null;

    const sigText = !verification.attempted
      ? "not verified (no key)"
      : verification.signatureValid
        ? "signature valid"
        : "signature INVALID";
    const timeText =
      exp === undefined
        ? "no expiry"
        : expired
          ? `expired ${formatRelative(new Date(exp * 1000), now)}`
          : `expires ${formatRelative(new Date(exp * 1000), now)}`;

    return {
      summary: `${alg} · ${sigText} · ${timeText}`,
      valid,
      header: decoded.header,
      payload: decoded.payload,
      claims: describeClaims(decoded.payload, now),
      signature: decoded.signature,
      verification,
      expired,
      notYetValid,
      reasons,
      warnings,
    };
  },
  examples: [
    {
      name: "HS256 token verified with its secret",
      input: {
        token:
          "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJzdWIiOiJ1c2VyXzEyMyIsIm5hbWUiOiJBc2hhIFJhbyIsInJvbGUiOiJhZG1pbiIsImlhdCI6MTc5Njg1NzIwMCwiZXhwIjoxNzk2ODcyMzIwfQ.XoyztU4JlrITbFOLmCmxVghE8eWTUcqNpaMhVT5Xt9A",
        key: "toolshed-demo-secret-0123456789abcdef",
      },
      expect: {
        summary: "HS256 · signature valid · expires in 3h 12m",
        valid: true,
        header: { alg: "HS256", typ: "JWT" },
        payload: { sub: "user_123", name: "Asha Rao", role: "admin", iat: 1796857200, exp: 1796872320 },
        claims: [
          { name: "sub", label: "Subject", value: "user_123" },
          { name: "name", label: "name", value: "Asha Rao" },
          { name: "role", label: "role", value: "admin" },
          { name: "iat", label: "Issued at", value: 1796857200, human: "2026-12-09T23:00:00.000Z (1h ago)" },
          { name: "exp", label: "Expires", value: 1796872320, human: "2026-12-10T03:12:00.000Z (in 3h 12m)" },
        ],
        signature: "XoyztU4JlrITbFOLmCmxVghE8eWTUcqNpaMhVT5Xt9A",
        verification: {
          attempted: true,
          signatureValid: true,
          keyType: "shared secret (UTF-8)",
          reasons: [],
        },
        expired: false,
        notYetValid: null,
        reasons: [],
        warnings: [],
      },
    },
    {
      name: "Expired token, decode only",
      input: {
        token:
          "Bearer eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJodHRwczovL2F1dGguZXhhbXBsZS5jb20iLCJzdWIiOiJzdmMtYmlsbGluZyIsImF1ZCI6ImFwaSIsImlhdCI6MTc5Njc3NDQwMCwiZXhwIjoxNzk2ODUzNjAwfQ.xoEQk3YC_YDmfIXDdziSKEkiSLN9i8_S7aSbC0Z8vRY",
      },
      expect: {
        summary: "HS256 · not verified (no key) · expired 2h ago",
        valid: null,
        header: { alg: "HS256", typ: "JWT" },
        payload: {
          iss: "https://auth.example.com",
          sub: "svc-billing",
          aud: "api",
          iat: 1796774400,
          exp: 1796853600,
        },
        claims: [
          { name: "iss", label: "Issuer", value: "https://auth.example.com" },
          { name: "sub", label: "Subject", value: "svc-billing" },
          { name: "aud", label: "Audience", value: "api" },
          { name: "iat", label: "Issued at", value: 1796774400, human: "2026-12-09T00:00:00.000Z (1d ago)" },
          { name: "exp", label: "Expires", value: 1796853600, human: "2026-12-09T22:00:00.000Z (2h ago)" },
        ],
        signature: "xoEQk3YC_YDmfIXDdziSKEkiSLN9i8_S7aSbC0Z8vRY",
        verification: { attempted: false, signatureValid: null, reasons: [] },
        expired: true,
        notYetValid: null,
        reasons: [],
        warnings: [],
      },
    },
    {
      name: "RFC 7515 ES256 example with a JWK",
      input: {
        token:
          "eyJhbGciOiJFUzI1NiJ9.eyJpc3MiOiJqb2UiLA0KICJleHAiOjEzMDA4MTkzODAsDQogImh0dHA6Ly9leGFtcGxlLmNvbS9pc19yb290Ijp0cnVlfQ.DtEhU3ljbEg8L38VWAfUAqOyKAM6-Xx-F4GawxaepmXFCgfTjDxw5djxLa8ISlSApmWQxfKTUJqPP3-Kg6NU1Q",
        key: '{"kty":"EC","crv":"P-256","x":"f83OJ3D2xF1Bg8vub9tLe1gHMzV76e8Tus9uPHvRVEU","y":"x_FEzRu9m36HLN_tue659LNpXW6pCyStikYjKIWI5a0"}',
      },
      expect: (out: unknown) => {
        const o = out as { valid: boolean; expired: boolean; verification: { signatureValid: boolean } };
        return o.verification.signatureValid === true && o.expired === true && o.valid === false;
      },
    },
  ],
  related: ["jwt-encoder", "jwks-verify", "base64", "hmac-generator", "timestamp-converter"],
  references: [
    { label: "RFC 7519: JSON Web Token (JWT)", url: "https://www.rfc-editor.org/rfc/rfc7519" },
    { label: "RFC 7515: JSON Web Signature (JWS)", url: "https://www.rfc-editor.org/rfc/rfc7515" },
    { label: "RFC 7518: JSON Web Algorithms (JWA)", url: "https://www.rfc-editor.org/rfc/rfc7518" },
    { label: "RFC 8037: EdDSA for JOSE", url: "https://www.rfc-editor.org/rfc/rfc8037" },
  ],
  seo: {
    title: "JWT Decoder & Verifier — decode and check signatures",
    description:
      "Decode any JWT, read exp/iat/nbf as relative time, and verify HS256, RS256, ES256 or EdDSA signatures with a secret, PEM or JWK. Runs locally in your browser.",
    intro:
      "Paste a JSON Web Token to see its header and claims, when it expires, and whether its signature is valid for a key. Tokens and keys never leave your browser.",
    body: `## What this tool does

A JWT (JSON Web Token) is three base64url segments separated by dots: a **header** that names the signing algorithm, a **payload** of claims, and a **signature**. This tool decodes the first two, shows every claim with its registered name (issuer, subject, audience and so on), and converts the time claims \`exp\`, \`iat\` and \`nbf\` from Unix seconds into an ISO date plus relative time, such as "expires in 3h 12m" or "expired 2h ago".

Decoding is not verification. Anyone can create a token with any claims. A token can be trusted only after its signature has been checked against the right key.

## Verifying the signature

Paste a key to verify. The tool accepts:

- an **HMAC secret** for HS256, HS384 and HS512 (as UTF-8 text, or base64 if your provider gives a base64 secret),
- a **PEM public key** (\`-----BEGIN PUBLIC KEY-----\`) or an **X.509 certificate** for RS*, PS*, ES* and EdDSA,
- a **JWK**, or a whole **JWKS** document. With a JWKS, the key whose \`kid\` matches the token header is used.

Only the algorithm named in the header is allowed, and the tool refuses the classic algorithm-confusion attack: a PEM public key is never used as an HMAC secret. If you paste a JWK that includes private members, they are stripped and only the public part is used. The result is a clear pass or fail, with reasons such as "Signature does not match this key" or "Token expired 2h ago".

## Warnings that catch real bugs

The tool flags tokens with \`alg: none\`, tokens with no \`exp\` claim, and HMAC secrets shorter than the hash size, which RFC 7518 §3.2 forbids because they can be brute-forced offline.

## Tested against the RFCs

Verification uses the \`jose\` library and is tested in CI against the HS256, RS256 and ES256 examples in RFC 7515 Appendix A and the Ed25519 example in RFC 8037.

## Use it from the CLI or an AI agent

Run \`npx toolshed-cli jwt <token> --key "$JWT_SECRET"\`. The exit code is 1 when verification fails, so it works in scripts. Through the MCP server, Claude Code or Cursor can decode and verify tokens instead of guessing what a base64 blob contains.

## Is it safe to paste a production token?

Everything runs in your browser. The status bar counts network requests, and it stays at zero. This page never saves your input or puts it in a share link. Still, treat live tokens as credentials and rotate any secret you suspect has leaked.`,
    faq: [
      {
        q: "Can this tool tell me if a JWT is valid without the key?",
        a: "No. Without the key it can only decode the token and check timing claims like exp. Anyone can forge a token's contents; only signature verification proves who issued it.",
      },
      {
        q: "Why does my RS256 token fail with a secret?",
        a: "RS256 is a public-key algorithm. Verify it with the issuer's public key (PEM, certificate or JWK), usually published at a JWKS URL such as /.well-known/jwks.json.",
      },
      {
        q: "My provider's secret is base64. Which format do I choose?",
        a: 'Choose "secret-base64". Some providers give the HMAC secret base64-encoded and sign with the decoded bytes, so verifying with the text form will fail.',
      },
      {
        q: "Does it support encrypted tokens (JWE)?",
        a: "No. Five-part encrypted tokens are detected and reported. Only signed tokens (JWS, three parts) can be decoded and verified.",
      },
    ],
  },
  since: "2026-12-04",
});
