import { describe, expect, it } from "vitest";
import { createFixedContext } from "../../context";
import { runTool } from "../../run";
import tool from "./index";

type Out = {
  valid: boolean;
  summary: string;
  service: string;
  region: string;
  account: string;
  resourceType: string;
  resourceId: string;
  details: { label: string; value: string }[];
  reasons: string[];
  warnings: string[];
};
const run = (arn: string) => runTool(tool, { arn }, createFixedContext());
const out = async (arn: string) => {
  const r = await run(arn);
  if (!r.ok) throw new Error(r.error.message);
  return r.output as Out;
};
const detail = (o: Out, label: string) => o.details.find((d) => d.label === label)?.value;

describe("aws-arn-parser", () => {
  it("rejects empty and non-ARN input with hints", async () => {
    for (const s of ["", "arn:aws:s3", "s3://bucket/key"]) {
      const r = await run(s);
      expect(r.ok, s).toBe(false);
      if (!r.ok) expect(r.error.hint).toBeTruthy();
    }
  });

  it("keeps colons inside the resource", async () => {
    const o = await out("arn:aws:logs:us-east-1:123456789012:log-group:/aws/lambda/fn:log-stream:2026/12/08/[$LATEST]abc");
    expect(detail(o, "Log group")).toBe("/aws/lambda/fn");
    expect(detail(o, "Log stream")).toBe("2026/12/08/[$LATEST]abc");
  });

  it("validates partition, region, account and S3 bucket names", async () => {
    expect((await out("arn:amazon:s3:::bucket")).reasons[0]).toMatch(/partition/);
    expect((await out("arn:aws:lambda:mumbai:123456789012:function:f")).valid).toBe(false);
    expect((await out("arn:aws:lambda:us-east-1:12345678901:function:f")).reasons.join()).toMatch(/12 digits/);
    expect((await out("arn:aws:s3:::My_Bucket")).valid).toBe(false);
    expect((await out("arn:aws:iam:us-east-1:123456789012:role/x")).reasons.join()).toMatch(/IAM is global/);
    expect((await out("arn:aws-cn:s3:::bucket")).valid).toBe(true);
    expect((await out("arn:aws-us-gov:lambda:us-gov-west-1:123456789012:function:f")).valid).toBe(true);
  });

  it("derives related identifiers", async () => {
    expect(detail(await out("arn:aws:sqs:ap-south-1:123456789012:orders.fifo"), "Queue URL")).toBe(
      "https://sqs.ap-south-1.amazonaws.com/123456789012/orders.fifo",
    );
    expect(detail(await out("arn:aws:ecr:eu-west-1:123456789012:repository/team/api"), "Image URI")).toBe(
      "123456789012.dkr.ecr.eu-west-1.amazonaws.com/team/api",
    );
    expect(detail(await out("arn:aws:s3:::bucket/a/b.txt"), "S3 URI")).toBe("s3://bucket/a/b.txt");
    expect(detail(await out("arn:aws:sts::123456789012:assumed-role/Admin/asha"), "Role ARN")).toBe(
      "arn:aws:iam::123456789012:role/Admin",
    );
  });

  it("explains service-specific shapes", async () => {
    const sm = await out("arn:aws:secretsmanager:us-east-1:123456789012:secret:prod/db-AbC123");
    expect(detail(sm, "Secret name")).toBe("prod/db");
    expect(sm.warnings.join()).toMatch(/prod\/db-\?\?\?\?\?\?/);
    expect(detail(await out("arn:aws:dynamodb:us-east-1:123456789012:table/Orders/index/ByUser"), "Index")).toBe("ByUser");
    expect(detail(await out("arn:aws:iam::aws:policy/ReadOnlyAccess"), "Managed by")).toMatch(/AWS managed/);
    expect((await out("arn:aws:iam::123456789012:root")).resourceType).toBe("root");
    expect(detail(await out("arn:aws:lambda:us-east-1:123456789012:function:f:7"), "Qualifier")).toBe("version 7");
    const api = await out("arn:aws:execute-api:us-east-1:123456789012:a1b2c3/prod/GET/users/*");
    expect(detail(api, "Path")).toBe("/users/*");
  });

  it("splits unknown services generically", async () => {
    const o = await out("arn:aws:glue:us-east-1:123456789012:table/db/events");
    expect(o).toMatchObject({ valid: true, resourceType: "table", resourceId: "db/events" });
  });
});
