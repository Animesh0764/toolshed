import { z } from "zod";
import { requireFetch } from "../../context";
import { defineTool } from "../../define";
import { ToolError } from "../../errors";
import { formatRelative } from "../../lib/time";
import { decodeJwt, verifySignature } from "../jwt-decoder/logic";
import { JWS_VECTORS } from "../jwt-decoder/vectors";

interface Jwks {
  keys: Record<string, unknown>[];
}

async function getJson(
  fetchFn: NonNullable<ReturnType<typeof requireFetch>>,
  url: string,
  signal: AbortSignal,
): Promise<unknown> {
  let res: Response;
  try {
    res = await fetchFn(url, { signal, headers: { Accept: "application/json" }, redirect: "follow" });
  } catch {
    throw new ToolError("network_error", `Couldn't fetch ${url}.`, {
      hint: "The server may be unreachable, or it doesn't allow cross-origin requests from a browser (CORS). The CLI isn't limited by CORS.",
    });
  }
  if (!res.ok)
    throw new ToolError("network_error", `${url} returned HTTP ${res.status}.`, {
      hint: "Check the URL; JWKS endpoints usually end in /jwks.json, /.well-known/jwks.json or /certs.",
    });
  try {
    return await res.json();
  } catch {
    throw new ToolError("network_error", `${url} didn't return JSON.`);
  }
}

/** URL → JWKS, following OpenID discovery: issuer URL, .well-known/openid-configuration, or the JWKS itself. */
async function resolveJwks(input: string, ctx: Parameters<typeof requireFetch>[0]): Promise<{ jwks: Jwks; sources: string[] }> {
  const t = input.trim();
  if (t.startsWith("{")) {
    let j: unknown;
    try {
      j = JSON.parse(t);
    } catch {
      throw new ToolError("parse_error", "The pasted JWKS isn't valid JSON.");
    }
    const keys = (j as Jwks).keys ?? ((j as { kty?: string }).kty ? [j as Record<string, unknown>] : undefined);
    if (!Array.isArray(keys)) throw new ToolError("invalid_jwks", 'That JSON isn\'t a JWKS: expected {"keys": [...]}.');
    return { jwks: { keys }, sources: ["pasted JWKS"] };
  }
  let url: URL;
  try {
    url = new URL(t);
  } catch {
    throw new ToolError("invalid_url", "Enter a JWKS or issuer URL, or paste the JWKS JSON.", {
      hint: "For example https://www.googleapis.com/oauth2/v3/certs or https://accounts.google.com",
    });
  }
  if (url.protocol !== "https:" && !/^(localhost|127\.0\.0\.1)$/.test(url.hostname))
    throw new ToolError("invalid_url", "Use an https:// URL.");
  const f = requireFetch(ctx);
  const sources: string[] = [];
  let target = url.href;
  // A bare issuer (no path, or not ending in json/certs/keys) → discovery document.
  if (!/(jwks|certs|keys)[^/]*$/i.test(url.pathname) && !/openid-configuration$/.test(url.pathname))
    target = `${url.href.replace(/\/$/, "")}/.well-known/openid-configuration`;
  let data = await getJson(f, target, ctx.signal);
  sources.push(target);
  const jwksUri = (data as { jwks_uri?: string }).jwks_uri;
  if (jwksUri) {
    data = await getJson(f, jwksUri, ctx.signal);
    sources.push(jwksUri);
  }
  if (!Array.isArray((data as Jwks).keys))
    throw new ToolError("invalid_jwks", `${sources[sources.length - 1]} didn't return a JWKS ({"keys": [...]}).`);
  return { jwks: data as Jwks, sources };
}

const RS256 = JWS_VECTORS.find((v) => v.alg === "RS256") as (typeof JWS_VECTORS)[number];
const DEMO_JWKS = JSON.stringify({ keys: [{ ...JSON.parse(RS256.key), kid: "rfc7515-a2", use: "sig", alg: "RS256" }] }, null, 2);

export default defineTool({
  id: "jwks-verify",
  name: "JWT Verify with JWKS",
  short: "Verify a JWT with a JWKS URL or OIDC issuer: key by kid, signature, iss, aud and expiry.",
  category: "security",
  keywords: [
    "jwks verify jwt",
    "verify jwt with jwks url",
    "oidc jwt validation",
    "jwks_uri",
    "auth0 jwks",
    "cognito jwks",
    "google jwt verify",
  ],
  aliases: ["jwks", "jwt-verify"],
  runtime: "network",
  sensitive: true,
  input: z.object({
    token: z.string().describe("JWT").meta({ widget: "textarea", secret: true, placeholder: "eyJhbGciOiJSUzI1NiIsImtpZCI6…" }),
    jwks: z.string().describe("JWKS URL, issuer URL, or pasted JWKS JSON").meta({
      widget: "textarea",
      placeholder: "https://accounts.google.com  ·  https://example.auth0.com/.well-known/jwks.json",
    }),
    issuer: z.string().default("").describe("Expected iss (optional)").meta({ widget: "text" }),
    audience: z.string().default("").describe("Expected aud (optional)").meta({ widget: "text" }),
    clockSkewSec: z.number().int().min(0).max(3600).default(60).describe("Allowed clock skew (seconds)"),
  }),
  output: z.object({
    summary: z.string(),
    valid: z.boolean(),
    signatureValid: z.boolean().nullable(),
    alg: z.string(),
    kid: z.string().nullable(),
    keysInSet: z.array(z.string()).describe("kids available in the JWKS"),
    sources: z.array(z.string()),
    claims: z.object({
      iss: z.string().nullable(),
      aud: z.string().nullable(),
      sub: z.string().nullable(),
      exp: z.string().nullable(),
    }),
    reasons: z.array(z.string()),
    warnings: z.array(z.string()),
  }),
  primary: "token",
  async run(i, ctx) {
    if (!i.token.trim())
      throw new ToolError("empty_input", "Paste a JWT.", { hint: "It's the value after 'Bearer ' in an Authorization header." });
    if (!i.jwks.trim())
      throw new ToolError("empty_jwks", "Enter the JWKS URL, the issuer URL or the JWKS JSON.", {
        hint: "Most providers publish it at <issuer>/.well-known/jwks.json, or discoverable from <issuer>/.well-known/openid-configuration.",
      });
    const decoded = decodeJwt(i.token.trim());
    const { jwks, sources } = await resolveJwks(i.jwks, ctx);
    const reasons: string[] = [];
    const warnings: string[] = [];
    const alg = String(decoded.header.alg ?? "?");
    const kid = typeof decoded.header.kid === "string" ? decoded.header.kid : null;
    const kids = jwks.keys.map((k) => String(k.kid ?? "(no kid)"));
    if (jwks.keys.some((k) => k.d !== undefined))
      warnings.push("The JWKS contains private key material (d). A published JWKS must only contain public keys.");
    // Refuse symmetric/unsigned algs before touching keys: a JWKS holds public keys, and accepting HS* with one is key confusion.
    const unsafeAlg = /^HS/.test(alg) || alg === "none";
    const v = unsafeAlg
      ? { signatureValid: null as boolean | null, reasons: [] as string[] }
      : await verifySignature(i.token.trim(), decoded, JSON.stringify(jwks), "jwk");
    if (!unsafeAlg && v.signatureValid !== true)
      reasons.push(...(v.reasons.length ? v.reasons : ["Signature doesn't verify with any key in the set."]));
    if (kid && !kids.includes(kid))
      warnings.push(
        "Keys rotate: if the kid was valid earlier, the issuer may have removed the key; fetch the JWKS again and check the token's age.",
      );

    const p = (decoded.payloadIsJson ? decoded.payload : {}) as Record<string, unknown>;
    const now = ctx.now().getTime() / 1000;
    const aud = Array.isArray(p.aud) ? (p.aud as string[]) : typeof p.aud === "string" ? [p.aud] : [];
    if (i.issuer.trim() && p.iss !== i.issuer.trim())
      reasons.push(`iss is ${JSON.stringify(p.iss ?? null)}, expected ${JSON.stringify(i.issuer.trim())}.`);
    if (i.audience.trim() && !aud.includes(i.audience.trim()))
      reasons.push(`aud is ${JSON.stringify(p.aud ?? null)}, which doesn't include ${JSON.stringify(i.audience.trim())}.`);
    if (!i.audience.trim() && aud.length)
      warnings.push("Set the expected audience: accepting tokens minted for another application is a common vulnerability.");
    if (typeof p.exp === "number" && now > p.exp + i.clockSkewSec)
      reasons.push(`The token expired ${formatRelative(new Date(p.exp * 1000), ctx.now())}.`);
    if (typeof p.nbf === "number" && now < p.nbf - i.clockSkewSec)
      reasons.push(`The token isn't valid until ${new Date(p.nbf * 1000).toISOString()}.`);
    if (/^HS/.test(alg))
      reasons.unshift(
        `alg is ${alg} (HMAC). Tokens verified with a JWKS must use an asymmetric algorithm; accepting HS* here enables key-confusion attacks.`,
      );
    if (alg === "none") reasons.unshift('alg is "none": the token is unsigned. Never accept it.');
    const valid = reasons.length === 0 && v.signatureValid === true;
    return {
      summary: valid
        ? `Valid ${alg} token${kid ? ` (kid ${kid})` : ""} from ${p.iss ?? "unknown issuer"}`
        : `Invalid: ${reasons[0] ?? "signature not verified"}`,
      valid,
      signatureValid: v.signatureValid,
      alg,
      kid,
      keysInSet: kids,
      sources,
      claims: {
        iss: typeof p.iss === "string" ? p.iss : null,
        aud: aud.length ? aud.join(", ") : null,
        sub: typeof p.sub === "string" ? p.sub : null,
        exp:
          typeof p.exp === "number"
            ? `${new Date(p.exp * 1000).toISOString()} (${formatRelative(new Date(p.exp * 1000), ctx.now())})`
            : null,
      },
      reasons,
      warnings,
    };
  },
  examples: [
    {
      name: "RFC 7515 token with its key as a JWKS (expired)",
      input: { token: RS256.token, jwks: DEMO_JWKS, issuer: "joe" },
      expect: (o: unknown) => {
        const out = o as { valid: boolean; signatureValid: boolean; reasons: string[] };
        return out.signatureValid === true && out.valid === false && /expired/.test(out.reasons[0] ?? "");
      },
    },
    {
      name: "Wrong issuer",
      input: { token: RS256.token, jwks: DEMO_JWKS, issuer: "https://login.example.com/" },
      expect: (o: unknown) => (o as { reasons: string[] }).reasons[0]?.startsWith('iss is "joe"') === true,
    },
  ],
  related: ["jwt-decoder", "jwt-encoder", "keypair-generator", "x509-decoder"],
  references: [
    { label: "RFC 7517: JSON Web Key (JWK)", url: "https://www.rfc-editor.org/rfc/rfc7517" },
    { label: "OpenID Connect Discovery 1.0", url: "https://openid.net/specs/openid-connect-discovery-1_0.html" },
    { label: "RFC 8725: JWT Best Current Practices", url: "https://www.rfc-editor.org/rfc/rfc8725" },
  ],
  seo: {
    title: "Verify JWT with JWKS - URL, issuer or pasted keys",
    description:
      "Verify a JWT against a JWKS URL or an OIDC issuer (Auth0, Cognito, Google, Okta, Keycloak): finds the key by kid, checks the signature, iss, aud and expiry.",
    intro:
      "Paste a token and your identity provider's JWKS URL or issuer URL. The tool fetches the keys (following OpenID discovery), picks the one matching the token's kid, and checks signature and claims.",
    body: `## What this tool does

Identity providers sign access and ID tokens with private keys and publish the public keys as a **JWKS** (JSON Web Key Set). To check a token you need the right key from that set, selected by the \`kid\` in the token header, and then the usual claim checks. This tool does all of it:

1. **Find the keys.** Give it a JWKS URL (\`…/.well-known/jwks.json\`, \`…/certs\`), an issuer URL such as \`https://accounts.google.com\` or \`https://your-tenant.auth0.com\` (it reads \`/.well-known/openid-configuration\` and follows \`jwks_uri\`), or paste the JWKS JSON.
2. **Select the key** by \`kid\` and verify the signature (RS, PS, ES and EdDSA algorithms).
3. **Check the claims**: expected \`iss\` and \`aud\`, \`exp\` and \`nbf\` with a configurable clock skew.

## Security checks

- **HMAC tokens are rejected** when verified with a JWKS. Accepting \`HS256\` with a public key is the classic algorithm-confusion attack.
- **Missing audience check** is flagged: a token issued for another app in the same tenant would otherwise be accepted.
- **Unknown kid**: usually key rotation; the key the token was signed with is no longer published, or the token comes from a different tenant or environment.
- **Private keys in a JWKS** (a \`d\` member) are reported, since a published key set must never contain them.

## Network access

Only this tool's page may make requests, and only to the URL you enter. Browsers enforce CORS, and many providers don't allow cross-origin requests to their discovery document; if a fetch fails, paste the JWKS JSON, or use the CLI (\`toolshed jwks <token> --jwks https://…\`), which isn't subject to CORS. The MCP server only fetches when started with \`--allow-network\`; pasted JWKS works without it.

## Privacy

Tokens are verified in your browser and never sent anywhere; the only request is the GET for the public keys.`,
    faq: [
      {
        q: "Where do I find my provider's JWKS URL?",
        a: "Open <issuer>/.well-known/openid-configuration and look for jwks_uri. Auth0 uses https://TENANT.auth0.com/.well-known/jwks.json, Cognito https://cognito-idp.REGION.amazonaws.com/POOL_ID/.well-known/jwks.json, Google https://www.googleapis.com/oauth2/v3/certs.",
      },
      {
        q: "Why is no key found for my token's kid?",
        a: "The token was signed by a key that isn't in the set you fetched: a different environment or tenant, or a key that has been rotated out. Check the token's iss and that the JWKS comes from that issuer.",
      },
      {
        q: "Why does it reject my HS256 token?",
        a: "JWKS-published keys are public keys for asymmetric algorithms. An HS256 token can't be verified with them, and accepting one would let anyone forge tokens using the public key as an HMAC secret.",
      },
    ],
  },
  since: "2026-12-05",
});
