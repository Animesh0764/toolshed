import { describe, expect, it } from "vitest";
import { createFixedContext } from "../../context";
import { runTool } from "../../run";
import tool from "./index";

type Out = {
  provider: string;
  bucket: string;
  key: string;
  region: string;
  style: string;
  expired: boolean;
  expiresAt: string;
  warnings: string[];
  signatureVersion: string;
  credentialType: string;
};
const run = (url: string) => runTool(tool, { url }, createFixedContext());
const out = async (url: string) => {
  const r = await run(url);
  if (!r.ok) throw new Error(r.error.message);
  return r.output as Out;
};
const SIG =
  "X-Amz-Algorithm=AWS4-HMAC-SHA256&X-Amz-Credential=ASIAEXAMPLE%2F20261209%2Fus-west-2%2Fs3%2Faws4_request&X-Amz-Date=20261209T120000Z&X-Amz-Expires=86400&X-Amz-SignedHeaders=host&X-Amz-Security-Token=tok&X-Amz-Signature=ff";

describe("s3-presigned-url-decoder", () => {
  it("rejects empty, invalid and unsigned URLs with a hint", async () => {
    for (const u of ["", "not a url", "https://bucket.s3.amazonaws.com/key"]) {
      const r = await run(u);
      expect(r.ok).toBe(false);
      if (!r.ok) expect(r.error.hint).toBeTruthy();
    }
  });

  it("reads path-style S3 URLs and temporary credentials", async () => {
    const o = await out(`https://s3.us-west-2.amazonaws.com/my-bucket/a%20b/c.txt?${SIG}`);
    expect(o).toMatchObject({
      bucket: "my-bucket",
      key: "a b/c.txt",
      region: "us-west-2",
      style: "path",
      expired: false,
      credentialType: "Temporary (STS session)",
    });
    expect(o.warnings.join()).toMatch(/temporary credentials/);
  });

  it("reads the legacy global endpoint", async () => {
    const o = await out(`https://my-bucket.s3.amazonaws.com/k?${SIG}`);
    expect(o).toMatchObject({ bucket: "my-bucket", key: "k", region: "us-west-2" });
  });

  it("flags expiries over 7 days", async () => {
    const o = await out(`https://b.s3.eu-west-1.amazonaws.com/k?${SIG.replace("86400", "700000")}`);
    expect(o.warnings.join()).toMatch(/604800/);
  });

  it("decodes legacy SigV2 URLs", async () => {
    const o = await out("https://b.s3.amazonaws.com/k?AWSAccessKeyId=AKIAX&Expires=1796860800&Signature=abc%3D");
    expect(o.signatureVersion).toMatch(/Version 2/);
    expect(o.expiresAt).toBe("2026-12-10T00:00:00.000Z");
    expect(o.expired).toBe(true);
  });

  it("decodes Google Cloud Storage V4 signed URLs", async () => {
    const o = await out(
      "https://storage.googleapis.com/my-gcs/report.csv?X-Goog-Algorithm=GOOG4-RSA-SHA256&X-Goog-Credential=signer%40proj.iam.gserviceaccount.com%2F20261209%2Fauto%2Fstorage%2Fgoog4_request&X-Goog-Date=20261209T120000Z&X-Goog-Expires=900&X-Goog-SignedHeaders=host&X-Goog-Signature=aa",
    );
    expect(o).toMatchObject({
      provider: "Google Cloud Storage",
      bucket: "my-gcs",
      key: "report.csv",
      credentialType: "Google service account",
      expired: true,
    });
  });
});
