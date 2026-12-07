import { createHmac } from "node:crypto";
import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { createFixedContext, FIXED_NOW } from "../../context";
import { runTool } from "../../run";
import tool from "./index";
import { parseHeaders } from "./logic";
import { VECTORS } from "./vectors";

type Out = {
  summary: string;
  valid: boolean | null;
  provider: string;
  signatureValid: boolean | null;
  expected: string | null;
  received: string[];
  reasons: string[];
  diagnostics: string[];
  timestamp: { unix: number; withinTolerance: boolean | null } | null;
};

async function run(input: Record<string, unknown>): Promise<Out> {
  const r = await runTool(tool, input, createFixedContext());
  if (!r.ok) throw new Error(`${r.error.code}: ${r.error.message}`);
  return r.output as Out;
}
async function runErr(input: Record<string, unknown>) {
  const r = await runTool(tool, input, createFixedContext());
  if (r.ok) throw new Error("expected an error");
  return r.error;
}

const NOW = Math.floor(FIXED_NOW.getTime() / 1000);
const hex = (k: string | Buffer, m: string, algo = "sha256") => createHmac(algo, k).update(m).digest("hex");
const b64 = (k: string | Buffer, m: string) => createHmac("sha256", k).update(m).digest("base64");

describe("webhook-signature-verifier: published vectors", () => {
  for (const v of VECTORS) {
    it(v.name, async () => {
      const o = await run({ body: v.body, headers: v.headers, secret: v.secret, toleranceSec: 0 });
      expect(o.provider).toBe(v.provider);
      expect(o.signatureValid).toBe(true);
      expect(o.valid).toBe(true);
    });
    it(`${v.name}: one changed byte fails`, async () => {
      const o = await run({ body: `${`${v.body} `.slice(0, -2)}X`, headers: v.headers, secret: v.secret, toleranceSec: 0 });
      expect(o.signatureValid).toBe(false);
    });
  }
});

describe("webhook-signature-verifier: cross-check with node:crypto", () => {
  const secret = "whsec_cross_check_secret";
  it("Stripe, any of several v1 values, fresh timestamp", async () => {
    const body = '{"id":"evt_x","type":"charge.succeeded"}';
    const t = NOW - 30;
    const sig = hex(secret, `${t}.${body}`);
    const o = await run({ body, headers: `Stripe-Signature: t=${t},v1=${"0".repeat(64)},v1=${sig},v0=abc`, secret });
    expect(o.valid).toBe(true);
    expect(o.timestamp?.withinTolerance).toBe(true);
    expect(o.diagnostics.some((d) => d.includes("2 v1 signatures"))).toBe(true);
    expect(o.expected).toBe(`v1=${sig}`);
  });
  it("Razorpay hex", async () => {
    const body = '{"event":"payment.captured"}';
    const o = await run({ body, headers: `X-Razorpay-Signature: ${hex("rzp-secret", body)}`, secret: "rzp-secret" });
    expect([o.provider, o.valid]).toEqual(["razorpay", true]);
  });
  it("Shopify base64, header name in any case", async () => {
    const body = '{"id":1}';
    const o = await run({ body, headers: `x-shopify-hmac-sha256: ${b64("shp", body)}`, secret: "shp" });
    expect([o.provider, o.valid]).toEqual(["shopify", true]);
  });
  it("GitHub legacy SHA-1 header", async () => {
    const body = "payload";
    const o = await run({ body, headers: `X-Hub-Signature: sha1=${hex("gh", body, "sha1")}`, secret: "gh" });
    expect(o.valid).toBe(true);
    expect(o.diagnostics.join(" ")).toMatch(/legacy SHA-1/);
  });
  it("generic: header, timestamp template, sha512 base64, prefix stripped", async () => {
    const body = "hello";
    const sig = createHmac("sha512", "k").update(`1700000000:${body}`).digest("base64");
    const o = await run({
      provider: "generic",
      body,
      headers: `X-Sig: v1=${sig}\nX-Ts: 1700000000`,
      secret: "k",
      genericHeader: "x-sig",
      genericTimestampHeader: "X-Ts",
      genericAlgo: "sha512",
      genericEncoding: "base64",
      genericTemplate: "{timestamp}:{body}",
      toleranceSec: 0,
    });
    expect(o.valid).toBe(true);
  });
  it("property: any body and secret verify, and any other body fails", async () => {
    await fc.assert(
      fc.asyncProperty(fc.string(), fc.string({ minLength: 1 }), fc.string({ minLength: 1 }), async (body, secret, extra) => {
        const headers = `X-Hub-Signature-256: sha256=${hex(secret, body)}`;
        const ok = await run({ body, headers, secret });
        const bad = await run({ body: body + extra, headers, secret });
        return ok.valid === true && bad.signatureValid === false;
      }),
      { numRuns: 60 },
    );
  });
});

describe("webhook-signature-verifier: diagnostics", () => {
  const secret = "whsec_diag";
  const raw = '{"id":"evt_1","n":[1,2],"s":"é"}';
  const t = NOW - 10;
  const headers = `Stripe-Signature: t=${t},v1=${hex(secret, `${t}.${raw}`)}`;
  const diag = async (input: Record<string, unknown>) => (await run({ headers, secret, ...input })).diagnostics.join("\n");

  it("pretty-printed body", async () => {
    expect(await diag({ body: JSON.stringify(JSON.parse(raw), null, 2) })).toMatch(/matches the body when minified/);
  });
  it("Python json.dumps body", async () => {
    const githubBody = '{"a": 1, "b": "\\u00e9"}'; // what json.dumps({"a":1,"b":"é"}) prints
    const h = `X-Hub-Signature-256: sha256=${hex("s", githubBody)}`;
    const o = await run({ body: '{"a":1,"b":"é"}', headers: h, secret: "s" });
    expect(o.diagnostics.join("\n")).toMatch(/Python json.dumps/);
  });
  it("trailing newline", async () => {
    expect(await diag({ body: `${raw}\n` })).toMatch(/trailing newline removed/);
  });
  it("CRLF", async () => {
    const b = "line1\nline2";
    const h = `X-Hub-Signature-256: sha256=${hex("s", b)}`;
    const o = await run({ body: "line1\r\nline2", headers: h, secret: "s" });
    expect(o.diagnostics.join("\n")).toMatch(/CRLF line endings converted to LF/);
  });
  it("whsec_ prefix stripped", async () => {
    expect(await diag({ body: raw, secret: "diag" })).toMatch(/with the whsec_ prefix added/);
  });
  it("secret whitespace", async () => {
    const o = await run({ body: raw, headers, secret: `${secret}\n` });
    expect(o.diagnostics.join("\n")).toMatch(/whitespace/);
  });
  it("Stripe API key instead of signing secret", async () => {
    expect(await diag({ body: raw, secret: "sk_test_abc" })).toMatch(/Stripe API key/);
  });
  it("Standard Webhooks secret used as a plain string", async () => {
    const id = "msg_1";
    const sec = "whsec_dGVzdC1zZWNyZXQtYnl0ZXM=";
    const body = '{"a":1}';
    const sig = createHmac("sha256", sec).update(`${id}.${NOW}.${body}`).digest("base64");
    const o = await run({
      body,
      headers: `webhook-id: ${id}\nwebhook-timestamp: ${NOW}\nwebhook-signature: v1,${sig}`,
      secret: sec,
    });
    expect(o.valid).toBe(false);
    expect(o.diagnostics.join("\n")).toMatch(/secret string is used directly as the key/);
  });
  it("timestamp outside tolerance, and tolerance 0 skips it", async () => {
    const old = NOW - 3600;
    const h = `Stripe-Signature: t=${old},v1=${hex(secret, `${old}.${raw}`)}`;
    const o = await run({ body: raw, headers: h, secret });
    expect([o.valid, o.signatureValid, o.timestamp?.withinTolerance]).toEqual([false, true, false]);
    expect(o.reasons[0]).toMatch(/1h old, outside the 300 s tolerance/);
    const o0 = await run({ body: raw, headers: h, secret, toleranceSec: 0 });
    expect([o0.valid, o0.timestamp?.withinTolerance]).toEqual([true, null]);
  });
  it("millisecond timestamp", async () => {
    const h = `X-Slack-Request-Timestamp: ${NOW * 1000}\nX-Slack-Signature: v0=${"a".repeat(64)}`;
    expect((await run({ body: "x", headers: h, secret: "s" })).diagnostics.join("\n")).toMatch(/milliseconds/);
  });
  it("hex where base64 expected", async () => {
    const o = await run({ body: "x", headers: `X-Shopify-Hmac-Sha256: ${hex("s", "x")}`, secret: "s" });
    expect(o.diagnostics.join("\n")).toMatch(/looks hex-encoded, but Shopify uses base64/);
  });
  it("duplicate header with different case and value", async () => {
    const o = await run({ body: raw, headers: `${headers}\nstripe-signature: t=1,v1=00`, secret });
    expect(o.diagnostics.join("\n")).toMatch(/appears twice/);
    expect(o.valid).toBe(true);
  });
  it("unexplained mismatch gives the fallback causes", async () => {
    expect(await diag({ body: raw, secret: "whsec_other" })).toMatch(/No common alteration explains/);
  });
});

describe("webhook-signature-verifier: input handling", () => {
  it("no secret: detects provider, valid null", async () => {
    const o = await run({ body: "x", headers: "X-Hub-Signature-256: sha256=00" });
    expect([o.provider, o.valid, o.expected]).toEqual(["github", null, null]);
    expect(o.summary).toMatch(/enter the signing secret/);
  });
  it("missing Slack timestamp header is a reason, not a throw", async () => {
    const o = await run({ body: "x", headers: "X-Slack-Signature: v0=00", secret: "s" });
    expect(o.valid).toBe(false);
    expect(o.reasons[0]).toMatch(/X-Slack-Request-Timestamp/);
  });
  it("bare signature value detection", async () => {
    const o = await run({
      body: "Hello, World!",
      headers: "sha256=757107ea0eb2509fc211221cce984b8a37570b6d7586c22c46f4379c8b043e17",
      secret: "It's a Secret to Everybody",
    });
    expect([o.provider, o.valid]).toEqual(["github", true]);
  });
  it("curl -H lines and a request line", () => {
    const h = parseHeaders(`POST /hook HTTP/1.1\n-H 'Stripe-Signature: t=1,v1=ab' \\\n--header "Content-Type: application/json"`);
    expect(h.list).toEqual([
      { name: "Stripe-Signature", value: "t=1,v1=ab" },
      { name: "Content-Type", value: "application/json" },
    ]);
    expect(h.bare).toEqual([]);
  });
  it("errors: empty headers, unknown provider, bad JSON", async () => {
    expect((await runErr({ body: "x", headers: "" })).code).toBe("no_headers");
    expect((await runErr({ body: "x", headers: "Content-Type: text/plain" })).code).toBe("unknown_provider");
    expect((await runErr({ body: "x", headers: "{bad" })).code).toBe("invalid_headers");
  });
  it("never echoes the secret in errors", async () => {
    const e = await runErr({ body: "x", headers: "", secret: "SECRET-SENTINEL" });
    expect(JSON.stringify(e)).not.toContain("SECRET-SENTINEL");
  });
  it("handles a 1 MB body", async () => {
    const body = "a".repeat(1_000_000);
    const o = await run({ body, headers: `X-Razorpay-Signature: ${hex("s", body)}`, secret: "s" });
    expect(o.valid).toBe(true);
  });
});
