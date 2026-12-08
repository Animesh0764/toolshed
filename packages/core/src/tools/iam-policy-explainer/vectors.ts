/**
 * Evaluation cases taken from the AWS IAM documentation's own examples and rules.
 * Never change an expected decision to make a test pass: find the bug.
 */
import type { Decision } from "./evaluate";

export const VECTORS: { name: string; source: string; policy: unknown; action: string; resource: string; expected: Decision }[] =
  [
    {
      name: "Explicit deny overrides an allow",
      source: "https://docs.aws.amazon.com/IAM/latest/UserGuide/reference_policies_evaluation-logic.html",
      policy: {
        Version: "2012-10-17",
        Statement: [
          { Effect: "Allow", Action: "s3:*", Resource: "*" },
          { Effect: "Deny", Action: "s3:DeleteBucket", Resource: "*" },
        ],
      },
      action: "s3:DeleteBucket",
      resource: "arn:aws:s3:::example-bucket",
      expected: "explicitly denied",
    },
    {
      name: "No matching statement is an implicit deny",
      source: "https://docs.aws.amazon.com/IAM/latest/UserGuide/reference_policies_evaluation-logic.html",
      policy: {
        Version: "2012-10-17",
        Statement: [{ Effect: "Allow", Action: "s3:GetObject", Resource: "arn:aws:s3:::example-bucket/*" }],
      },
      action: "s3:PutObject",
      resource: "arn:aws:s3:::example-bucket/report.csv",
      expected: "implicitly denied",
    },
    {
      name: "Action names are case-insensitive",
      source: "https://docs.aws.amazon.com/IAM/latest/UserGuide/reference_policies_elements_action.html",
      policy: { Version: "2012-10-17", Statement: [{ Effect: "Allow", Action: "sqs:SendMessage", Resource: "*" }] },
      action: "SQS:sendmessage",
      resource: "arn:aws:sqs:us-east-1:123456789012:queue",
      expected: "allowed",
    },
    {
      name: "Wildcard in an action name (iam:*AccessKey*)",
      source: "https://docs.aws.amazon.com/IAM/latest/UserGuide/reference_policies_elements_action.html",
      policy: { Version: "2012-10-17", Statement: [{ Effect: "Allow", Action: "iam:*AccessKey*", Resource: "*" }] },
      action: "iam:UpdateAccessKey",
      resource: "arn:aws:iam::123456789012:user/asha",
      expected: "allowed",
    },
    {
      name: "Allow with NotAction allows everything except the listed service",
      source: "https://docs.aws.amazon.com/IAM/latest/UserGuide/reference_policies_elements_notaction.html",
      policy: { Version: "2012-10-17", Statement: [{ Effect: "Allow", NotAction: "iam:*", Resource: "*" }] },
      action: "s3:ListBucket",
      resource: "arn:aws:s3:::example-bucket",
      expected: "allowed",
    },
    {
      name: "Allow with NotAction doesn't allow the excluded actions",
      source: "https://docs.aws.amazon.com/IAM/latest/UserGuide/reference_policies_elements_notaction.html",
      policy: { Version: "2012-10-17", Statement: [{ Effect: "Allow", NotAction: "iam:*", Resource: "*" }] },
      action: "iam:CreateUser",
      resource: "arn:aws:iam::123456789012:user/new",
      expected: "implicitly denied",
    },
    {
      name: "Deny with NotAction and a condition is conditional (deny everything except IAM without MFA)",
      source: "https://docs.aws.amazon.com/IAM/latest/UserGuide/reference_policies_elements_notaction.html",
      policy: {
        Version: "2012-10-17",
        Statement: [
          { Effect: "Allow", Action: "*", Resource: "*" },
          {
            Effect: "Deny",
            NotAction: "iam:*",
            Resource: "*",
            Condition: { BoolIfExists: { "aws:MultiFactorAuthPresent": "false" } },
          },
        ],
      },
      action: "ec2:RunInstances",
      resource: "*",
      expected: "depends on conditions",
    },
    {
      name: "bucket/* matches objects but not the bucket itself",
      source: "https://docs.aws.amazon.com/AmazonS3/latest/userguide/s3-arn-format.html",
      policy: {
        Version: "2012-10-17",
        Statement: [{ Effect: "Allow", Action: "s3:ListBucket", Resource: "arn:aws:s3:::example-bucket/*" }],
      },
      action: "s3:ListBucket",
      resource: "arn:aws:s3:::example-bucket",
      expected: "implicitly denied",
    },
    {
      name: "* in a resource ARN spans slashes",
      source: "https://docs.aws.amazon.com/IAM/latest/UserGuide/reference_policies_elements_resource.html",
      policy: {
        Version: "2012-10-17",
        Statement: [{ Effect: "Allow", Action: "s3:GetObject", Resource: "arn:aws:s3:::example-bucket/*" }],
      },
      action: "s3:GetObject",
      resource: "arn:aws:s3:::example-bucket/2026/12/report.csv",
      expected: "allowed",
    },
    {
      name: "Resource ARNs are case-sensitive",
      source: "https://docs.aws.amazon.com/IAM/latest/UserGuide/reference_policies_elements_resource.html",
      policy: {
        Version: "2012-10-17",
        Statement: [{ Effect: "Allow", Action: "s3:GetObject", Resource: "arn:aws:s3:::example-bucket/Reports/*" }],
      },
      action: "s3:GetObject",
      resource: "arn:aws:s3:::example-bucket/reports/q4.csv",
      expected: "implicitly denied",
    },
    {
      name: "Deny with NotResource denies everything outside the listed resources",
      source: "https://docs.aws.amazon.com/IAM/latest/UserGuide/reference_policies_elements_notresource.html",
      policy: {
        Version: "2012-10-17",
        Statement: [
          { Effect: "Allow", Action: "s3:*", Resource: "*" },
          { Effect: "Deny", Action: "s3:*", NotResource: ["arn:aws:s3:::HRBucket/Payroll", "arn:aws:s3:::HRBucket/Payroll/*"] },
        ],
      },
      action: "s3:GetObject",
      resource: "arn:aws:s3:::OtherBucket/file.txt",
      expected: "explicitly denied",
    },
  ];
