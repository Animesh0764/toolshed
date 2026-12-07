import { z } from "zod";
import { defineTool } from "../../define";
import { ToolError } from "../../errors";
import { bytesToBase64 } from "../../lib/base64url";
import { envQuote, parseEnv } from "../../lib/dotenv";
import { cjsInterop } from "../../lib/interop";
import { shQuote } from "../../lib/shell";
import { stringifySafe } from "../../lib/yaml-safe";

const TARGETS = [
  "json",
  "dotenv",
  "k8s-secret",
  "k8s-configmap",
  "docker-run",
  "compose",
  "shell-export",
  "github-actions",
] as const;

/** Accept a Kubernetes Secret/ConfigMap, a compose `environment:` block, or docker -e flags too. */
async function readAny(text: string): Promise<{ env: Map<string, string>; from: string; warnings: string[] }> {
  const t = text.trim();
  if (/^(apiVersion|kind):/m.test(t) && /^kind:\s*(Secret|ConfigMap)\b/m.test(t)) {
    const YAML = cjsInterop(await import("yaml"));
    const doc = YAML.parse(t) as { kind: string; data?: Record<string, string>; stringData?: Record<string, string> };
    const env = new Map<string, string>();
    for (const [k, v] of Object.entries(doc.data ?? {})) {
      if (doc.kind === "Secret") {
        try {
          env.set(k, new TextDecoder("utf-8", { fatal: true }).decode(Uint8Array.from(atob(String(v)), (c) => c.charCodeAt(0))));
        } catch {
          throw new ToolError("parse_error", `Secret key ${k} isn't valid base64-encoded UTF-8.`, {
            hint: "Secret data values must be base64. Use stringData for plain text.",
          });
        }
      } else env.set(k, String(v));
    }
    for (const [k, v] of Object.entries(doc.stringData ?? {})) env.set(k, String(v));
    return { env, from: `Kubernetes ${doc.kind}`, warnings: [] };
  }
  if (/^\s*(docker|podman)\s/.test(t) || /^\s*(-e|--env)[\s=]/.test(t)) {
    const { shellWords } = await import("../../lib/shell");
    const env = new Map<string, string>();
    const warnings: string[] = [];
    for (const words of shellWords(t))
      for (let i = 0; i < words.length; i++) {
        const w = words[i] as string;
        let pair: string | undefined;
        if (w === "-e" || w === "--env") pair = words[++i];
        else if (w.startsWith("--env=")) pair = w.slice(6);
        else if (/^-e./.test(w)) pair = w.slice(2);
        if (pair === undefined) continue;
        const eq = pair.indexOf("=");
        if (eq > 0) env.set(pair.slice(0, eq), pair.slice(eq + 1));
        else warnings.push(`-e ${pair} passes the value from the host environment, which isn't known here.`);
      }
    return { env, from: "docker -e flags", warnings };
  }
  const p = parseEnv(text);
  return { env: p.map, from: t.startsWith("{") ? "JSON" : ".env", warnings: p.warnings };
}

export default defineTool({
  id: "env-converter",
  name: ".env Converter",
  short: "Convert .env files to JSON, Kubernetes Secrets/ConfigMaps, docker -e, compose and back.",
  category: "backend",
  keywords: [
    "env to json",
    "env to kubernetes secret",
    "dotenv to configmap",
    "env file to docker run",
    "json to env",
    "docker compose environment",
    "kubectl create secret from env",
  ],
  aliases: ["env", "dotenv", "env2json"],
  runtime: "pure",
  sensitive: true,
  input: z.object({
    text: z
      .string()
      .describe(".env, JSON, Kubernetes Secret/ConfigMap or docker -e flags")
      .meta({ widget: "code", lang: "dotenv", placeholder: "DATABASE_URL=postgres://localhost/app\nPORT=8080" }),
    target: z.enum(TARGETS).default("k8s-secret").describe("Convert to"),
    name: z
      .string()
      .regex(/^[a-z0-9]([-a-z0-9.]*[a-z0-9])?$/, "Use a DNS-1123 name: lowercase letters, digits, - and .")
      .default("app-env")
      .describe("Kubernetes resource name")
      .meta({ widget: "text", showWhen: { target: ["k8s-secret", "k8s-configmap"] } }),
    namespace: z
      .string()
      .default("")
      .describe("Kubernetes namespace (optional)")
      .meta({ widget: "text", showWhen: { target: ["k8s-secret", "k8s-configmap"] } }),
    image: z
      .string()
      .default("app:latest")
      .describe("Image for docker run")
      .meta({ widget: "text", showWhen: { target: ["docker-run"] } }),
  }),
  output: z.object({
    summary: z.string(),
    result: z.string(),
    variables: z.number(),
    warnings: z.array(z.string()),
  }),
  primary: "text",
  async run({ text, target, name, namespace, image }) {
    if (!text.trim())
      throw new ToolError("empty_input", "Input is empty.", {
        hint: "Paste a .env file, a JSON object, a Kubernetes Secret or docker -e flags.",
      });
    const { env, from, warnings } = await readAny(text);
    const entries = [...env];
    const YAML =
      target === "k8s-secret" || target === "k8s-configmap" || target === "compose" || target === "github-actions"
        ? cjsInterop(await import("yaml"))
        : undefined;
    const yaml = (v: unknown) => stringifySafe(YAML as typeof import("yaml"), v, { trim: true });
    const meta = { name, ...(namespace ? { namespace } : {}) };
    let result: string;
    switch (target) {
      case "json":
        result = JSON.stringify(Object.fromEntries(entries), null, 2);
        break;
      case "dotenv":
        result = entries.map(([k, v]) => `${k}=${envQuote(v)}`).join("\n");
        break;
      case "k8s-secret":
        result = yaml({
          apiVersion: "v1",
          kind: "Secret",
          metadata: meta,
          type: "Opaque",
          data: Object.fromEntries(entries.map(([k, v]) => [k, bytesToBase64(new TextEncoder().encode(v))])),
        });
        warnings.push(
          "Kubernetes Secret data is base64-encoded, not encrypted. Don't commit this file; use Sealed Secrets, SOPS or an external secret store.",
        );
        break;
      case "k8s-configmap":
        result = yaml({ apiVersion: "v1", kind: "ConfigMap", metadata: meta, data: Object.fromEntries(entries) });
        if (entries.some(([k]) => /secret|password|token|key|dsn|credential/i.test(k)))
          warnings.push(
            "Some keys look like secrets. ConfigMaps are readable by anyone who can read the namespace; use a Secret for those.",
          );
        break;
      case "docker-run":
        result = `docker run --rm \\\n${entries.map(([k, v]) => `  -e ${shQuote(`${k}=${v}`)} \\\n`).join("")}  ${image}`;
        warnings.push(
          "Values passed with -e are visible in `docker inspect` and the process list. Prefer --env-file for secrets.",
        );
        break;
      case "compose":
        result = yaml({ services: { app: { environment: Object.fromEntries(entries) } } });
        break;
      case "shell-export":
        result = entries.map(([k, v]) => `export ${k}=${shQuote(v)}`).join("\n");
        break;
      case "github-actions":
        result = yaml({ env: Object.fromEntries(entries) });
        warnings.push(
          // biome-ignore lint/suspicious/noTemplateCurlyInString: GitHub Actions expression syntax, not a JS template
          "For secrets, store them as repository or environment secrets and reference ${{ secrets.NAME }} instead of committing values.",
        );
        break;
    }
    for (const [k] of entries)
      if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(k))
        warnings.push(`${k} isn't a valid shell variable name; some targets may reject it.`);
    return {
      summary: `${entries.length} variable${entries.length === 1 ? "" : "s"} from ${from} → ${target}`,
      result,
      variables: entries.length,
      warnings,
    };
  },
  examples: [
    {
      name: ".env to Kubernetes Secret",
      input: {
        text: '# app\nDATABASE_URL=postgres://app:s3cr3t@db:5432/app\nPORT=8080\nGREETING="Hello, world"\n',
        name: "api-env",
        namespace: "prod",
      },
      expect: {
        summary: "3 variables from .env → k8s-secret",
        result:
          "apiVersion: v1\nkind: Secret\nmetadata:\n  name: api-env\n  namespace: prod\ntype: Opaque\ndata:\n  DATABASE_URL: cG9zdGdyZXM6Ly9hcHA6czNjcjN0QGRiOjU0MzIvYXBw\n  PORT: ODA4MA==\n  GREETING: SGVsbG8sIHdvcmxk",
        variables: 3,
        warnings: [
          "Kubernetes Secret data is base64-encoded, not encrypted. Don't commit this file; use Sealed Secrets, SOPS or an external secret store.",
        ],
      },
    },
    {
      name: "JSON to .env",
      input: { text: '{"NODE_ENV":"production","MOTD":"Line 1\\nLine 2","EMPTY":"","QUOTE":"say \\"hi\\""}', target: "dotenv" },
      expect: {
        summary: "4 variables from JSON → dotenv",
        result: 'NODE_ENV=production\nMOTD="Line 1\\nLine 2"\nEMPTY=\nQUOTE="say \\"hi\\""',
        variables: 4,
        warnings: [],
      },
    },
    {
      name: ".env to docker run",
      input: { text: "PORT=8080\nGREETING=it's ok\n", target: "docker-run", image: "ghcr.io/acme/api:1.4" },
      expect: (o: unknown) =>
        (o as { result: string }).result ===
        "docker run --rm \\\n  -e PORT=8080 \\\n  -e 'GREETING=it'\\''s ok' \\\n  ghcr.io/acme/api:1.4",
    },
  ],
  related: ["env-diff", "yaml-json", "docker-run-to-compose", "base64"],
  seo: {
    title: ".env Converter — to JSON, Kubernetes Secret, docker",
    description:
      "Convert .env files to JSON, Kubernetes Secrets and ConfigMaps, docker run -e flags, compose environment blocks, shell exports or GitHub Actions env, and back.",
    intro:
      "Paste a .env file and convert it to the format your deployment needs, or paste a Kubernetes Secret, ConfigMap, JSON object or docker -e flags to get a .env back. Values never leave your browser.",
    body: `## What this tool does

The same set of environment variables shows up in many formats as an app moves from a laptop to production. This tool reads any of them and writes any other:

- **.env** files, parsed with \`dotenv\` rules (quotes, \`\\n\` escapes, multi-line values, comments, \`export\`)
- **JSON** objects
- **Kubernetes Secret** manifests, with \`data\` values base64-encoded as Kubernetes requires (and decoded when reading one back, including \`stringData\`)
- **Kubernetes ConfigMap** manifests
- **docker run** commands with one \`-e\` per variable, safely shell-quoted
- **docker compose** \`environment:\` blocks
- **shell** \`export\` lines
- **GitHub Actions** \`env:\` blocks

## Quoting done right

Each target has its own escaping rules, and getting them wrong silently changes values. Shell output uses single quotes with \`'\\''\` for embedded quotes, so \`$\`, backticks and spaces survive. \`.env\` output quotes only values that need it and escapes newlines and double quotes. YAML output quotes strings such as \`no\`, \`on\`, \`0755\` and \`true\` that YAML 1.1 parsers (including the one in many Kubernetes and compose tools) would otherwise turn into booleans and numbers, which is the classic way a ConfigMap breaks: environment variables must be strings.

## Kubernetes notes

Secret values are base64-encoded, which is **encoding, not encryption**: anyone who can read the manifest can read the values. Don't commit generated Secrets; use Sealed Secrets, SOPS or an external secrets operator. The equivalent \`kubectl\` command is \`kubectl create secret generic api-env --from-env-file=.env\`. The tool warns when a ConfigMap contains keys that look like secrets.

## Docker notes

Variables passed with \`-e\` are visible in \`docker inspect\` and in process listings on the host. For secrets, \`--env-file .env\` or Docker secrets are safer; the tool reminds you.

## Reading formats back

Paste a Secret, a ConfigMap, a JSON object or a \`docker run\` command and the tool extracts the variables, so you can turn a production manifest back into a local \`.env\` file or compare it with \`.env Diff\`. Flags like \`-e NAME\` without a value pass the variable from the host and are reported, since their value isn't in the command.

## Privacy

Conversion runs entirely in your browser. Inputs aren't saved, and share links are disabled for this tool because \`.env\` files usually contain credentials.`,
    faq: [
      {
        q: "How do I create a Kubernetes Secret from a .env file?",
        a: "Paste the .env and choose k8s-secret. The tool writes a Secret manifest with base64-encoded data. Equivalent command: kubectl create secret generic NAME --from-env-file=.env.",
      },
      {
        q: "Is base64 in a Kubernetes Secret secure?",
        a: "No. Base64 is an encoding anyone can reverse. Secrets are protected by RBAC and optional encryption at rest in etcd, not by the base64. Don't commit Secret manifests to git.",
      },
      {
        q: "Can I convert a Kubernetes Secret back to a .env file?",
        a: "Yes. Paste the Secret YAML and choose dotenv. data values are base64-decoded and stringData values are used as they are.",
      },
    ],
  },
  since: "2026-12-05",
});
