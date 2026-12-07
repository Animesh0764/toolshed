import { z } from "zod";
import { defineTool } from "../../define";
import { ToolError } from "../../errors";
import { cjsInterop } from "../../lib/interop";
import { convert } from "./convert";

/** Quote port mappings, as the Compose docs recommend (YAML 1.1 reads some x:y values as base-60 numbers). */
function quotePorts(yaml: string, services: Record<string, Record<string, unknown>>): string {
  const ports = new Set(Object.values(services).flatMap((s) => (s.ports as string[] | undefined) ?? []));
  return yaml.replace(/^(\s+- )([0-9][0-9.:/a-z-]*)$/gm, (m, pre, v) => (ports.has(v) ? `${pre}"${v}"` : m));
}

export default defineTool({
  id: "docker-run-to-compose",
  name: "docker run to Compose",
  short: "Convert docker run commands into a docker-compose.yml with ports, volumes, env and more.",
  category: "backend",
  keywords: [
    "docker run to docker compose",
    "convert docker run to compose",
    "docker-compose generator",
    "composerize",
    "docker compose yaml from command",
    "docker run -p -v to compose",
  ],
  aliases: ["composerize", "docker2compose", "compose"],
  runtime: "pure",
  input: z.object({
    command: z.string().describe("One or more docker run commands").meta({
      widget: "code",
      lang: "shell",
      placeholder: "docker run -d --name web -p 8080:80 -v ./html:/usr/share/nginx/html:ro nginx:1.27",
    }),
  }),
  output: z.object({
    summary: z.string(),
    result: z.string().describe("docker-compose.yml"),
    services: z.number(),
    warnings: z.array(z.string()),
  }),
  primary: "command",
  async run({ command }) {
    if (!command.trim())
      throw new ToolError("empty_input", "Paste a docker run command.", { hint: "For example: docker run -d -p 8080:80 nginx" });
    const { shellWords } = await import("../../lib/shell");
    const { stringifySafe } = await import("../../lib/yaml-safe");
    const YAML = cjsInterop(await import("yaml"));
    const words = shellWords(command);
    const { services, volumes, networks, warnings } = convert(words);
    const doc: Record<string, unknown> = { services };
    if (volumes.length) doc.volumes = Object.fromEntries(volumes.map((v) => [v, {}]));
    if (networks.length) {
      doc.networks = Object.fromEntries(networks.map((n) => [n, { external: true }]));
      warnings.push(
        `Networks ${networks.join(", ")} are marked external (created with docker network create). Remove external: true to let compose create them.`,
      );
    }
    const envVars = /\$\{?[A-Za-z_]/.test(command);
    if (envVars)
      warnings.push(
        "$VARIABLES were kept as written; compose substitutes them from the shell or a .env file next to the compose file.",
      );
    const n = Object.keys(services).length;
    return {
      summary: `${n} service${n === 1 ? "" : "s"}: ${Object.keys(services).join(", ")}`,
      result: quotePorts(stringifySafe(YAML, doc, { trim: true }), services),
      services: n,
      warnings,
    };
  },
  examples: [
    {
      name: "Postgres with volume, env and healthcheck",
      input: {
        command:
          "docker run -d --name db --restart unless-stopped \\\n  -e POSTGRES_PASSWORD=secret -e POSTGRES_DB=app \\\n  -p 5432:5432 -v pgdata:/var/lib/postgresql/data \\\n  --health-cmd 'pg_isready -U postgres' --health-interval 10s \\\n  postgres:17",
      },
      expect: {
        summary: "1 service: db",
        result:
          'services:\n  db:\n    image: postgres:17\n    container_name: db\n    restart: unless-stopped\n    environment:\n      POSTGRES_PASSWORD: secret\n      POSTGRES_DB: app\n    ports:\n      - "5432:5432"\n    volumes:\n      - pgdata:/var/lib/postgresql/data\n    healthcheck:\n      test:\n        - CMD-SHELL\n        - pg_isready -U postgres\n      interval: 10s\nvolumes:\n  pgdata: {}',
        services: 1,
        warnings: [],
      },
    },
    {
      name: "Two services on a network",
      input: {
        command:
          "docker network create appnet\ndocker run -d --name redis --network appnet redis:7\ndocker run -d --name api --network appnet -p 3000:3000 -e REDIS_URL=redis://redis:6379 --env-file .env ghcr.io/acme/api:1.4 node server.js",
      },
      expect: (o: unknown) => {
        const out = o as { services: number; result: string };
        return (
          out.services === 2 &&
          out.result.includes("command:\n      - node\n      - server.js") &&
          out.result.includes("appnet:\n    external: true")
        );
      },
    },
  ],
  related: ["env-converter", "yaml-json", "cidr-calculator", "chmod-calculator"],
  seo: {
    title: "docker run to Compose — convert commands to YAML",
    description:
      "Convert docker run commands into a docker-compose.yml in your browser: ports, volumes, mounts, env, networks, healthchecks, limits and restart policy.",
    intro:
      "Paste one or more docker run commands and get the equivalent compose file. Shell quoting, line continuations and bundled flags are parsed properly, and anything without a compose equivalent is reported.",
    body: `## What this tool does

Long \`docker run\` commands are hard to read, review and repeat. Compose files describe the same containers declaratively, so they can be committed, diffed and started with one \`docker compose up\`. This tool parses each \`docker run\` (or \`docker container run\`, \`docker create\`, \`podman run\`) and writes a \`services:\` entry for it, using the container name as the service name when there is one.

## What's converted

- **Ports** (\`-p\`), **expose**, **volumes** (\`-v\`) and **mounts** (\`--mount\` to the long volume syntax), with named volumes declared at the top level
- **Environment** (\`-e\`, \`--env-file\`), **labels**, **working directory**, **user**, **entrypoint** and the command after the image
- **Networks** (\`--network\`; \`host\` and \`none\` become \`network_mode\`), **hostname**, **extra hosts**, **DNS**
- **Restart policy**, **healthcheck** flags, **memory** and **CPU** limits, **ulimits**, **shm size**, **devices**, **GPUs**, **capabilities**, **privileged**, **read-only**, **tmpfs**, **init**, **logging**, **platform**, **sysctls** and **security options**
- Interactive flags \`-i\` and \`-t\` as \`stdin_open\` and \`tty\`

Flags are read the way the shell would read them: quotes, escaped spaces, \`\\\` line continuations, bundled short flags like \`-dit\`, and \`--flag=value\`. Several commands separated by newlines or \`&&\` become several services.

## Things to check

The tool tells you when something doesn't translate: \`--rm\` (use \`docker compose run --rm\`), \`-P\`, deprecated \`--link\` (services on one compose network reach each other by name), and unknown flags. User-defined networks are marked \`external: true\` because they were created outside compose; remove that line to let compose manage them. Port mappings are quoted, which avoids a YAML 1.1 trap: unquoted \`22:22\` can be read as the base-60 number 1342.

The \`version:\` key is omitted because the Compose Specification made it obsolete.

## From the terminal

\`toolshed composerize "$(cat run.sh)" --raw > compose.yaml\` converts a saved script; paste several commands to get one file with a service each.

## Privacy

Commands often contain passwords in \`-e\` flags. Parsing happens in your browser and nothing is sent anywhere.`,
    faq: [
      {
        q: "How do I convert a docker run command to docker compose?",
        a: "Paste the command here. Each flag maps to a compose key: -p to ports, -v to volumes, -e to environment, --restart to restart, and so on. Save the output as compose.yaml and run docker compose up -d.",
      },
      {
        q: "Why are the ports quoted in the YAML?",
        a: "Some YAML parsers read unquoted values like 22:22 as base-60 numbers. Quoting port mappings is the safe convention recommended by the Compose documentation.",
      },
      {
        q: "Does it need the version key?",
        a: "No. The Compose Specification, used by Docker Compose v2, ignores the top-level version key, so the output leaves it out.",
      },
    ],
  },
  since: "2026-12-05",
});
