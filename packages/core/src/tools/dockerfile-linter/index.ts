import { z } from "zod";
import { defineTool } from "../../define";
import { ToolError } from "../../errors";

type Severity = "error" | "warning" | "info";
interface Finding {
  line: number;
  severity: Severity;
  rule: string;
  message: string;
}
interface Instr {
  line: number;
  op: string;
  args: string;
}

/** Join continuation lines; skip comments, parser directives and heredoc bodies. */
function parse(text: string): Instr[] {
  const out: Instr[] = [];
  const lines = text.replace(/\r\n/g, "\n").split("\n");
  let esc = "\\";
  const dir = /^#\s*escape\s*=\s*(\S)/i.exec(lines[0] ?? "");
  if (dir) esc = dir[1] as string;
  for (let i = 0; i < lines.length; i++) {
    const raw = lines[i] as string;
    if (!raw.trim() || raw.trim().startsWith("#")) continue;
    const start = i;
    let cont = raw.trimEnd().endsWith(esc);
    let full = cont ? raw.trimEnd().slice(0, -1) : raw;
    while (cont && i + 1 < lines.length) {
      i++;
      const next = (lines[i] as string).trim();
      // Comment and blank lines inside a continuation are skipped, as BuildKit does.
      if (!next || next.startsWith("#")) continue;
      cont = next.endsWith(esc);
      full += ` ${cont ? next.slice(0, -1).trimEnd() : next}`;
    }
    const m = /^\s*(\w+)\s*(.*)$/.exec(full);
    if (!m) continue;
    const op = (m[1] as string).toUpperCase();
    const args = (m[2] as string).trim();
    out.push({ line: start + 1, op, args });
    const heredoc = /<<-?\s*["']?(\w+)["']?/.exec(args);
    if (heredoc && (op === "RUN" || op === "COPY")) {
      const end = heredoc[1] as string;
      while (i + 1 < lines.length && (lines[i + 1] as string).trim() !== end) i++;
      i++;
    }
  }
  return out;
}

const KNOWN = new Set([
  "FROM",
  "RUN",
  "CMD",
  "LABEL",
  "MAINTAINER",
  "EXPOSE",
  "ENV",
  "ADD",
  "COPY",
  "ENTRYPOINT",
  "VOLUME",
  "USER",
  "WORKDIR",
  "ARG",
  "ONBUILD",
  "STOPSIGNAL",
  "HEALTHCHECK",
  "SHELL",
]);
const SECRETISH = /(PASSWORD|PASSWD|SECRET|TOKEN|API_?KEY|PRIVATE_?KEY|ACCESS_?KEY|CREDENTIALS)/i;

export function lint(text: string): { findings: Finding[]; stages: number; baseImages: string[] } {
  const ins = parse(text);
  const f: Finding[] = [];
  const add = (line: number, severity: Severity, rule: string, message: string) => f.push({ line, severity, rule, message });
  const stageNames = new Set<string>();
  const baseImages: string[] = [];
  let stages = 0;
  let lastUser: Instr | undefined;
  const cmds: Instr[] = [];
  const entrypoints: Instr[] = [];
  let copiedAll: Instr | undefined;
  const firstNonArg = ins.find((x) => x.op !== "ARG");
  if (ins.length && firstNonArg?.op !== "FROM")
    add(firstNonArg?.line ?? 1, "error", "from-first", "A Dockerfile must start with FROM (only ARG may come before it).");

  ins.forEach((x, idx) => {
    if (!KNOWN.has(x.op)) add(x.line, "error", "unknown-instruction", `Unknown instruction "${x.op}".`);
    switch (x.op) {
      case "FROM": {
        stages++;
        lastUser = undefined;
        copiedAll = undefined;
        const parts = x.args.split(/\s+/).filter((p) => !p.startsWith("--"));
        const image = parts[0] ?? "";
        const asIdx = parts.findIndex((p) => p.toLowerCase() === "as");
        if (asIdx > 0 && parts[asIdx + 1]) stageNames.add((parts[asIdx + 1] as string).toLowerCase());
        baseImages.push(image);
        if (stageNames.has(image.toLowerCase()) || image === "scratch" || image.includes("$")) break;
        if (image.includes("@sha256:")) break;
        const tag = /:([^/]+)$/.exec(image)?.[1];
        if (!tag)
          add(
            x.line,
            "warning",
            "pin-base-image",
            `"${image}" has no tag, so it means :latest and changes under you. Pin a version, such as ${image}:<version>.`,
          );
        else if (tag === "latest")
          add(x.line, "warning", "pin-base-image", `"${image}" uses :latest. Pin a version so builds are reproducible.`);
        break;
      }
      case "RUN": {
        const a = x.args;
        if (/\bapt-get\s+update\b/.test(a) && !/\bapt-get\s+(?:-\S+\s+)*install\b/.test(a))
          add(
            x.line,
            "error",
            "apt-update-alone",
            "apt-get update in its own RUN is cached separately, so later installs can use stale package lists. Combine: RUN apt-get update && apt-get install -y …",
          );
        if (/\bapt-get\s+(?:-\S+\s+)*install\b/.test(a)) {
          if (!/\s-y\b|--yes\b|-qq?y|--assume-yes/.test(a))
            add(x.line, "error", "apt-install-yes", "apt-get install needs -y, or the build stops at the confirmation prompt.");
          if (!/--no-install-recommends/.test(a))
            add(
              x.line,
              "info",
              "apt-no-recommends",
              "Add --no-install-recommends to skip optional packages and shrink the image.",
            );
          if (!/rm\s+-rf\s+\/var\/lib\/apt\/lists/.test(a))
            add(
              x.line,
              "warning",
              "apt-clean-lists",
              "Remove the apt lists in the same RUN (&& rm -rf /var/lib/apt/lists/*) or they stay in the layer.",
            );
        }
        if (/\bapt(-get)?\s+(dist-)?upgrade\b/.test(a))
          add(
            x.line,
            "warning",
            "no-upgrade",
            "Avoid apt-get upgrade in images; use a newer base image instead so builds stay reproducible.",
          );
        if (/\bapk\s+add\b/.test(a) && !/--no-cache/.test(a))
          add(x.line, "warning", "apk-no-cache", "Use apk add --no-cache so the package index isn't stored in the layer.");
        if (/\bpip3?\s+install\b/.test(a) && !/--no-cache-dir/.test(a) && !/-r\s+\S+.*--no-cache-dir/.test(a))
          add(x.line, "info", "pip-no-cache", "Add --no-cache-dir to pip install to keep the cache out of the image.");
        if (/\bnpm\s+install\b/.test(a) && !/\bnpm\s+install\s+-g\b/.test(a))
          add(x.line, "info", "npm-ci", "Use npm ci for reproducible installs from package-lock.json.");
        if (/(^|&&|;|\|\|)\s*cd\s+\S/.test(a))
          add(x.line, "warning", "use-workdir", "Use WORKDIR instead of cd: cd only lasts for this RUN and is easy to misread.");
        if (/(^|&&|;|\s)sudo\s/.test(a))
          add(
            x.line,
            "warning",
            "no-sudo",
            "Don't use sudo in a Dockerfile; RUN already runs as the current USER. Switch with USER instead.",
          );
        if (/\b(curl|wget)\b[^|]*\|\s*(ba|z|da)?sh\b/.test(a))
          add(
            x.line,
            "warning",
            "curl-pipe-shell",
            "Piping a download into a shell runs unverified code, and a failed download is hidden. Download, verify a checksum, then run.",
          );
        else if (
          /\|/.test(a.replace(/\|\|/g, "")) &&
          !/pipefail/.test(a) &&
          !ins.slice(0, idx).some((p) => p.op === "SHELL" && /pipefail/.test(p.args))
        )
          add(
            x.line,
            "info",
            "pipefail",
            'This RUN uses a pipe; without set -o pipefail (or SHELL ["/bin/bash", "-o", "pipefail", "-c"]) a failure before the last command is ignored.',
          );
        if (
          copiedAll &&
          /\b(npm (ci|install)|yarn( install)?|pnpm install|pip3? install -r|bundle install|go mod download|composer install)\b/.test(
            a,
          )
        )
          add(
            copiedAll.line,
            "warning",
            "copy-order",
            "COPY . . comes before installing dependencies, so any source change reinstalls everything. Copy the manifest (package.json, requirements.txt …) first, install, then copy the rest.",
          );
        break;
      }
      case "ADD":
        if (!/https?:\/\//.test(x.args) && !/\.(tar|tgz|tar\.gz|tar\.bz2|tar\.xz)\b/.test(x.args))
          add(
            x.line,
            "warning",
            "copy-not-add",
            "Use COPY for local files. ADD also unpacks archives and fetches URLs, which can surprise you.",
          );
        break;
      case "COPY":
        if (/^(--\S+\s+)*\.\s+\S+$/.test(x.args) && !/--from/.test(x.args)) copiedAll = x;
        break;
      case "USER":
        lastUser = x;
        break;
      case "WORKDIR":
        if (!x.args.startsWith("/") && !x.args.startsWith("$") && !/^[A-Za-z]:/.test(x.args))
          add(x.line, "warning", "absolute-workdir", "Use an absolute path for WORKDIR.");
        break;
      case "MAINTAINER":
        add(
          x.line,
          "warning",
          "maintainer-deprecated",
          'MAINTAINER is deprecated. Use LABEL org.opencontainers.image.authors="…".',
        );
        break;
      case "CMD":
        cmds.push(x);
        if (!x.args.startsWith("["))
          add(
            x.line,
            "info",
            "exec-form",
            'Use the JSON exec form, CMD ["node", "server.js"], so the process gets signals like SIGTERM directly and shuts down cleanly.',
          );
        break;
      case "ENTRYPOINT":
        entrypoints.push(x);
        if (!x.args.startsWith("["))
          add(
            x.line,
            "warning",
            "exec-form",
            "Shell-form ENTRYPOINT runs under /bin/sh -c, which doesn't forward SIGTERM, and ignores CMD. Use the JSON exec form.",
          );
        break;
      case "EXPOSE":
        for (const p of x.args.split(/\s+/)) {
          const n = Number(p.split("/")[0]?.split("-")[0]);
          if (!p.startsWith("$") && !(n >= 1 && n <= 65535)) add(x.line, "error", "valid-port", `"${p}" isn't a valid port.`);
        }
        break;
      case "ENV":
      case "ARG": {
        const names = x.args.match(/(^|\s)([A-Za-z_][A-Za-z0-9_]*)(?==|\s|$)/g) ?? [];
        for (const n of names.map((s) => s.trim())) {
          if (SECRETISH.test(n))
            add(
              x.line,
              x.op === "ENV" ? "error" : "warning",
              "no-secrets",
              `${x.op} ${n} looks like a secret. ${x.op} values are saved in the image${x.op === "ARG" ? " history" : ""} and visible with docker history/inspect. Use RUN --mount=type=secret instead.`,
            );
        }
        break;
      }
    }
  });
  if (cmds.length > 1)
    for (const c of cmds.slice(0, -1))
      add(c.line, "warning", "single-cmd", "Only the last CMD takes effect; this one is ignored.");
  if (entrypoints.length > 1)
    for (const c of entrypoints.slice(0, -1))
      add(c.line, "warning", "single-entrypoint", "Only the last ENTRYPOINT takes effect; this one is ignored.");
  const finalUser = lastUser?.args.split(":")[0];
  const lastFrom = [...ins].reverse().find((x) => x.op === "FROM");
  if (ins.length && lastFrom && !/scratch|distroless|chainguard/.test(lastFrom.args)) {
    if (!lastUser)
      add(
        lastFrom.line,
        "warning",
        "non-root",
        "The final stage has no USER, so the container runs as root. Create a user and switch to it: USER app (or USER 1000).",
      );
    else if (finalUser === "root" || finalUser === "0")
      add(lastUser.line, "warning", "non-root", "The container runs as root. Switch to an unprivileged user at the end.");
  }
  f.sort((a, b) => a.line - b.line);
  return { findings: f, stages, baseImages };
}

export default defineTool({
  id: "dockerfile-linter",
  name: "Dockerfile Linter",
  short: "Check a Dockerfile for common mistakes: unpinned images, root user, apt caches, secrets.",
  category: "backend",
  keywords: [
    "dockerfile linter",
    "hadolint",
    "dockerfile best practices",
    "docker lint",
    "dockerfile checker",
    "container security",
    "docker image size",
    "non-root container",
  ],
  aliases: ["dockerfile", "docker-lint"],
  runtime: "pure",
  input: z.object({
    dockerfile: z
      .string()
      .describe("Dockerfile contents")
      .meta({ widget: "code", lang: "dockerfile", placeholder: "FROM node:latest\nCOPY . .\nRUN npm install\nCMD npm start" }),
  }),
  output: z.object({
    summary: z.string(),
    valid: z.boolean().describe("No errors (warnings and tips allowed)"),
    findings: z.array(
      z.object({ line: z.number().int(), severity: z.enum(["error", "warning", "info"]), rule: z.string(), message: z.string() }),
    ),
    stages: z.number().int(),
    baseImages: z.array(z.string()),
  }),
  primary: "dockerfile",
  run({ dockerfile }) {
    if (!dockerfile.trim())
      throw new ToolError("empty_input", "Input is empty.", { hint: "Paste the contents of your Dockerfile." });
    const { findings, stages, baseImages } = lint(dockerfile);
    const count = (s: Severity) => findings.filter((x) => x.severity === s).length;
    const e = count("error");
    const w = count("warning");
    const i = count("info");
    return {
      summary: findings.length
        ? `${e} error${e === 1 ? "" : "s"}, ${w} warning${w === 1 ? "" : "s"}, ${i} tip${i === 1 ? "" : "s"} · ${stages} stage${stages === 1 ? "" : "s"}`
        : `No problems found · ${stages} stage${stages === 1 ? "" : "s"}`,
      valid: e === 0,
      findings,
      stages,
      baseImages,
    };
  },
  examples: [
    {
      name: "A typical first Dockerfile",
      input: {
        dockerfile:
          "FROM node:latest\nWORKDIR /app\nCOPY . .\nRUN apt-get update\nRUN apt-get install curl\nRUN npm install\nENV API_TOKEN=changeme\nEXPOSE 3000\nCMD npm start",
      },
      expect: (o: unknown) => {
        const rules = (o as { findings: { rule: string }[] }).findings.map((x) => x.rule);
        return [
          "pin-base-image",
          "copy-order",
          "apt-update-alone",
          "apt-install-yes",
          "no-secrets",
          "exec-form",
          "non-root",
        ].every((r) => rules.includes(r));
      },
    },
    {
      name: "A clean multi-stage build",
      input: {
        dockerfile:
          'FROM node:22.12-slim AS build\nWORKDIR /app\nCOPY package.json package-lock.json ./\nRUN npm ci\nCOPY . .\nRUN npm run build\n\nFROM node:22.12-slim\nWORKDIR /app\nCOPY --from=build /app/dist ./dist\nUSER node\nEXPOSE 3000\nCMD ["node", "dist/server.js"]',
      },
      expect: {
        summary: "No problems found · 2 stages",
        valid: true,
        findings: [],
        stages: 2,
        baseImages: ["node:22.12-slim", "node:22.12-slim"],
      },
    },
  ],
  related: ["docker-run-to-compose", "k8s-yaml-validator", "env-converter", "gitignore-generator"],
  seo: {
    title: "Dockerfile Linter - check for common mistakes",
    description:
      "Lint a Dockerfile for unpinned base images, running as root, apt and pip caches, COPY order that breaks caching, secrets in ENV and shell-form CMD.",
    intro:
      "Paste a Dockerfile to find the mistakes that make images large, slow to rebuild or insecure. Each finding points to a line and says how to fix it.",
    body: `## What it checks

**Reproducibility**

- Base images without a tag or with \`:latest\`, which change under you. Pin a version, or a digest (\`@sha256:…\`) for full reproducibility. Stage names from \`AS\`, \`scratch\` and \`ARG\`-based images are understood.
- \`apt-get upgrade\` in a build, which makes the image depend on the day it was built.
- \`npm install\` where \`npm ci\` would install exactly what the lockfile says.

**Build cache and image size**

- \`apt-get update\` in its own \`RUN\`. Docker caches that layer, so a later \`apt-get install\` can use package lists that are weeks old and fail. Update and install in one \`RUN\`.
- apt lists left in the layer (\`rm -rf /var/lib/apt/lists/*\`), \`apk add\` without \`--no-cache\`, and \`pip install\` without \`--no-cache-dir\`.
- \`COPY . .\` before installing dependencies: every source change invalidates the install layer. Copy the manifest and lockfile first, install, then copy the source.

**Correctness**

- \`apt-get install\` without \`-y\`, which stops at a prompt.
- Instructions Docker doesn't know, \`FROM\` not first, invalid \`EXPOSE\` ports and relative \`WORKDIR\` paths.
- More than one \`CMD\` or \`ENTRYPOINT\` (only the last counts).
- \`cd\` in \`RUN\` instead of \`WORKDIR\`, and \`sudo\`.
- Pipes without \`pipefail\`, where an earlier command can fail silently.

**Security**

- No \`USER\` in the final stage, or \`USER root\`: the container runs as root. Distroless and \`scratch\` images are skipped.
- \`ENV\` or \`ARG\` names that look like secrets. Their values are stored in the image and shown by \`docker history\` and \`docker inspect\`; use BuildKit secret mounts (\`RUN --mount=type=secret,id=…\`).
- \`curl … | sh\`, which runs whatever the server returns.
- Shell-form \`CMD\` and \`ENTRYPOINT\`, which run under \`/bin/sh -c\`. The shell doesn't forward \`SIGTERM\`, so \`docker stop\` waits 10 seconds and then kills the process without a clean shutdown.

## Severity

Errors are mistakes that break builds or leak secrets. Warnings are strong recommendations. Tips are optimisations you can skip. The rules are inspired by hadolint and Docker's best-practice guide; for full shell analysis in CI, run hadolint itself, which embeds ShellCheck.`,
    faq: [
      {
        q: "Why shouldn't I use the latest tag?",
        a: "latest is just a default tag that moves to each new release. Builds become unreproducible, and a major version bump can break your image without any change in your repository. Pin a version like node:22.12-slim and update it deliberately.",
      },
      {
        q: "Why combine apt-get update and install in one RUN?",
        a: "Docker caches each RUN as a layer. If update is separate, its cached package lists are reused on later builds even after you change the install line, which can install outdated versions or fail with 404s.",
      },
      {
        q: "How do I run a container as non-root?",
        a: "Create a user and switch to it before CMD: RUN useradd -r -u 1001 app then USER app. Official Node images already include a node user. Make sure the files the app writes to are owned by that user.",
      },
    ],
  },
  since: "2026-12-10",
});
