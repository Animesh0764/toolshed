/**
 * External test vectors, copied verbatim from the cited source.
 * Each one was also re-derived with node:crypto, which is independent of the WebCrypto code under test.
 * Never change an expected value to make a test pass: find the bug.
 */
export interface WebhookVector {
  name: string;
  source: string;
  provider: "github" | "slack" | "standard";
  body: string;
  headers: string;
  secret: string;
}

export const SLACK_DOCS_BODY =
  "token=xyzz0WbapA4vBCDEFasx0q6G&team_id=T1DC2JH3J&team_domain=testteamnow&channel_id=G8PSS9T3V&channel_name=foobar&user_id=U2CERLKJA&user_name=roadrunner&command=%2Fwebhook-collect&text=&response_url=https%3A%2F%2Fhooks.slack.com%2Fcommands%2FT1DC2JH3J%2F397700885554%2F96rGlfmibIGlgcZRskXaIFfN&trigger_id=398738663015.47445629121.803a0bc887a14d10d2c447fce8b6703c";

export const VECTORS: WebhookVector[] = [
  {
    name: "GitHub docs: Testing the webhook payload validation",
    source: "https://docs.github.com/en/webhooks/using-webhooks/validating-webhook-deliveries",
    provider: "github",
    body: "Hello, World!",
    headers: "X-Hub-Signature-256: sha256=757107ea0eb2509fc211221cce984b8a37570b6d7586c22c46f4379c8b043e17",
    secret: "It's a Secret to Everybody",
  },
  {
    name: "Slack docs: Verifying requests from Slack (worked example)",
    source: "https://docs.slack.dev/authentication/verifying-requests-from-slack",
    provider: "slack",
    body: SLACK_DOCS_BODY,
    headers:
      "X-Slack-Request-Timestamp: 1531420618\nX-Slack-Signature: v0=a2114d57b48eac39b9ad189dd8316235a7b4a8d21a10bd27519666489c69b503",
    secret: "8f742231b10e8888abcd99yyyzzz85a5",
  },
  {
    name: "Standard Webhooks / Svix library test vector",
    source: "https://github.com/svix/svix-webhooks",
    provider: "standard",
    body: '{"test": 2432232314}',
    headers:
      "webhook-id: msg_p5jXN8AQM9LWM0D4loKWxJek\nwebhook-timestamp: 1614265330\nwebhook-signature: v1,g0hM9SsE+OTPJTGt/tmIKtSyZlE3uFJELVlNIOLJ1OE=",
    secret: "whsec_MfKQ9r8GKYqrTwjUPD8ILPZIo2LaLaSw",
  },
];
