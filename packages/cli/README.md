# toolshed-cli

Deterministic developer tools in your terminal: JWT decoding and verification, cron explanation, JSON formatting and diffing, webhook signatures, hashes, base64, YAML, CIDR, chmod and more. Same tools, same output as the Toolshed website and MCP server. Nothing is sent over the network except by the few tools whose job is a network lookup.

```sh
npx toolshed-cli list                                   # every tool
npx toolshed-cli jwt "$TOKEN" --key "$JWT_SECRET"       # exit code 1 if the signature is invalid
cat payload.json | npx toolshed-cli json - --sort-keys --raw
npx toolshed-cli cron "0 9 * * 1-5" --schedule-timezone Asia/Kolkata --json
```

Installed globally (`npm i -g toolshed-cli`), the command is `toolshed`. Every tool takes `--help`; `--json` prints the full structured output.

Requires Node.js 20 or later. MIT licensed.
