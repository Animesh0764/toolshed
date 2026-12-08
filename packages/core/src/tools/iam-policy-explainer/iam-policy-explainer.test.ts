import { describe, expect, it } from "vitest";
import { createFixedContext } from "../../context";
import { runTool } from "../../run";
import { evaluate, type Statement } from "./evaluate";
import tool from "./index";
import { VECTORS } from "./vectors";

describe("IAM evaluation vectors (AWS documentation)", () => {
  for (const v of VECTORS)
    it(v.name, () => {
      const stmts = (v.policy as { Statement: Statement[] }).Statement;
      expect(evaluate(stmts, v.action, v.resource).decision).toBe(v.expected);
    });
});

type Out = {
  kind: string;
  statements: { explanation: string }[];
  findings: { severity: string; finding: string }[];
  test: { decision: string } | null;
  warnings: string[];
};
const run = (policy: unknown, action = "", resource = "*") =>
  runTool(tool, { policy: typeof policy === "string" ? policy : JSON.stringify(policy), action, resource }, createFixedContext());
const out = async (policy: unknown, action = "", resource = "*") => {
  const r = await run(policy, action, resource);
  if (!r.ok) throw new Error(r.error.message);
  return r.output as Out;
};
const pol = (...Statement: unknown[]) => ({ Version: "2012-10-17", Statement });

describe("iam-policy-explainer", () => {
  it("rejects empty input, bad JSON and malformed statements with hints", async () => {
    for (const p of [
      "",
      "{",
      '{"Version":"2012-10-17"}',
      pol({ Effect: "allow", Action: "s3:*", Resource: "*" }),
      pol({ Effect: "Allow", Resource: "*" }),
    ]) {
      const r = await run(p);
      expect(r.ok, JSON.stringify(p)).toBe(false);
      if (!r.ok) expect(r.error.hint).toBeTruthy();
    }
  });

  it("explains conditions, NotAction, NotResource and principals", async () => {
    const o = await out(
      pol(
        {
          Effect: "Deny",
          NotAction: "iam:*",
          Resource: "*",
          Condition: { BoolIfExists: { "aws:MultiFactorAuthPresent": "false" } },
        },
        {
          Effect: "Allow",
          Principal: { AWS: "111122223333" },
          Action: "sqs:SendMessage",
          NotResource: "arn:aws:sqs:*:*:internal",
        },
      ),
    );
    expect(o.statements[0]?.explanation).toBe(
      "Denies every action except iam:* on all resources, only when aws:MultiFactorAuthPresent is false (when present).",
    );
    expect(o.statements[1]?.explanation).toBe(
      "Allows sqs:SendMessage on every resource except arn:aws:sqs:*:*:internal to account 111122223333.",
    );
  });

  it("flags admin, service wildcards, escalation and public access", async () => {
    expect((await out(pol({ Effect: "Allow", Action: "*", Resource: "*" }))).findings[0]?.finding).toMatch(/Full administrator/);
    expect((await out(pol({ Effect: "Allow", Action: "s3:*", Resource: "*" }))).findings[0]?.severity).toBe("medium");
    expect(
      (await out(pol({ Effect: "Allow", Action: "iam:Attach*", Resource: "*" }))).findings.map((f) => f.finding).join(),
    ).toMatch(/escalate/);
    expect((await out(pol({ Effect: "Allow", Action: "iam:PassRole", Resource: "arn:aws:iam::1:role/app" }))).findings).toEqual(
      [],
    );
    const pub = await out(
      pol({
        Effect: "Allow",
        Principal: { AWS: "*" },
        Action: "s3:GetObject",
        Resource: "arn:aws:s3:::b/*",
        Condition: { StringEquals: { "aws:PrincipalOrgID": "o-123" } },
      }),
    );
    expect(pub.findings[0]?.severity).toBe("medium");
  });

  it("recognises trust policies and missing external IDs", async () => {
    const o = await out(pol({ Effect: "Allow", Principal: { AWS: "arn:aws:iam::999988887777:root" }, Action: "sts:AssumeRole" }));
    expect(o.kind).toBe("Role trust policy");
    expect(o.findings.map((f) => f.finding).join()).toMatch(/ExternalId/);
  });

  it("warns about a missing Version, duplicate Sids and bad action names", async () => {
    const o = await out({
      Statement: [
        { Sid: "A", Effect: "Allow", Action: "s3 GetObject", Resource: "*" },
        { Sid: "A", Effect: "Allow", Action: "s3:GetObject", Resource: "*" },
      ],
    });
    const w = o.warnings.join(" ");
    expect(w).toMatch(/No Version/);
    expect(w).toMatch(/used twice/);
    expect(w).toMatch(/service:Action form/);
  });

  it("tests an action, reporting conditional matches", async () => {
    const o = await out(
      pol({
        Effect: "Allow",
        Action: "s3:GetObject",
        Resource: "*",
        Condition: { IpAddress: { "aws:SourceIp": "203.0.113.0/24" } },
      }),
      "s3:GetObject",
      "arn:aws:s3:::b/k",
    );
    expect(o.test?.decision).toBe("depends on conditions");
  });
});
