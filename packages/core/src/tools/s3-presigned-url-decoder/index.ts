import { z } from "zod";
import { defineTool } from "../../define";
import { ToolError } from "../../errors";
import { formatRelative } from "../../lib/time";

const MAX_SIGV4 = 7 * 24 * 3600;

function amzDate(s: string): Date | null {
  const m = /^(\d{4})(\d{2})(\d{2})T(\d{2})(\d{2})(\d{2})Z$/.exec(s);
  return m ? new Date(Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3]), Number(m[4]), Number(m[5]), Number(m[6]))) : null;
}

const dec = (s: string) => {
  try {
    return decodeURIComponent(s);
  } catch {
    return s;
  }
};

/** Work out provider, bucket and key from the host and path (virtual-hosted or path style). */
function locate(u: URL): { provider: string; bucket: string; key: string; region: string; style: string } {
  const host = u.hostname;
  const path = u.pathname.replace(/^\//, "");
  const [first = "", ...rest] = path.split("/");
  let m = /^(.+)\.s3[.-](?:dualstack\.)?([a-z0-9-]+)?\.?amazonaws\.com(\.cn)?$/.exec(host);
  if (m && m[1] !== "s3")
    return {
      provider: "Amazon S3",
      bucket: m[1] as string,
      key: dec(path),
      region: m[2] && m[2] !== "amazonaws" ? (m[2] as string) : "",
      style: "virtual-hosted",
    };
  m = /^(.+)\.s3\.amazonaws\.com$/.exec(host);
  if (m)
    return {
      provider: "Amazon S3",
      bucket: m[1] as string,
      key: dec(path),
      region: "us-east-1 (legacy global endpoint)",
      style: "virtual-hosted",
    };
  m = /^s3(?:[.-]([a-z0-9-]+))?(?:\.dualstack)?\.amazonaws\.com(\.cn)?$/.exec(host);
  if (m) return { provider: "Amazon S3", bucket: dec(first), key: dec(rest.join("/")), region: m[1] ?? "", style: "path" };
  if (/\.r2\.cloudflarestorage\.com$/.test(host)) {
    const sub = host.replace(/\.r2\.cloudflarestorage\.com$/, "");
    const parts = sub.split(".");
    return parts.length > 1
      ? { provider: "Cloudflare R2", bucket: parts[0] as string, key: dec(path), region: "auto", style: "virtual-hosted" }
      : { provider: "Cloudflare R2", bucket: dec(first), key: dec(rest.join("/")), region: "auto", style: "path" };
  }
  if (host === "storage.googleapis.com")
    return { provider: "Google Cloud Storage", bucket: dec(first), key: dec(rest.join("/")), region: "", style: "path" };
  if (/\.storage\.googleapis\.com$/.test(host))
    return {
      provider: "Google Cloud Storage",
      bucket: host.replace(/\.storage\.googleapis\.com$/, ""),
      key: dec(path),
      region: "",
      style: "virtual-hosted",
    };
  if (/digitaloceanspaces\.com$/.test(host)) {
    const [bucket = "", region = ""] = host.split(".");
    return { provider: "DigitalOcean Spaces", bucket, key: dec(path), region, style: "virtual-hosted" };
  }
  return { provider: "S3-compatible", bucket: dec(first), key: dec(rest.join("/")), region: "", style: "path (assumed)" };
}

export default defineTool({
  id: "s3-presigned-url-decoder",
  name: "S3 Presigned URL Decoder",
  short: "Decode an S3, R2 or GCS presigned URL: bucket, key, signer, expiry and if it has expired.",
  category: "backend",
  keywords: [
    "s3 presigned url",
    "presigned url decoder",
    "x-amz-expires",
    "sigv4",
    "signed url expired",
    "r2 presigned url",
    "gcs signed url",
    "x-amz-credential",
  ],
  aliases: ["presign", "s3-url"],
  runtime: "pure",
  sensitive: true,
  input: z.object({
    url: z.string().describe("Presigned or signed URL").meta({
      widget: "textarea",
      secret: true,
      placeholder: "https://bucket.s3.ap-south-1.amazonaws.com/key?X-Amz-Algorithm=…",
    }),
  }),
  output: z.object({
    summary: z.string(),
    provider: z.string(),
    bucket: z.string(),
    key: z.string(),
    region: z.string(),
    style: z.string().describe("Virtual-hosted or path-style addressing"),
    signatureVersion: z.string(),
    accessKeyId: z.string(),
    credentialType: z.string(),
    service: z.string(),
    signedAt: z.string(),
    expiresAt: z.string(),
    expiresIn: z.string().describe("Relative to now"),
    expired: z.boolean(),
    validitySeconds: z.number().int(),
    operation: z.string(),
    signedHeaders: z.array(z.string()),
    overrides: z
      .array(z.object({ parameter: z.string(), value: z.string() }))
      .describe("response-* parameters that override response headers"),
    warnings: z.array(z.string()),
  }),
  primary: "url",
  run({ url }, ctx) {
    const raw = url.trim();
    if (!raw)
      throw new ToolError("empty_input", "Input is empty.", {
        hint: "Paste a presigned URL, such as one from getSignedUrl or aws s3 presign.",
      });
    let u: URL;
    try {
      u = new URL(raw);
    } catch {
      throw new ToolError("bad_url", "That isn't a valid URL.", {
        hint: "Copy the whole URL, including https:// and every query parameter.",
      });
    }
    const q = new Map<string, string>();
    for (const [k, v] of u.searchParams) q.set(k.toLowerCase(), v);
    const now = ctx.now();
    const warnings: string[] = [];
    const loc = locate(u);
    let signatureVersion: string;
    let accessKeyId = "";
    let region = loc.region;
    let service = "";
    let signedAt: Date | null = null;
    let expiresAt: Date | null = null;
    let validity = 0;
    let signedHeaders: string[] = [];
    if (q.has("x-amz-signature") || q.has("x-amz-credential")) {
      signatureVersion = q.get("x-amz-algorithm") ?? "AWS4-HMAC-SHA256";
      const cred = (q.get("x-amz-credential") ?? "").split("/");
      accessKeyId = cred[0] ?? "";
      if (cred[2]) region = cred[2];
      service = cred[3] ?? "";
      signedAt = amzDate(q.get("x-amz-date") ?? "");
      validity = Number(q.get("x-amz-expires") ?? 0);
      if (signedAt) expiresAt = new Date(signedAt.getTime() + validity * 1000);
      signedHeaders = (q.get("x-amz-signedheaders") ?? "").split(";").filter(Boolean);
      if (validity > MAX_SIGV4)
        warnings.push(
          `X-Amz-Expires is ${validity} seconds; SigV4 presigned URLs are limited to 604800 (7 days), so S3 rejects this URL.`,
        );
      if (!signedAt) warnings.push("X-Amz-Date is missing or malformed (expected 20261210T093000Z).");
      if (!q.has("x-amz-signature")) warnings.push("X-Amz-Signature is missing; the URL is incomplete.");
    } else if (q.has("x-goog-signature") || q.has("x-goog-credential")) {
      signatureVersion = q.get("x-goog-algorithm") ?? "GOOG4-RSA-SHA256";
      const cred = (q.get("x-goog-credential") ?? "").split("/");
      accessKeyId = dec(cred[0] ?? "");
      region = cred[2] ?? region;
      service = cred[3] ?? "";
      signedAt = amzDate(q.get("x-goog-date") ?? "");
      validity = Number(q.get("x-goog-expires") ?? 0);
      if (signedAt) expiresAt = new Date(signedAt.getTime() + validity * 1000);
      signedHeaders = (q.get("x-goog-signedheaders") ?? "").split(";").filter(Boolean);
      if (validity > MAX_SIGV4) warnings.push("Google Cloud Storage V4 signed URLs are limited to 7 days (604800 seconds).");
    } else if (q.has("awsaccesskeyid") && q.has("signature")) {
      signatureVersion = "AWS Signature Version 2 (legacy)";
      accessKeyId = q.get("awsaccesskeyid") ?? "";
      const exp = Number(q.get("expires"));
      expiresAt = Number.isFinite(exp) && exp > 0 ? new Date(exp * 1000) : null;
      warnings.push(
        "Signature Version 2 is deprecated; S3 buckets created after June 2020 and newer regions don't accept it. Re-sign with SigV4.",
      );
    } else if (q.has("googleaccessid") && q.has("signature")) {
      signatureVersion = "Google V2 (legacy)";
      accessKeyId = q.get("googleaccessid") ?? "";
      const exp = Number(q.get("expires"));
      expiresAt = Number.isFinite(exp) && exp > 0 ? new Date(exp * 1000) : null;
    } else {
      throw new ToolError("not_presigned", "No signature parameters found; this isn't a presigned URL.", {
        hint: "Presigned URLs carry X-Amz-Signature (AWS, R2), X-Goog-Signature (GCS) or Signature with AWSAccessKeyId.",
      });
    }
    const credentialType = /^ASIA/.test(accessKeyId)
      ? "Temporary (STS session)"
      : /^AKIA/.test(accessKeyId)
        ? "Long-term IAM user key"
        : accessKeyId.includes("@") && accessKeyId.includes("gserviceaccount")
          ? "Google service account"
          : accessKeyId
            ? "Access key"
            : "";
    if (q.has("x-amz-security-token") && /^ASIA/.test(accessKeyId))
      warnings.push(
        "Signed with temporary credentials: the URL stops working when that session expires, even if X-Amz-Expires is later.",
      );
    if (/^AKIA/.test(accessKeyId) && validity > 3600)
      warnings.push(
        "A long-lived IAM user key signed a URL valid for over an hour. Prefer short expiries for anything sensitive.",
      );
    if (u.protocol === "http:")
      warnings.push("The URL uses http:, so the signed request (and any downloaded data) travels unencrypted.");
    const expired = expiresAt ? expiresAt.getTime() <= now.getTime() : false;
    const overrides = [...u.searchParams]
      .filter(([k]) => /^response-/i.test(k))
      .map(([parameter, value]) => ({ parameter, value }));
    const op = q.get("x-id") ?? "";
    warnings.push(
      "Anyone with this URL can use it until it expires. Treat it like a password and don't paste it into tickets or chats.",
    );
    const expiresIn = expiresAt ? formatRelative(expiresAt, now) : "unknown";
    return {
      summary: `${loc.provider} · ${loc.bucket}/${loc.key || "(bucket)"} · ${expiresAt ? (expired ? `expired ${expiresIn}` : `expires ${expiresIn}`) : "no expiry found"}`,
      provider: loc.provider,
      bucket: loc.bucket,
      key: loc.key,
      region,
      style: loc.style,
      signatureVersion,
      accessKeyId,
      credentialType,
      service,
      signedAt: signedAt ? signedAt.toISOString() : "",
      expiresAt: expiresAt ? expiresAt.toISOString() : "",
      expiresIn,
      expired,
      validitySeconds: validity,
      operation: op,
      signedHeaders,
      overrides,
      warnings,
    };
  },
  examples: [
    {
      name: "S3 GetObject URL from the AWS SDK",
      input: {
        url: "https://invoices-prod.s3.ap-south-1.amazonaws.com/2026/12/INV-1042.pdf?X-Amz-Algorithm=AWS4-HMAC-SHA256&X-Amz-Content-Sha256=UNSIGNED-PAYLOAD&X-Amz-Credential=AKIAIOSFODNN7EXAMPLE%2F20261209%2Fap-south-1%2Fs3%2Faws4_request&X-Amz-Date=20261209T230000Z&X-Amz-Expires=3600&X-Amz-Signature=5d672d79c15b13162d9279b0855cfba6789a8edb4c82c400e06b5924a6f2b5d7&X-Amz-SignedHeaders=host&x-id=GetObject&response-content-disposition=attachment%3B%20filename%3D%22INV-1042.pdf%22",
      },
      expect: (o: unknown) => {
        const out = o as {
          bucket: string;
          key: string;
          region: string;
          expiresAt: string;
          expired: boolean;
          operation: string;
          credentialType: string;
        };
        return (
          out.bucket === "invoices-prod" &&
          out.key === "2026/12/INV-1042.pdf" &&
          out.region === "ap-south-1" &&
          out.expiresAt === "2026-12-10T00:00:00.000Z" &&
          out.expired &&
          out.operation === "GetObject" &&
          out.credentialType === "Long-term IAM user key"
        );
      },
    },
    {
      name: "Cloudflare R2 upload URL, still valid",
      input: {
        url: "https://4f2b1c.r2.cloudflarestorage.com/uploads/avatars/u_81.png?X-Amz-Algorithm=AWS4-HMAC-SHA256&X-Amz-Credential=3c1d9e%2F20261209T120000Z%2Fauto%2Fs3%2Faws4_request&X-Amz-Date=20261209T120000Z&X-Amz-Expires=604800&X-Amz-Signature=abc123&X-Amz-SignedHeaders=host&x-id=PutObject",
      },
      expect: (o: unknown) =>
        (o as { provider: string; expired: boolean; bucket: string }).provider === "Cloudflare R2" &&
        !(o as { expired: boolean }).expired,
    },
  ],
  related: ["url-parser", "aws-arn-parser", "iam-policy-explainer", "timestamp-converter"],
  seo: {
    title: "S3 Presigned URL Decoder - expiry, bucket, key",
    description:
      "Decode an S3, Cloudflare R2 or Google Cloud Storage presigned URL: bucket, key, region, access key, signing time, expiry and whether it has expired.",
    intro:
      "Paste a presigned URL to see which bucket and object it grants access to, who signed it, when it was signed and when it expires. Useful when a link suddenly returns 403.",
    body: `## Anatomy of a SigV4 presigned URL

A presigned URL is an ordinary request URL with the AWS Signature Version 4 authentication moved into the query string:

| Parameter | Meaning |
| --- | --- |
| \`X-Amz-Algorithm\` | \`AWS4-HMAC-SHA256\` |
| \`X-Amz-Credential\` | \`access-key-id/date/region/service/aws4_request\` |
| \`X-Amz-Date\` | When it was signed, \`20261209T230000Z\` in UTC |
| \`X-Amz-Expires\` | Seconds of validity after \`X-Amz-Date\`, at most 604800 (7 days) |
| \`X-Amz-SignedHeaders\` | Headers the request must send unchanged, usually just \`host\` |
| \`X-Amz-Security-Token\` | Present when signed with temporary STS credentials |
| \`X-Amz-Signature\` | The HMAC signature |

The AWS SDK v3 also adds \`x-id\` with the operation, such as \`GetObject\` or \`PutObject\`, and \`response-content-disposition\` or \`response-content-type\` parameters override the headers S3 sends back, for example to force a download with a file name.

## Why a presigned URL returns 403

- **It expired**: \`X-Amz-Date\` plus \`X-Amz-Expires\` is in the past. The tool compares it with your clock.
- **The signing credentials expired first.** URLs signed by a Lambda function, ECS task or SSO session use temporary credentials (access keys starting with \`ASIA\`); the URL dies when that session does, often after 1 to 12 hours, whatever \`X-Amz-Expires\` says.
- **Expiry over 7 days** is rejected outright.
- **The request doesn't match**: a different HTTP method than the one signed (a GET URL can't PUT), changed signed headers, or a URL that was re-encoded by a chat app.
- **Clock skew** on the machine that signed it.
- **The key's permissions changed**, or the key was deleted.

## Providers

Bucket and key are read from virtual-hosted URLs (\`bucket.s3.region.amazonaws.com/key\`) and path-style URLs (\`s3.region.amazonaws.com/bucket/key\`). Cloudflare R2 and DigitalOcean Spaces, which use SigV4, and Google Cloud Storage V4 signed URLs (\`X-Goog-*\`) are recognised too. Legacy SigV2 URLs (\`AWSAccessKeyId\`, \`Expires\`, \`Signature\`) are decoded with a warning, because S3 is phasing them out.

The tool doesn't check the signature itself, which needs the secret key. A presigned URL works for anyone who has it, so the tool is marked sensitive and the URL isn't saved or shared.`,
    faq: [
      {
        q: "What's the maximum expiry for an S3 presigned URL?",
        a: "7 days (604800 seconds) with Signature Version 4. URLs signed with temporary credentials stop working earlier, when the session behind them expires.",
      },
      {
        q: "Why does my presigned URL expire before X-Amz-Expires?",
        a: "It was probably signed with temporary credentials from STS, an IAM role, Lambda or SSO (access key IDs starting with ASIA). The URL is only valid while those credentials are.",
      },
      {
        q: "Can I tell if a presigned URL is for upload or download?",
        a: "URLs from the AWS SDK v3 include x-id=GetObject or x-id=PutObject. Otherwise the URL itself doesn't say: the HTTP method is part of the signature, so a GET URL fails with 403 if used for PUT.",
      },
    ],
  },
  since: "2026-12-10",
});
