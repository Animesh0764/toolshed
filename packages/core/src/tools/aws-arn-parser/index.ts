import { z } from "zod";
import { defineTool } from "../../define";
import { ToolError } from "../../errors";

const PARTITIONS: Record<string, string> = {
  aws: "AWS commercial regions",
  "aws-cn": "AWS China (Beijing, Ningxia)",
  "aws-us-gov": "AWS GovCloud (US)",
  "aws-iso": "AWS Top Secret (US ISO)",
  "aws-iso-b": "AWS Secret (US ISOB)",
  "aws-iso-e": "AWS ISOE (Europe)",
  "aws-iso-f": "AWS ISOF",
  "aws-eusc": "AWS European Sovereign Cloud",
};

/** Services whose ARNs have no region (global) and, where noted, no account either. */
const GLOBAL = new Set(["iam", "s3", "cloudfront", "route53", "organizations", "waf", "globalaccelerator", "shield"]);

const SERVICE_NAMES: Record<string, string> = {
  s3: "Amazon S3",
  iam: "AWS IAM",
  sts: "AWS STS",
  lambda: "AWS Lambda",
  ec2: "Amazon EC2",
  dynamodb: "Amazon DynamoDB",
  sqs: "Amazon SQS",
  sns: "Amazon SNS",
  kms: "AWS KMS",
  secretsmanager: "AWS Secrets Manager",
  ssm: "AWS Systems Manager",
  logs: "CloudWatch Logs",
  rds: "Amazon RDS",
  ecr: "Amazon ECR",
  ecs: "Amazon ECS",
  eks: "Amazon EKS",
  states: "AWS Step Functions",
  events: "Amazon EventBridge",
  cloudfront: "Amazon CloudFront",
  route53: "Amazon Route 53",
  acm: "AWS Certificate Manager",
  apigateway: "Amazon API Gateway (management)",
  "execute-api": "Amazon API Gateway (invoke)",
  elasticloadbalancing: "Elastic Load Balancing",
  kinesis: "Amazon Kinesis Data Streams",
  firehose: "Amazon Data Firehose",
  "cognito-idp": "Amazon Cognito user pools",
  cloudformation: "AWS CloudFormation",
  organizations: "AWS Organizations",
};

interface Detail {
  label: string;
  value: string;
}

/** Split "type/id" or "type:id"; the separator is service-specific, so take whichever comes first. */
function splitResource(resource: string): { type: string; id: string } {
  const m = /^([A-Za-z0-9-]+)([/:])(.*)$/.exec(resource);
  return m ? { type: m[1] as string, id: m[3] as string } : { type: "", id: resource };
}

function serviceDetails(
  service: string,
  region: string,
  account: string,
  resource: string,
  partition: string,
): { type: string; id: string; details: Detail[]; reasons: string[]; warnings: string[] } {
  const details: Detail[] = [];
  const reasons: string[] = [];
  const warnings: string[] = [];
  let { type, id } = splitResource(resource);
  const dns = partition === "aws-cn" ? "amazonaws.com.cn" : "amazonaws.com";
  switch (service) {
    case "s3": {
      if (type === "accesspoint" || type === "outpost") break;
      const slash = resource.indexOf("/");
      const bucket = slash === -1 ? resource : resource.slice(0, slash);
      const key = slash === -1 ? "" : resource.slice(slash + 1);
      type = key ? "object" : "bucket";
      id = resource;
      details.push({ label: "Bucket", value: bucket });
      if (key) details.push({ label: "Key", value: key });
      details.push({ label: "S3 URI", value: `s3://${resource}` });
      if (!bucket.includes("*") && !/^[a-z0-9][a-z0-9.-]{1,61}[a-z0-9]$/.test(bucket))
        reasons.push(
          "S3 bucket names are 3 to 63 characters: lowercase letters, digits, dots and hyphens, starting and ending with a letter or digit.",
        );
      if (region || account)
        warnings.push("S3 bucket and object ARNs normally leave region and account empty: arn:aws:s3:::bucket/key.");
      break;
    }
    case "iam": {
      if (resource === "root") {
        type = "root";
        id = account;
        details.push({ label: "Principal", value: `Account ${account} (every IAM principal in it that its policies allow)` });
        break;
      }
      const parts = id.split("/");
      const name = parts.pop() ?? "";
      details.push({ label: "Name", value: name });
      details.push({ label: "Path", value: parts.length ? `/${parts.join("/")}/` : "/" });
      if (type === "policy" && account === "aws") details.push({ label: "Managed by", value: "AWS (AWS managed policy)" });
      if (region) reasons.push("IAM is global: the region field must be empty, as in arn:aws:iam::123456789012:role/name.");
      break;
    }
    case "sts":
      if (type === "assumed-role") {
        const [role, session] = id.split("/");
        details.push({ label: "Role", value: role ?? "" }, { label: "Session name", value: session ?? "" });
        details.push({ label: "Role ARN", value: `arn:${partition}:iam::${account}:role/${role}` });
        warnings.push("An assumed-role ARN identifies one session. In policies, refer to the role ARN (iam::…:role/…) instead.");
      }
      break;
    case "lambda": {
      const parts = resource.split(":");
      if (parts[0] === "function") {
        details.push({ label: "Function", value: parts[1] ?? "" });
        if (parts[2])
          details.push({
            label: "Qualifier",
            value: /^\d+$/.test(parts[2]) ? `version ${parts[2]}` : parts[2] === "$LATEST" ? "$LATEST" : `alias ${parts[2]}`,
          });
        id = parts.slice(1).join(":");
      } else if (parts[0] === "layer") {
        details.push({ label: "Layer", value: parts[1] ?? "" });
        if (parts[2]) details.push({ label: "Version", value: parts[2] });
      }
      break;
    }
    case "dynamodb": {
      const parts = resource.split("/");
      if (parts[0] === "table") {
        details.push({ label: "Table", value: parts[1] ?? "" });
        if (parts[2] === "index") details.push({ label: "Index", value: parts[3] ?? "" });
        if (parts[2] === "stream") details.push({ label: "Stream label", value: parts[3] ?? "" });
      }
      break;
    }
    case "sqs":
      type = "queue";
      id = resource;
      details.push({ label: "Queue URL", value: `https://sqs.${region}.${dns}/${account}/${resource}` });
      if (resource.endsWith(".fifo")) details.push({ label: "Type", value: "FIFO queue" });
      break;
    case "sns":
      if (resource.includes(":")) {
        const [topic, sub] = resource.split(":");
        type = "subscription";
        details.push({ label: "Topic", value: topic ?? "" }, { label: "Subscription ID", value: sub ?? "" });
      } else {
        type = "topic";
        details.push({ label: "Topic", value: resource });
      }
      break;
    case "secretsmanager":
      if (type === "secret") {
        const m = /^(.*)-([A-Za-z0-9]{6})$/.exec(id);
        if (m) {
          details.push({ label: "Secret name", value: m[1] as string }, { label: "Random suffix", value: m[2] as string });
          warnings.push(
            `Secrets Manager adds a random 6-character suffix. In IAM policies match the secret with ${m[1]}-?????? or ${m[1]}-*.`,
          );
        }
      }
      break;
    case "logs": {
      const parts = resource.split(":");
      if (parts[0] === "log-group") {
        details.push({ label: "Log group", value: parts[1] ?? "" });
        if (parts[2] === "log-stream") details.push({ label: "Log stream", value: parts.slice(3).join(":") });
        if (parts[2] === "*") details.push({ label: "Scope", value: "all streams in the group" });
      }
      break;
    }
    case "ecr":
      if (type === "repository") details.push({ label: "Image URI", value: `${account}.dkr.ecr.${region}.${dns}/${id}` });
      break;
    case "ecs": {
      const parts = id.split("/");
      if ((type === "service" || type === "task") && parts.length > 1) details.push({ label: "Cluster", value: parts[0] ?? "" });
      if (type === "task-definition") {
        const [family, rev] = id.split(":");
        details.push({ label: "Family", value: family ?? "" });
        if (rev) details.push({ label: "Revision", value: rev });
      }
      break;
    }
    case "execute-api": {
      const [api, stage, method, ...path] = resource.split("/");
      type = "api";
      details.push({ label: "API ID", value: api ?? "" });
      if (stage) details.push({ label: "Stage", value: stage });
      if (method) details.push({ label: "Method", value: method });
      if (path.length) details.push({ label: "Path", value: `/${path.join("/")}` });
      break;
    }
    case "kms":
      if (type === "alias") details.push({ label: "Alias", value: `alias/${id}` });
      break;
  }
  return { type, id, details, reasons, warnings };
}

export default defineTool({
  id: "aws-arn-parser",
  name: "AWS ARN Parser",
  short: "Split an AWS ARN into partition, service, region, account and resource, and check it.",
  category: "backend",
  keywords: [
    "aws arn parser",
    "arn format",
    "amazon resource name",
    "parse arn",
    "arn validator",
    "iam role arn",
    "s3 bucket arn",
    "lambda arn",
  ],
  aliases: ["arn"],
  runtime: "pure",
  input: z.object({
    arn: z
      .string()
      .describe("Amazon Resource Name")
      .meta({ widget: "text", placeholder: "arn:aws:iam::123456789012:role/service-role/lambda-exec" }),
  }),
  output: z.object({
    summary: z.string(),
    valid: z.boolean(),
    partition: z.string(),
    service: z.string(),
    region: z.string(),
    account: z.string(),
    resource: z.string(),
    resourceType: z.string(),
    resourceId: z.string(),
    details: z.array(z.object({ label: z.string(), value: z.string() })),
    reasons: z.array(z.string()),
    warnings: z.array(z.string()),
  }),
  primary: "arn",
  run({ arn: raw }) {
    const arn = raw.trim();
    if (!arn)
      throw new ToolError("empty_input", "Enter an ARN.", {
        hint: "ARNs look like arn:aws:service:region:account-id:resource, such as arn:aws:s3:::my-bucket.",
      });
    const parts = arn.split(":");
    if (parts[0] !== "arn" || parts.length < 6)
      throw new ToolError("parse_error", "That isn't an ARN: it needs at least 6 colon-separated parts starting with arn:.", {
        hint: "Format: arn:partition:service:region:account-id:resource. Empty parts stay as ::, as in arn:aws:s3:::bucket.",
      });
    const [, partition = "", service = "", region = "", account = ""] = parts;
    const resource = parts.slice(5).join(":");
    const reasons: string[] = [];
    const warnings: string[] = [];
    const wild = arn.includes("*") || arn.includes("?");
    if (!PARTITIONS[partition])
      reasons.push(`Unknown partition "${partition}". Use aws, aws-cn or aws-us-gov (or another AWS partition).`);
    if (!/^[a-z0-9-]+$/.test(service))
      reasons.push("The service must be lowercase letters, digits and hyphens, such as s3 or lambda.");
    if (region && !wild && !/^[a-z]{2}(-[a-z]+)+-\d{1,2}$/.test(region))
      reasons.push(`"${region}" isn't a region code like us-east-1 or ap-south-1.`);
    if (account && !wild && account !== "aws" && !/^\d{12}$/.test(account))
      reasons.push("The account ID must be 12 digits (keep leading zeros).");
    if (!resource) reasons.push("The resource part after the 5th colon is empty.");
    if (GLOBAL.has(service) && region && service !== "s3" && service !== "iam")
      warnings.push(`${service} is a global service; its ARNs usually have an empty region.`);
    if (!GLOBAL.has(service) && !region && service !== "sts")
      warnings.push(`${SERVICE_NAMES[service] ?? service} resources are regional; this ARN has no region.`);
    if (wild) warnings.push("Contains wildcards, so this is an ARN pattern for an IAM policy, not one resource.");

    const svc = serviceDetails(service, region, account, resource, partition);
    reasons.push(...svc.reasons);
    warnings.push(...svc.warnings);
    const details: Detail[] = [
      { label: "Partition", value: PARTITIONS[partition] ?? partition },
      { label: "Service", value: SERVICE_NAMES[service] ?? service },
      ...(region ? [{ label: "Region", value: region }] : []),
      ...(account ? [{ label: "Account", value: account === "aws" ? "aws (owned by AWS)" : account }] : []),
      ...svc.details,
    ];
    const valid = reasons.length === 0;
    const what = svc.type ? `${SERVICE_NAMES[service] ?? service} ${svc.type}` : (SERVICE_NAMES[service] ?? service);
    return {
      summary: valid ? `${what}: ${svc.id || resource}${region ? ` in ${region}` : ""}` : `Invalid ARN: ${reasons[0]}`,
      valid,
      partition,
      service,
      region,
      account,
      resource,
      resourceType: svc.type,
      resourceId: svc.id,
      details,
      reasons,
      warnings,
    };
  },
  examples: [
    {
      name: "IAM role with a path",
      input: { arn: "arn:aws:iam::123456789012:role/service-role/lambda-exec" },
      expect: {
        summary: "AWS IAM role: service-role/lambda-exec",
        valid: true,
        partition: "aws",
        service: "iam",
        region: "",
        account: "123456789012",
        resource: "role/service-role/lambda-exec",
        resourceType: "role",
        resourceId: "service-role/lambda-exec",
        details: [
          { label: "Partition", value: "AWS commercial regions" },
          { label: "Service", value: "AWS IAM" },
          { label: "Account", value: "123456789012" },
          { label: "Name", value: "lambda-exec" },
          { label: "Path", value: "/service-role/" },
        ],
        reasons: [],
        warnings: [],
      },
    },
    {
      name: "Lambda alias",
      input: { arn: "arn:aws:lambda:ap-south-1:123456789012:function:orders-api:live" },
      expect: (o: unknown) => {
        const out = o as { valid: boolean; region: string; details: { label: string; value: string }[] };
        return out.valid && out.region === "ap-south-1" && out.details.some((d) => d.value === "alias live");
      },
    },
    {
      name: "S3 object pattern from a policy",
      input: { arn: "arn:aws:s3:::my-app-uploads/users/*" },
      expect: (o: unknown) => {
        const out = o as { valid: boolean; resourceType: string; warnings: string[] };
        return out.valid && out.resourceType === "object" && out.warnings.some((w) => w.includes("wildcards"));
      },
    },
  ],
  related: ["iam-policy-explainer", "jwt-decoder", "cidr-calculator", "k8s-yaml-validator"],
  seo: {
    title: "AWS ARN Parser - split and validate any ARN",
    description:
      "Parse an AWS ARN into partition, service, region, account and resource, with details for S3, IAM, Lambda, SQS, DynamoDB, ECR and more. Runs in your browser.",
    intro:
      "Paste an Amazon Resource Name to see each part, what kind of resource it points to and the related identifiers, such as the S3 URI, SQS queue URL or ECR image URI. Nothing is sent to AWS.",
    body: `## ARN format

Every AWS resource has an Amazon Resource Name with six colon-separated parts:

\`arn:partition:service:region:account-id:resource\`

- **partition**: \`aws\` for commercial regions, \`aws-cn\` for China and \`aws-us-gov\` for GovCloud.
- **service**: the service namespace, such as \`s3\`, \`iam\`, \`lambda\` or \`dynamodb\`.
- **region**: such as \`us-east-1\` or \`ap-south-1\`. Empty for global services like IAM and S3 buckets.
- **account-id**: 12 digits, with leading zeros. Empty for S3 buckets; \`aws\` for AWS managed IAM policies.
- **resource**: service-specific, usually \`type/id\` or \`type:id\`, and it may itself contain colons and slashes.

Because the resource can contain colons, only the first five colons split the ARN. \`arn:aws:lambda:ap-south-1:123456789012:function:orders-api:live\` is function \`orders-api\`, alias \`live\`.

## Service-specific details

The tool explains the resource part for common services:

- **S3**: bucket and key, the \`s3://\` URI, and a bucket-name check.
- **IAM**: role, user and policy names and paths, account root principals and AWS managed policies.
- **STS assumed-role** session ARNs, with the underlying role ARN, which is what policies should reference.
- **Lambda**: function, version or alias qualifiers, and layers.
- **DynamoDB** tables, indexes and streams; **SQS** queues with their queue URL; **SNS** topics and subscriptions.
- **Secrets Manager** secrets, whose ARNs end in a random 6-character suffix that IAM policies must allow for.
- **CloudWatch Logs** groups and streams, **ECR** repositories with the image URI, **ECS** services, tasks and task definitions, and **API Gateway** execute-api ARNs.

Other services are split generically into resource type and ID.

## Common mistakes

Putting a region in an IAM ARN, dropping a leading zero from the account ID, and referencing an assumed-role session ARN in a trust policy are the usual culprits when a policy "should work" but doesn't. In IAM policies, wildcards are allowed in ARNs (\`arn:aws:s3:::bucket/*\`); the tool accepts them and says so.

## Privacy

Account IDs and resource names stay in your browser. The page makes no requests to AWS or anywhere else.`,
    faq: [
      {
        q: "Why do S3 bucket ARNs have no region or account?",
        a: "Bucket names are globally unique, so arn:aws:s3:::bucket-name identifies a bucket without them. S3 access points and Outposts ARNs do include a region and account.",
      },
      {
        q: "What is the ARN of an IAM role?",
        a: "arn:aws:iam::ACCOUNT_ID:role/ROLE_NAME, with the role's path between role/ and the name if it has one, such as role/service-role/my-role. IAM ARNs never include a region.",
      },
      {
        q: "Are AWS account IDs always 12 digits?",
        a: "Yes. Some start with zeros, and dropping them (for example when a spreadsheet treats the ID as a number) makes the ARN invalid.",
      },
    ],
  },
  since: "2026-12-08",
});
