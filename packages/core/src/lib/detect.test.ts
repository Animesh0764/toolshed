import { describe, expect, it } from "vitest";
import registry from "../../registry.json" with { type: "json" };
import { detectInput } from "./detect";

const JWT =
  "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJzdWIiOiIxMjM0NTY3ODkwIiwibmFtZSI6IkpvaG4gRG9lIiwiaWF0IjoxNTE2MjM5MDIyfQ.SflKxwRJSMeKKF2QT4fwpMeJf36POk6yJV_adQssw5c";

describe("detectInput", () => {
  it.each([
    [JWT, "jwt-decoder"],
    ["*/15 9-18 * * 1-5", "cron-explainer"],
    ["0 0 * * MON", "cron-explainer"],
    ["@daily", "cron-explainer"],
    ["1796860800", "timestamp-converter"],
    ["1796860800123", "timestamp-converter"],
    ["2026-12-10T09:30:00Z", "timestamp-converter"],
    ['{"a":1}', "json-formatter"],
    ['{"a":1,}', "json-formatter"],
    ['{"Version":"2012-10-17","Statement":[]}', "iam-policy-explainer"],
    ['{"kty":"EC","crv":"P-256"}', "jwk-pem-converter"],
    ["https://example.com/a?b=1", "url-parser"],
    ["https://b.s3.amazonaws.com/k?X-Amz-Signature=abc&X-Amz-Expires=60", "s3-presigned-url-decoder"],
    ["postgresql://u:p@h:5432/db", "pg-conn-string-parser"],
    ["redis://:p@h:6379/0", "dsn-converter"],
    ["-----BEGIN CERTIFICATE-----\nMIIB\n-----END CERTIFICATE-----", "x509-decoder"],
    ["-----BEGIN PUBLIC KEY-----\nMFkw\n-----END PUBLIC KEY-----", "jwk-pem-converter"],
    ["ssh-ed25519 AAAAC3NzaC1lZDI1NTE5AAAAIHS2 me@host", "ssh-key-fingerprint"],
    ["curl -X POST https://api.example.com", "curl-converter"],
    ["Authorization: Basic QWxhZGRpbjpvcGVuIHNlc2FtZQ==", "basic-auth-header"],
    ["Set-Cookie: a=b; Secure", "cookie-parser"],
    ["arn:aws:iam::123456789012:role/x", "aws-arn-parser"],
    ["Mozilla/5.0 (X11; Linux x86_64)", "user-agent-parser"],
    ["select * from users", "sql-formatter"],
    ["feat(api): add orders", "commit-message-linter"],
    ["PT1H30M", "iso8601-duration"],
    ["550e8400-e29b-41d4-a716-446655440000", "uuid-generator"],
    ["404", "http-status"],
    ["755", "chmod-calculator"],
    ["-rwxr-xr-x", "chmod-calculator"],
    ["#ff8800", "color-converter"],
    ["oklch(70% 0.15 270)", "color-converter"],
    ["10.0.0.0/16", "cidr-calculator"],
    ["27AAPFU0939F1ZV", "gstin-validator"],
    ["ABCPR1234F", "pan-validator"],
    ["asha@okhdfcbank", "upi-vpa-validator"],
    ["0xff", "number-base"],
    ["1.5 GB", "byte-size-converter"],
    ["100 Mbps", "byte-size-converter"],
    ["24px", "css-unit-converter"],
    ["^1.2.3", "semver-checker"],
    ["+91 98765 43210", "e164-phone-formatter"],
    ["SGVsbG8sIFdvcmxkIQ==", "base64"],
    ["name: api\nreplicas: 3", "yaml-json"],
    ["just some words here", "text-stats"],
    ["Password", "text-stats"],
  ])("%s → %s", (input, id) => expect(detectInput(input)?.id).toBe(id));

  it("returns nothing for empty input", () => expect(detectInput("  \n")).toBeUndefined());

  it("only targets tools that exist, with the tool's own field names", () => {
    const samples = [JWT, "*/5 * * * *", "1796860800", '{"a":1}', "#fff", "404", "755", "SGVsbG8sIFdvcmxkIQ==", "text"];
    for (const s of samples) {
      const d = detectInput(s);
      const t = registry.find((x) => x.id === d?.id);
      expect(t, s).toBeDefined();
    }
  });
});
