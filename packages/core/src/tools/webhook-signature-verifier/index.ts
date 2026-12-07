import { z } from "zod";
import { defineTool } from "../../define";
import { PROVIDERS, verify } from "./logic";
import { SLACK_DOCS_BODY } from "./vectors";

const generic = { showWhen: { provider: ["generic"] } };

const STRIPE_BODY =
  '{"id":"evt_1QxDemo","object":"event","type":"payment_intent.succeeded","data":{"object":{"id":"pi_3QxDemo","amount":49900,"currency":"inr"}}}';

export default defineTool({
  id: "webhook-signature-verifier",
  name: "Webhook Signature Verifier",
  short: "Verify Stripe, GitHub, Slack, Shopify and Svix webhook signatures, and see why one fails.",
  category: "security",
  keywords: [
    "webhook signature verification",
    "stripe signature verification failed",
    "verify github webhook signature",
    "slack signing secret",
    "shopify hmac verify",
    "razorpay webhook signature",
    "svix webhook verify",
    "hmac sha256 webhook",
    "No signatures found matching the expected signature for payload",
  ],
  aliases: ["webhook", "webhook-verify", "stripe-signature"],
  runtime: "pure",
  sensitive: true,
  input: z.object({
    body: z
      .string()
      .describe("Raw request body, exactly as received")
      .meta({ widget: "code", lang: "json", exact: true, placeholder: '{"id":"evt_…","type":"payment_intent.succeeded",…}' }),
    headers: z
      .string()
      .describe("Request headers (Name: value lines, JSON, or curl -H)")
      .meta({ widget: "textarea", placeholder: "Stripe-Signature: t=1733990000,v1=5257a869…" }),
    secret: z
      .string()
      .default("")
      .describe("Signing secret")
      .meta({ widget: "text", secret: true, placeholder: "whsec_… / your webhook secret" }),
    provider: z
      .enum(["auto", ...PROVIDERS])
      .default("auto")
      .describe("Provider (auto-detected from headers)"),
    toleranceSec: z
      .number()
      .int()
      .min(0)
      .max(31_536_000)
      .default(300)
      .describe("Timestamp tolerance in seconds (0 = don't check)"),
    genericHeader: z.string().default("X-Signature").describe("Signature header name").meta(generic),
    genericTimestampHeader: z.string().default("").describe("Timestamp header name (optional)").meta(generic),
    genericAlgo: z.enum(["sha256", "sha1", "sha512"]).default("sha256").describe("HMAC hash").meta(generic),
    genericEncoding: z.enum(["hex", "base64"]).default("hex").describe("Signature encoding").meta(generic),
    genericTemplate: z.string().default("{body}").describe("Signed content template ({body}, {timestamp})").meta(generic),
  }),
  output: z.object({
    summary: z.string(),
    valid: z.boolean().nullable().describe("true = signature matches and timestamp is fresh; null = no secret given"),
    provider: z.enum(PROVIDERS),
    detectedBy: z.string(),
    algorithm: z.string(),
    signedPayload: z.string().describe("What was signed, with the body elided"),
    signatureValid: z.boolean().nullable(),
    timestamp: z
      .object({ unix: z.number(), iso: z.string(), age: z.string(), withinTolerance: z.boolean().nullable() })
      .nullable(),
    expected: z.string().nullable().describe("Signature computed from the body and secret, in the header's format"),
    received: z.array(z.string()),
    reasons: z.array(z.string()),
    diagnostics: z.array(z.string()).describe("Likely causes when verification fails"),
  }),
  primary: "body",
  async run(i, ctx) {
    return verify(
      {
        provider: i.provider,
        body: i.body,
        headers: i.headers,
        secret: i.secret,
        toleranceSec: i.toleranceSec,
        generic: {
          header: i.genericHeader,
          timestampHeader: i.genericTimestampHeader,
          algo: i.genericAlgo,
          encoding: i.genericEncoding,
          template: i.genericTemplate,
        },
      },
      ctx.now(),
    );
  },
  examples: [
    {
      name: "GitHub (docs test vector)",
      input: {
        body: "Hello, World!",
        headers: "X-Hub-Signature-256: sha256=757107ea0eb2509fc211221cce984b8a37570b6d7586c22c46f4379c8b043e17",
        secret: "It's a Secret to Everybody",
      },
      expect: {
        summary: "GitHub · signature valid",
        valid: true,
        provider: "github",
        detectedBy: "X-Hub-Signature-256 header",
        algorithm: "HMAC-SHA-256 (hex)",
        signedPayload: "{body}",
        signatureValid: true,
        timestamp: null,
        expected: "sha256=757107ea0eb2509fc211221cce984b8a37570b6d7586c22c46f4379c8b043e17",
        received: ["sha256=757107ea0eb2509fc211221cce984b8a37570b6d7586c22c46f4379c8b043e17"],
        reasons: [],
        diagnostics: [],
      },
    },
    {
      name: "Stripe: body was pretty-printed (diagnosed)",
      input: {
        body: JSON.stringify(JSON.parse(STRIPE_BODY), null, 2),
        headers: "Stripe-Signature: t=1764547200,v1=df34d63f7d86b8e3acd856753c0b95872be9c08b1707607617685bb3a06e1953",
        secret: "whsec_toolshed_demo_0123456789abcdef",
        toleranceSec: 0,
      },
      expect: (out: unknown) => {
        const o = out as { valid: boolean; provider: string; diagnostics: string[]; timestamp: { withinTolerance: null } };
        return (
          o.valid === false &&
          o.provider === "stripe" &&
          o.timestamp.withinTolerance === null &&
          o.diagnostics.some((d) => d.startsWith("The signature matches the body when minified (JSON.stringify)."))
        );
      },
    },
    {
      name: "Slack (docs example, old timestamp)",
      input: {
        body: SLACK_DOCS_BODY,
        headers:
          "X-Slack-Request-Timestamp: 1531420618\nX-Slack-Signature: v0=a2114d57b48eac39b9ad189dd8316235a7b4a8d21a10bd27519666489c69b503",
        secret: "8f742231b10e8888abcd99yyyzzz85a5",
      },
      expect: (out: unknown) => {
        const o = out as { valid: boolean; signatureValid: boolean; reasons: string[] };
        return (
          o.valid === false &&
          o.signatureValid === true &&
          o.reasons.length === 1 &&
          /outside the 300 s tolerance/.test(o.reasons[0] ?? "")
        );
      },
    },
    {
      name: "Shopify (base64)",
      input: {
        body: '{"id":450789469,"email":"jon@example.com","total_price":"499.00"}',
        headers: '{"X-Shopify-Hmac-Sha256": "6Ffu6KXxdaRnz6C7hjDdql85vi5WyJyvcXbqm4HHB0Y=", "X-Shopify-Topic": "orders/create"}',
        secret: "toolshed-demo-shopify-secret",
      },
      expect: (out: unknown) =>
        (out as { valid: boolean; provider: string }).valid === true && (out as { provider: string }).provider === "shopify",
    },
    {
      name: "Svix / Standard Webhooks",
      input: {
        body: '{"test": 2432232314}',
        headers:
          "webhook-id: msg_p5jXN8AQM9LWM0D4loKWxJek\nwebhook-timestamp: 1614265330\nwebhook-signature: v1,g0hM9SsE+OTPJTGt/tmIKtSyZlE3uFJELVlNIOLJ1OE=",
        secret: "whsec_MfKQ9r8GKYqrTwjUPD8ILPZIo2LaLaSw",
        toleranceSec: 0,
      },
      expect: (out: unknown) => (out as { valid: boolean }).valid === true,
    },
  ],
  related: ["jwt-decoder", "hmac-generator", "hash-generator", "base64", "timestamp-converter"],
  references: [
    { label: "Stripe: Verify webhook signatures manually", url: "https://docs.stripe.com/webhooks#verify-manually" },
    {
      label: "GitHub: Validating webhook deliveries",
      url: "https://docs.github.com/en/webhooks/using-webhooks/validating-webhook-deliveries",
    },
    { label: "Slack: Verifying requests from Slack", url: "https://docs.slack.dev/authentication/verifying-requests-from-slack" },
    { label: "Shopify: Verify webhook deliveries", url: "https://shopify.dev/docs/apps/build/webhooks/verify-deliveries" },
    { label: "Razorpay: Validate and test webhooks", url: "https://razorpay.com/docs/webhooks/validate-test/" },
    { label: "Standard Webhooks specification", url: "https://www.standardwebhooks.com/" },
    { label: "RFC 2104: HMAC", url: "https://www.rfc-editor.org/rfc/rfc2104" },
  ],
  seo: {
    title: "Webhook Signature Verifier — Stripe, GitHub, Slack",
    description:
      "Verify Stripe, GitHub, Slack, Shopify, Razorpay and Svix webhook signatures in your browser, and see why one fails: re-serialized body, newline, wrong secret.",
    intro:
      "Paste the raw body, the request headers and your signing secret. You get a yes or no, the signature that was expected, and the most likely reason when they don't match. Nothing leaves your browser.",
    body: `## What this tool does

Webhook providers sign each delivery with an HMAC of the request body (and usually a timestamp) using a secret only you and the provider know. Your endpoint recomputes that HMAC and compares it. This tool does the same computation for **Stripe**, **GitHub**, **Slack**, **Shopify**, **Razorpay** and **Standard Webhooks** (the scheme used by Svix and the services built on it), plus a **generic HMAC** mode where you choose the header, hash, encoding and signed-content template. The provider is detected from the header names you paste.

| Provider | Header | Signed content | Encoding |
| --- | --- | --- | --- |
| Stripe | \`Stripe-Signature: t=…,v1=…\` | \`{t}.{body}\` | hex |
| GitHub | \`X-Hub-Signature-256: sha256=…\` | \`{body}\` | hex |
| Slack | \`X-Slack-Signature: v0=…\` + \`X-Slack-Request-Timestamp\` | \`v0:{ts}:{body}\` | hex |
| Shopify | \`X-Shopify-Hmac-Sha256\` | \`{body}\` | base64 |
| Razorpay | \`X-Razorpay-Signature\` | \`{body}\` | hex |
| Standard Webhooks | \`webhook-id\`, \`webhook-timestamp\`, \`webhook-signature: v1,…\` | \`{id}.{ts}.{body}\` | base64, key is base64 after \`whsec_\` |

All use HMAC-SHA256, except GitHub's legacy \`X-Hub-Signature\` header, which uses SHA-1.

## Why verification fails

When the signature doesn't match, the tool re-runs the check against the usual ways a body gets changed on its way to your code, and tells you which one matches:

- **The body was parsed and re-serialized.** This is the most common cause of Stripe's "No signatures found matching the expected signature for payload". Frameworks such as Express with \`express.json()\`, or code that calls \`JSON.stringify(req.body)\`, produce different bytes from the ones Stripe signed. The tool tries minified, 2- and 4-space pretty-printed and Python \`json.dumps\` forms.
- **A trailing newline was added or removed**, or **line endings changed** between CRLF and LF.
- **The secret is wrong in a recognizable way:** a Stripe API key (\`sk_live_…\`) instead of the endpoint secret, a Slack OAuth token instead of the signing secret, a \`whsec_\` prefix that was stripped or added, surrounding whitespace, or a Standard Webhooks secret used as a string instead of being base64-decoded.
- **The timestamp is outside the tolerance window.** Stripe and Slack both recommend five minutes, and that is the default here. Set the tolerance to 0 to check only the signature of a saved payload.
- **Header problems:** the signature header appearing twice with different values, a hex signature where base64 is expected, or a truncated value.

If none of these explains the mismatch, the secret is most likely from a different endpoint or mode (test and live mode secrets differ), or the body isn't the exact bytes that were sent.

## Correctness

Signatures are compared in constant time. The test suite includes the published examples from the GitHub and Slack documentation and a Standard Webhooks library vector, and every scheme is cross-checked against Node's \`crypto\` module.

## From the terminal or an agent

\`toolshed webhook body.json --headers "$(cat headers.txt)" --secret "$WHSEC"\` exits with code 0 for a valid signature and 1 for an invalid one, so it fits in a debugging script. Through MCP, an agent can check a captured delivery instead of guessing why your handler rejects it.

## Privacy

Secrets and payloads stay in your browser. The input isn't saved and the share link is disabled by default, because a signing secret lets anyone forge deliveries to your endpoint.`,
    faq: [
      {
        q: 'Why does Stripe say "No signatures found matching the expected signature for payload"?',
        a: "Usually the body your code verifies isn't the raw body Stripe sent, because a JSON body parser ran first. Use express.raw({ type: 'application/json' }) on the webhook route, or the raw request bytes in your framework. A wrong secret (test vs live, or another endpoint's secret) is the next most common cause.",
      },
      {
        q: "Is the whsec_ prefix part of the Stripe secret?",
        a: "Yes. Stripe's libraries use the whole string, including whsec_, as the HMAC key. Standard Webhooks (Svix) is different: the part after whsec_ is base64-decoded and the decoded bytes are the key. The tool tries the other interpretation when a signature fails and tells you if it matches.",
      },
      {
        q: "Can I verify an old webhook I saved from logs?",
        a: "Yes. Set the timestamp tolerance to 0 to skip the freshness check. The signature itself never expires; the tolerance only protects your endpoint against replayed deliveries.",
      },
      {
        q: "Which secret does Shopify use?",
        a: "Your app's client secret (the API secret key), and the signature is base64-encoded, not hex. Shopify notes it can take up to an hour after rotating the secret before deliveries are signed with the new one.",
      },
      {
        q: "Does GitHub still send the SHA-1 header?",
        a: "GitHub sends X-Hub-Signature (HMAC-SHA1) only for legacy purposes alongside X-Hub-Signature-256. Verify the SHA-256 header. If you paste only the SHA-1 header, the tool verifies it and notes that it's the legacy one.",
      },
    ],
  },
  since: "2026-12-05",
});
