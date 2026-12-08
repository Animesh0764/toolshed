import { z } from "zod";
import { defineTool } from "../../define";
import { ToolError } from "../../errors";
import { offsetToLineCol } from "../../lib/text";
import { evaluate, list, type Statement, wildcardMatch } from "./evaluate";

const OPS: Record<string, string> = {
  StringEquals: "is",
  StringNotEquals: "is not",
  StringEqualsIgnoreCase: "is (ignoring case)",
  StringLike: "matches",
  StringNotLike: "doesn't match",
  ArnEquals: "is",
  ArnLike: "matches",
  ArnNotLike: "doesn't match",
  NumericEquals: "=",
  NumericLessThan: "<",
  NumericLessThanEquals: "≤",
  NumericGreaterThan: ">",
  NumericGreaterThanEquals: "≥",
  DateLessThan: "is before",
  DateGreaterThan: "is after",
  Bool: "is",
  IpAddress: "is in",
  NotIpAddress: "is not in",
  Null: "is missing:",
};

/** Actions that let a principal grant itself more permissions when allowed on any resource. */
const ESCALATION = [
  "iam:PassRole",
  "iam:CreatePolicyVersion",
  "iam:SetDefaultPolicyVersion",
  "iam:AttachUserPolicy",
  "iam:AttachRolePolicy",
  "iam:AttachGroupPolicy",
  "iam:PutUserPolicy",
  "iam:PutRolePolicy",
  "iam:PutGroupPolicy",
  "iam:CreateAccessKey",
  "iam:CreateLoginProfile",
  "iam:UpdateLoginProfile",
  "iam:UpdateAssumeRolePolicy",
  "iam:AddUserToGroup",
];

const joinList = (xs: string[]) => (xs.length <= 1 ? (xs[0] ?? "") : `${xs.slice(0, -1).join(", ")} and ${xs[xs.length - 1]}`);

function principalText(p: unknown): string {
  if (p === "*") return "anyone (public)";
  if (p && typeof p === "object") {
    const parts: string[] = [];
    for (const [k, v] of Object.entries(p as Record<string, unknown>)) {
      const vals = list(v);
      if (k === "AWS")
        parts.push(vals.map((x) => (x === "*" ? "any AWS principal" : /^\d{12}$/.test(x) ? `account ${x}` : x)).join(", "));
      else if (k === "Service") parts.push(`the ${vals.join(", ")} service`);
      else if (k === "Federated") parts.push(`users federated through ${vals.join(", ")}`);
      else parts.push(`${k} ${vals.join(", ")}`);
    }
    return joinList(parts);
  }
  return String(p);
}

function conditionText(c: Statement["Condition"]): string {
  if (!c) return "";
  const parts: string[] = [];
  for (const [op, keys] of Object.entries(c)) {
    const base = op.replace(/^ForAllValues:|^ForAnyValue:/, "").replace(/IfExists$/, "");
    const verb = OPS[base] ?? op;
    for (const [key, v] of Object.entries(keys ?? {})) {
      const vals = list(v);
      parts.push(
        `${key} ${verb} ${vals.length > 1 ? `one of ${vals.join(", ")}` : vals[0]}${op.endsWith("IfExists") ? " (when present)" : ""}`,
      );
    }
  }
  return parts.length ? `, only when ${joinList(parts)}` : "";
}

function explain(s: Statement): string {
  const verb = s.Effect === "Deny" ? "Denies" : "Allows";
  const actions = s.Action !== undefined ? list(s.Action) : [];
  const what =
    s.NotAction !== undefined
      ? `every action except ${joinList(list(s.NotAction))}`
      : actions.includes("*")
        ? "every action in every service"
        : joinList(actions);
  const res = list(s.Resource);
  const where =
    s.NotResource !== undefined
      ? ` on every resource except ${joinList(list(s.NotResource))}`
      : s.Resource === undefined
        ? ""
        : res.includes("*")
          ? " on all resources"
          : ` on ${joinList(res)}`;
  const who =
    s.Principal !== undefined
      ? ` to ${principalText(s.Principal)}`
      : s.NotPrincipal !== undefined
        ? ` to everyone except ${principalText(s.NotPrincipal)}`
        : "";
  return `${verb} ${what}${where}${who}${conditionText(s.Condition)}.`;
}

interface Finding {
  severity: "high" | "medium" | "info";
  statement: string;
  finding: string;
}

function findingsFor(s: Statement, sid: string): Finding[] {
  const f: Finding[] = [];
  const add = (severity: Finding["severity"], finding: string) => f.push({ severity, statement: sid, finding });
  if (s.Effect !== "Allow") return f;
  const actions = list(s.Action);
  const resources = list(s.Resource);
  const anyResource = resources.includes("*") || s.NotResource !== undefined;
  const conditional = s.Condition !== undefined;
  if (actions.includes("*") && anyResource) add("high", "Full administrator access: every action on every resource.");
  else if (s.NotAction !== undefined && anyResource)
    add(
      "high",
      `Allow with NotAction grants every action except ${joinList(list(s.NotAction))}, including actions in services added in future. Prefer listing what to allow.`,
    );
  for (const a of actions) {
    if (a !== "*" && /^[a-z0-9-]+:\*$/i.test(a) && anyResource)
      add("medium", `${a} grants every ${a.split(":")[0]} action, including deletes and permission changes, on all resources.`);
    else if (a.includes("*") && a !== "*" && !/:\*$/.test(a))
      add("info", `${a} also matches actions AWS adds later with matching names.`);
  }
  const escalation = ESCALATION.filter(
    (e) =>
      actions.some((a) => wildcardMatch(a, e, true)) ||
      (s.NotAction !== undefined && !list(s.NotAction).some((n) => wildcardMatch(n, e, true))),
  );
  if (escalation.length && anyResource && !actions.includes("*"))
    add(
      "high",
      `${joinList(escalation)} on all resources lets the holder escalate their own privileges. Scope ${escalation.includes("iam:PassRole") ? "iam:PassRole to specific role ARNs" : "these to specific resources"}.`,
    );
  if (s.NotResource !== undefined)
    add(
      "medium",
      `Allow with NotResource applies to every resource except ${joinList(list(s.NotResource))}, including ones created later.`,
    );
  const pub =
    s.Principal === "*" ||
    (s.Principal && typeof s.Principal === "object" && list((s.Principal as Record<string, unknown>).AWS).includes("*"));
  if (pub && !conditional)
    add("high", "Principal * with no Condition makes this public: anyone, from any AWS account or none, can do this.");
  else if (pub)
    add(
      "medium",
      "Principal * is limited only by the Condition; check it restricts access to your organization or accounts (for example aws:PrincipalOrgID).",
    );
  if (actions.some((a) => /^sts:AssumeRole$/i.test(a)) && s.Principal && typeof s.Principal === "object") {
    const accts = list((s.Principal as Record<string, unknown>).AWS);
    if (accts.length && !JSON.stringify(s.Condition ?? {}).includes("sts:ExternalId"))
      add(
        "info",
        "Cross-account trust without an sts:ExternalId condition. If a third party assumes this role on your behalf, require an external ID to prevent the confused-deputy problem.",
      );
  }
  return f;
}

export default defineTool({
  id: "iam-policy-explainer",
  name: "AWS IAM Policy Explainer",
  short: "Explain an IAM policy in plain English, flag risky grants and test an action against it.",
  category: "security",
  keywords: [
    "iam policy explainer",
    "aws iam policy",
    "iam policy simulator",
    "explain iam policy",
    "iam privilege escalation",
    "s3 bucket policy",
    "trust policy",
    "notaction",
  ],
  aliases: ["iam"],
  runtime: "pure",
  input: z.object({
    policy: z
      .string()
      .describe("IAM policy JSON: identity, resource (bucket, queue, key) or trust policy")
      .meta({ widget: "code", lang: "json" }),
    action: z
      .string()
      .default("")
      .describe("Action to test, such as s3:GetObject (optional)")
      .meta({ widget: "text", placeholder: "s3:GetObject" }),
    resource: z
      .string()
      .default("*")
      .describe("Resource ARN to test the action on")
      .meta({ widget: "text", placeholder: "arn:aws:s3:::my-bucket/report.csv" }),
  }),
  output: z.object({
    summary: z.string(),
    kind: z.string(),
    statements: z.array(z.object({ statement: z.string(), effect: z.string(), explanation: z.string() })),
    findings: z.array(z.object({ severity: z.string(), statement: z.string(), finding: z.string() })),
    test: z
      .object({ action: z.string(), resource: z.string(), decision: z.string(), matchedStatements: z.array(z.string()) })
      .nullable(),
    warnings: z.array(z.string()),
  }),
  primary: "policy",
  run({ policy, action, resource }) {
    if (!policy.trim())
      throw new ToolError("empty_input", "Paste an IAM policy.", {
        hint: 'A policy is JSON with "Version": "2012-10-17" and a "Statement" list.',
      });
    let doc: Record<string, unknown>;
    try {
      doc = JSON.parse(policy);
    } catch (e) {
      const m = /position (\d+)/.exec((e as Error).message);
      throw new ToolError("parse_error", `Invalid JSON: ${(e as Error).message}`, {
        hint: "Check for trailing commas and unquoted keys; IAM policies are strict JSON.",
        ...(m ? offsetToLineCol(policy, Number(m[1])) : {}),
      });
    }
    if (!doc || typeof doc !== "object" || Array.isArray(doc) || doc.Statement === undefined)
      throw new ToolError("bad_shape", "This JSON has no Statement element.", {
        hint: 'Paste the whole policy document: { "Version": "2012-10-17", "Statement": [ … ] }.',
      });
    const warnings: string[] = [];
    if (doc.Version === undefined)
      warnings.push(
        // biome-ignore lint/suspicious/noTemplateCurlyInString: an IAM policy variable, not a JS template
        'No Version: AWS treats the policy as version 2008-10-17, where policy variables like ${aws:username} are plain text. Add "Version": "2012-10-17".',
      );
    else if (doc.Version !== "2012-10-17") warnings.push(`Version ${String(doc.Version)} is outdated; use 2012-10-17.`);
    const raw = Array.isArray(doc.Statement) ? doc.Statement : [doc.Statement];
    const statements: Statement[] = [];
    const sids = new Set<string>();
    raw.forEach((s: unknown, i: number) => {
      const st = s as Statement;
      const name = st?.Sid || `statement ${i + 1}`;
      if (!st || typeof st !== "object")
        throw new ToolError("bad_shape", `Statement ${i + 1} isn't an object.`, {
          hint: "Each statement is an object with Effect, Action and Resource.",
        });
      if (st.Effect !== "Allow" && st.Effect !== "Deny")
        throw new ToolError(
          "bad_shape",
          `${name}: Effect must be "Allow" or "Deny" (case-sensitive), not ${JSON.stringify(st.Effect)}.`,
          { hint: "Every statement needs an Effect." },
        );
      if ((st.Action === undefined) === (st.NotAction === undefined))
        throw new ToolError("bad_shape", `${name}: needs exactly one of Action or NotAction.`, {
          hint: 'For example "Action": ["s3:GetObject"].',
        });
      if (st.Resource !== undefined && st.NotResource !== undefined)
        throw new ToolError("bad_shape", `${name}: can't have both Resource and NotResource.`, { hint: "Keep one of them." });
      if (st.Sid !== undefined) {
        if (sids.has(st.Sid)) warnings.push(`Sid "${st.Sid}" is used twice; Sids must be unique within a policy.`);
        if (!/^[A-Za-z0-9]*$/.test(st.Sid))
          warnings.push(`Sid "${st.Sid}" has characters other than letters and digits, which IAM rejects for identity policies.`);
        sids.add(st.Sid);
      }
      for (const a of list(st.Action ?? st.NotAction))
        if (a !== "*" && !/^[a-z0-9-]+:[A-Za-z0-9*?]+$/i.test(a))
          warnings.push(`${name}: "${a}" isn't in service:Action form, such as s3:GetObject.`);
      statements.push(st);
    });
    const hasPrincipal = statements.some((s) => s.Principal !== undefined || s.NotPrincipal !== undefined);
    const isTrust =
      hasPrincipal && statements.every((s) => list(s.Action).some((a) => /^sts:AssumeRole/i.test(a)) || s.Effect === "Deny");
    const kind = isTrust ? "Role trust policy" : hasPrincipal ? "Resource-based policy" : "Identity-based policy";
    if (!hasPrincipal && statements.some((s) => s.Resource === undefined && s.NotResource === undefined))
      warnings.push("Identity-based policy statements need a Resource (or NotResource); AWS will reject this policy.");

    const named = statements.map((s, i) => ({ s, sid: s.Sid || `statement ${i + 1}` }));
    const explained = named.map(({ s, sid }) => ({ statement: sid, effect: s.Effect, explanation: explain(s) }));
    const order = { high: 0, medium: 1, info: 2 };
    const findings = named.flatMap(({ s, sid }) => findingsFor(s, sid)).sort((a, b) => order[a.severity] - order[b.severity]);

    let test = null;
    if (action.trim()) {
      const r = evaluate(statements, action.trim(), resource.trim() || "*");
      test = {
        action: action.trim(),
        resource: resource.trim() || "*",
        decision: r.decision,
        matchedStatements: r.matched.map((m) => `${m.sid} (${m.effect}${m.conditional ? ", with conditions" : ""})`),
      };
      if (hasPrincipal)
        warnings.push(
          "The test ignores Principal: it checks whether the policy covers the action and resource for a principal the policy names.",
        );
    }
    const high = findings.filter((f) => f.severity === "high").length;
    return {
      summary: `${kind} · ${statements.length} statement${statements.length === 1 ? "" : "s"} · ${high ? `${high} high-risk finding${high === 1 ? "" : "s"}` : findings.length ? `${findings.length} note${findings.length === 1 ? "" : "s"}` : "no risky patterns found"}${test ? ` · ${test.action}: ${test.decision}` : ""}`,
      kind,
      statements: explained,
      findings,
      test,
      warnings,
    };
  },
  examples: [
    {
      name: "S3 read-only for one bucket",
      input: {
        policy: JSON.stringify(
          {
            Version: "2012-10-17",
            Statement: [
              { Sid: "ListBucket", Effect: "Allow", Action: "s3:ListBucket", Resource: "arn:aws:s3:::reports" },
              { Sid: "ReadObjects", Effect: "Allow", Action: ["s3:GetObject"], Resource: "arn:aws:s3:::reports/*" },
            ],
          },
          null,
          2,
        ),
        action: "s3:GetObject",
        resource: "arn:aws:s3:::reports/2026/q4.csv",
      },
      expect: {
        summary: "Identity-based policy · 2 statements · no risky patterns found · s3:GetObject: allowed",
        kind: "Identity-based policy",
        statements: [
          { statement: "ListBucket", effect: "Allow", explanation: "Allows s3:ListBucket on arn:aws:s3:::reports." },
          { statement: "ReadObjects", effect: "Allow", explanation: "Allows s3:GetObject on arn:aws:s3:::reports/*." },
        ],
        findings: [],
        test: {
          action: "s3:GetObject",
          resource: "arn:aws:s3:::reports/2026/q4.csv",
          decision: "allowed",
          matchedStatements: ["ReadObjects (Allow)"],
        },
        warnings: [],
      },
    },
    {
      name: "Risky: PassRole and NotAction",
      input: {
        policy: JSON.stringify(
          {
            Version: "2012-10-17",
            Statement: [
              { Effect: "Allow", NotAction: ["iam:*", "organizations:*"], Resource: "*" },
              { Effect: "Allow", Action: ["iam:PassRole", "iam:Get*"], Resource: "*" },
            ],
          },
          null,
          2,
        ),
        action: "iam:PassRole",
        resource: "arn:aws:iam::123456789012:role/admin",
      },
      expect: (o: unknown) => {
        const out = o as { findings: { severity: string }[]; test: { decision: string } };
        return out.findings.filter((f) => f.severity === "high").length === 2 && out.test.decision === "allowed";
      },
    },
    {
      name: "Public bucket policy",
      input: {
        policy:
          '{"Version":"2012-10-17","Statement":[{"Effect":"Allow","Principal":"*","Action":"s3:GetObject","Resource":"arn:aws:s3:::site/*"}]}',
      },
      expect: (o: unknown) => {
        const out = o as { kind: string; findings: { finding: string }[] };
        return out.kind === "Resource-based policy" && out.findings.some((f) => f.finding.includes("public"));
      },
    },
  ],
  related: ["aws-arn-parser", "jwt-decoder", "json-formatter", "json-schema-validator"],
  references: [
    {
      label: "IAM policy evaluation logic",
      url: "https://docs.aws.amazon.com/IAM/latest/UserGuide/reference_policies_evaluation-logic.html",
    },
    {
      label: "IAM JSON policy elements reference",
      url: "https://docs.aws.amazon.com/IAM/latest/UserGuide/reference_policies_elements.html",
    },
    {
      label: "IAM JSON policy elements: NotAction",
      url: "https://docs.aws.amazon.com/IAM/latest/UserGuide/reference_policies_elements_notaction.html",
    },
    {
      label: "IAM condition operators",
      url: "https://docs.aws.amazon.com/IAM/latest/UserGuide/reference_policies_elements_condition_operators.html",
    },
  ],
  seo: {
    title: "IAM Policy Explainer - plain English and risk checks",
    description:
      "Paste an AWS IAM policy to read each statement in plain English, find risky grants like iam:PassRole on *, and test whether an action is allowed. Runs locally.",
    intro:
      "Paste an identity policy, bucket policy or role trust policy. Each statement is translated into a plain-English sentence, risky patterns are flagged, and you can test whether a specific action on a specific resource is allowed, denied or depends on conditions. Nothing is sent to AWS.",
    body: `## What it explains

IAM policies are JSON documents of statements, and each statement combines an **Effect** (Allow or Deny), **Action** or **NotAction**, **Resource** or **NotResource**, an optional **Principal** (for resource and trust policies) and an optional **Condition**. The tool turns each statement into a sentence, for example:

> Allows s3:GetObject on arn:aws:s3:::reports/* to anyone (public), only when aws:SourceIp is in 203.0.113.0/24.

NotAction and NotResource are spelled out ("every action except iam:*"), because they're the most frequently misread parts of a policy. Conditions are rendered with their operators: StringEquals reads "is", IpAddress "is in", and IfExists variants say "when present".

## Risky patterns it flags

- **Full admin**: Action \`*\` on Resource \`*\`.
- **Allow with NotAction or NotResource**, which grant everything else, including actions and resources added in future.
- **Service wildcards** like \`s3:*\` on all resources, which include deletes and permission changes.
- **Privilege escalation**: iam:PassRole, iam:CreatePolicyVersion, iam:AttachRolePolicy, iam:PutUserPolicy, iam:CreateAccessKey and similar actions on \`*\`, which let a principal give itself more power.
- **Public resource policies**: Principal \`*\` without a Condition.
- **Cross-account trust without sts:ExternalId**, the confused-deputy risk for roles that third parties assume.

It also checks structure: Effect values, exactly one of Action and NotAction, a missing or outdated Version (which silently disables policy variables like \`\${aws:username}\`), duplicate Sids and malformed action names.

## Testing an action

Enter an action and a resource ARN to see the decision under AWS's evaluation logic for this one policy: an explicit Deny wins, otherwise a matching Allow is needed, otherwise the request is implicitly denied. Action names match case-insensitively and resource ARNs case-sensitively, with \`*\` and \`?\` wildcards; \`arn:aws:s3:::bucket/*\` matches objects but not the bucket itself, a classic reason s3:ListBucket fails. The matching logic is tested against the examples in the AWS IAM documentation.

Conditions depend on request context (source IP, MFA, tags), so when a matching statement has a Condition the result is "depends on conditions" rather than a guess.

## Limits

A real request is evaluated against every applicable policy: identity policies, resource policies, permission boundaries, session policies, SCPs and RCPs. This tool evaluates the one policy you paste. For the full picture, use the IAM policy simulator or IAM Access Analyzer.

## Privacy

Policies reveal account IDs and resource names. Everything runs in your browser and the page makes no network requests.`,
    faq: [
      {
        q: "What does NotAction mean in an IAM policy?",
        a: "It matches every action except the ones listed. With Allow it grants everything else, including actions AWS adds later, so it's usually a mistake; with Deny it's a common way to block everything except a few actions.",
      },
      {
        q: "Why is iam:PassRole on * dangerous?",
        a: "PassRole lets a principal hand a role to a service such as EC2 or Lambda. On any resource, it can pass a more powerful role than its own and act through the service with that role's permissions. Limit it to specific role ARNs.",
      },
      {
        q: "Does an explicit Deny override an Allow?",
        a: "Yes. In AWS policy evaluation an explicit Deny in any applicable policy overrides every Allow. Without any matching Allow, the request is implicitly denied.",
      },
    ],
  },
  since: "2026-12-08",
});
