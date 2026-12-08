import { z } from "zod";
import { defineTool } from "../../define";
import { ToolError } from "../../errors";
import { cjsInterop } from "../../lib/interop";
import {
  DNS1035_KINDS,
  DNS1035_LABEL,
  DNS1123_LABEL,
  DNS1123_LABEL_KINDS,
  DNS1123_SUBDOMAIN,
  LABEL_NAME,
  LABEL_VALUE,
  REMOVED,
  STABLE,
  WORKLOADS,
} from "./rules";

type Sev = "error" | "warning" | "info";
interface Issue {
  severity: Sev;
  resource: string;
  path: string;
  line: number | null;
  message: string;
}
type Obj = Record<string, unknown>;
const isObj = (v: unknown): v is Obj => typeof v === "object" && v !== null && !Array.isArray(v);
const get = (o: unknown, path: (string | number)[]): unknown =>
  path.reduce<unknown>((a, k) => (isObj(a) || Array.isArray(a) ? (a as Record<string | number, unknown>)[k] : undefined), o);

export default defineTool({
  id: "k8s-yaml-validator",
  name: "Kubernetes YAML Validator",
  short: "Lint Kubernetes manifests: removed APIs, selector mismatches, type errors, best practices.",
  category: "backend",
  keywords: [
    "kubernetes yaml validator",
    "k8s manifest linter",
    "validate kubernetes yaml",
    "deprecated kubernetes api",
    "kubectl dry run online",
    "deployment yaml checker",
    "k8s lint",
  ],
  aliases: ["k8s", "kubeval", "kube-lint"],
  runtime: "pure",
  input: z.object({
    yaml: z
      .string()
      .describe("Kubernetes manifests (multiple documents separated by ---)")
      .meta({ widget: "code", lang: "yaml" }),
    kubernetesVersion: z
      .string()
      .regex(/^1\.\d{1,2}$/, "Use a version like 1.33")
      .default("1.33")
      .describe("Target Kubernetes version")
      .meta({ widget: "text" }),
    bestPractices: z.boolean().default(true).describe("Include best-practice warnings (resources, probes, image tags, security)"),
  }),
  output: z.object({
    summary: z.string(),
    valid: z.boolean().describe("No errors (warnings allowed)"),
    resources: z.array(z.string()),
    issues: z.array(
      z.object({
        severity: z.string(),
        resource: z.string(),
        path: z.string(),
        line: z.number().nullable(),
        message: z.string(),
      }),
    ),
    reasons: z.array(z.string()),
  }),
  primary: "yaml",
  async run({ yaml, kubernetesVersion, bestPractices }) {
    if (!yaml.trim())
      throw new ToolError("empty_input", "Paste one or more Kubernetes manifests.", {
        hint: "Separate several resources with a line containing only ---.",
      });
    const YAML = cjsInterop(await import("yaml"));
    const lc = new YAML.LineCounter();
    const docs = YAML.parseAllDocuments(yaml, { lineCounter: lc, prettyErrors: false });
    if (!Array.isArray(docs)) throw new ToolError("syntax_error", "Couldn't parse the YAML.", { hint: "Check the indentation." });
    const first = docs.flatMap((d) => d.errors)[0];
    if (first) {
      const pos = lc.linePos(first.pos[0]);
      throw new ToolError(
        "syntax_error",
        `YAML syntax error: ${first.message.split("\n")[0]} (line ${pos.line}, column ${pos.col})`,
        {
          line: pos.line,
          column: pos.col,
          hint: "Usually inconsistent indentation, a tab character, or a missing space after a colon.",
        },
      );
    }
    const minor = Number(kubernetesVersion.split(".")[1]);
    const issues: Issue[] = [];
    const resources: string[] = [];

    docs.forEach((doc, di) => {
      const r = doc.toJS() as unknown;
      if (r === null || r === undefined) return;
      const lineAt = (path: (string | number)[]): number | null => {
        for (let p = path; p.length >= 0; p = p.slice(0, -1)) {
          const node = p.length ? doc.getIn(p, true) : doc.contents;
          const range = (node as { range?: [number, number] } | undefined)?.range;
          if (range) return lc.linePos(range[0]).line;
          if (!p.length) return null;
        }
        return null;
      };
      const kind = isObj(r) && typeof r.kind === "string" ? r.kind : "";
      const name = String(get(r, ["metadata", "name"]) ?? get(r, ["metadata", "generateName"]) ?? "");
      const label = `${kind || "?"}/${name || `document ${di + 1}`}`;
      const add = (severity: Sev, path: (string | number)[], message: string) =>
        issues.push({
          severity,
          resource: label,
          path: path.join(".").replace(/\.(\d+)(?=\.|$)/g, "[$1]"),
          line: lineAt(path),
          message,
        });
      if (!isObj(r)) {
        add("error", [], "A manifest must be a mapping with apiVersion, kind and metadata.");
        return;
      }
      resources.push(label);
      const api = r.apiVersion;
      if (typeof api !== "string") add("error", ["apiVersion"], "apiVersion is missing.");
      if (!kind) add("error", ["kind"], "kind is missing.");
      if (!isObj(r.metadata)) add("error", ["metadata"], "metadata is missing.");
      else if (!name) add("error", ["metadata", "name"], "metadata.name is missing.");
      else if (typeof get(r, ["metadata", "name"]) === "string") {
        const n = name;
        if (DNS1035_KINDS.has(kind) && !(DNS1035_LABEL.test(n) && n.length <= 63))
          add(
            "error",
            ["metadata", "name"],
            `"${n}" isn't a valid ${kind} name: lowercase letters, digits and '-', starting with a letter, at most 63 characters.`,
          );
        else if (DNS1123_LABEL_KINDS.has(kind) && !(DNS1123_LABEL.test(n) && n.length <= 63))
          add(
            "error",
            ["metadata", "name"],
            `"${n}" isn't a valid ${kind} name: lowercase letters, digits and '-', at most 63 characters.`,
          );
        else if (!(DNS1123_SUBDOMAIN.test(n) && n.length <= 253))
          add(
            "error",
            ["metadata", "name"],
            `"${n}" isn't a valid name: lowercase letters, digits, '-' and '.', starting and ending with a letter or digit.`,
          );
      }
      for (const field of ["labels", "annotations"] as const) {
        const m = get(r, ["metadata", field]);
        if (!isObj(m)) continue;
        for (const [k, v] of Object.entries(m)) {
          if (typeof v !== "string")
            add(
              "error",
              ["metadata", field, k],
              `${field.slice(0, -1)} "${k}" must be a string; quote it (e.g. "${String(v)}").`,
            );
          const nm = k.includes("/") ? k.slice(k.lastIndexOf("/") + 1) : k;
          if (!(LABEL_NAME.test(nm) && nm.length <= 63))
            add("error", ["metadata", field, k], `"${k}" isn't a valid ${field.slice(0, -1)} key.`);
          if (field === "labels" && typeof v === "string" && !(LABEL_VALUE.test(v) && v.length <= 63))
            add(
              "error",
              ["metadata", field, k],
              `Label value "${v}" is invalid: at most 63 characters, alphanumeric at both ends, '-', '_' and '.' inside.`,
            );
        }
      }

      // API versions
      if (typeof api === "string" && kind) {
        const removed = REMOVED.find((x) => x.apiVersion === api && (x.kinds === "*" || x.kinds.includes(kind)));
        const stable = STABLE[kind];
        if (removed) {
          const to = stable ? ` Use ${stable[0]}.` : "";
          if (minor >= removed.removedIn)
            add(
              "error",
              ["apiVersion"],
              `${api} ${kind} was removed in Kubernetes 1.${removed.removedIn}.${to}${removed.note ? ` ${removed.note}` : ""}`,
            );
          else add("warning", ["apiVersion"], `${api} ${kind} is deprecated and removed in 1.${removed.removedIn}.${to}`);
        } else if (stable && !stable.includes(api))
          add("error", ["apiVersion"], `${kind} uses apiVersion ${stable.join(" or ")}, not ${api}.`);
      }

      const spec = r.spec;
      // Pod templates
      const podPath: (string | number)[] | null =
        kind === "Pod"
          ? ["spec"]
          : kind === "CronJob"
            ? ["spec", "jobTemplate", "spec", "template", "spec"]
            : WORKLOADS.has(kind)
              ? ["spec", "template", "spec"]
              : null;
      if (["Deployment", "StatefulSet", "DaemonSet", "ReplicaSet"].includes(kind)) {
        const sel = get(r, ["spec", "selector", "matchLabels"]);
        const tl = get(r, ["spec", "template", "metadata", "labels"]);
        if (!isObj(get(r, ["spec", "selector"])))
          add("error", ["spec", "selector"], `spec.selector is required for ${kind} in apps/v1.`);
        else if (isObj(sel)) {
          const mismatched = Object.entries(sel).filter(([k, v]) => !isObj(tl) || tl[k] !== v);
          if (mismatched.length)
            add(
              "error",
              ["spec", "template", "metadata", "labels"],
              `Template labels don't match spec.selector.matchLabels (${mismatched.map(([k, v]) => `${k}=${String(v)}`).join(", ")}); the API server rejects this.`,
            );
        }
        const replicas = get(r, ["spec", "replicas"]);
        if (replicas !== undefined && (!Number.isInteger(replicas) || (replicas as number) < 0))
          add("error", ["spec", "replicas"], "replicas must be a non-negative integer.");
        if (bestPractices && kind === "Deployment" && replicas === 1)
          add("info", ["spec", "replicas"], "replicas: 1 means downtime during node drains and rollouts that can't surge.");
      }
      if (kind === "CronJob") {
        const sch = get(r, ["spec", "schedule"]);
        if (typeof sch !== "string") add("error", ["spec", "schedule"], "spec.schedule (a cron expression string) is required.");
        else if (sch.trim().split(/\s+/).length !== 5 && !sch.startsWith("@") && !/^(CRON_)?TZ=/.test(sch))
          add("error", ["spec", "schedule"], `"${sch}" isn't a 5-field cron expression.`);
        else if (/^(CRON_)?TZ=/.test(sch))
          add("error", ["spec", "schedule"], "TZ= in the schedule isn't supported; set spec.timeZone instead (1.27+).");
      }
      if (podPath) {
        const pod = get(r, podPath);
        if (!isObj(pod)) add("error", podPath, `${podPath.join(".")} is missing.`);
        else {
          const restart = pod.restartPolicy;
          if ((kind === "Job" || kind === "CronJob") && restart !== "Never" && restart !== "OnFailure")
            add(
              "error",
              [...podPath, "restartPolicy"],
              `A ${kind}'s pod restartPolicy must be Never or OnFailure${restart ? `, not ${String(restart)}` : " (the default Always isn't allowed)"}.`,
            );
          if (["Deployment", "StatefulSet", "DaemonSet", "ReplicaSet"].includes(kind) && restart && restart !== "Always")
            add("error", [...podPath, "restartPolicy"], `${kind} pods must use restartPolicy Always.`);
          const containers = pod.containers;
          if (!Array.isArray(containers) || !containers.length)
            add("error", [...podPath, "containers"], "At least one container is required.");
          const seen = new Set<string>();
          for (const group of ["initContainers", "containers"] as const) {
            const list = pod[group];
            if (!Array.isArray(list)) continue;
            list.forEach((c, ci) => {
              const cp = [...podPath, group, ci];
              if (!isObj(c)) {
                add("error", cp, "A container must be a mapping.");
                return;
              }
              const cname = c.name;
              if (typeof cname !== "string" || !cname) add("error", [...cp, "name"], "Container name is required.");
              else {
                if (!(DNS1123_LABEL.test(cname) && cname.length <= 63))
                  add("error", [...cp, "name"], `Container name "${cname}" must be a DNS label (lowercase, digits, '-').`);
                if (seen.has(cname)) add("error", [...cp, "name"], `Duplicate container name "${cname}".`);
                seen.add(cname);
              }
              const image = c.image;
              if (typeof image !== "string" || !image) add("error", [...cp, "image"], "Container image is required.");
              else if (bestPractices && !image.includes("@")) {
                const tag = image.slice(image.lastIndexOf("/") + 1).split(":")[1];
                if (!tag || tag === "latest")
                  add(
                    "warning",
                    [...cp, "image"],
                    `Image "${image}" ${tag ? "uses :latest" : "has no tag (means :latest)"}; pin a version or digest so rollouts are reproducible.`,
                  );
              }
              if (Array.isArray(c.ports))
                c.ports.forEach((p, pi) => {
                  const cpn = get(p, ["containerPort"]);
                  if (!Number.isInteger(cpn) || (cpn as number) < 1 || (cpn as number) > 65535)
                    add("error", [...cp, "ports", pi, "containerPort"], "containerPort must be an integer from 1 to 65535.");
                });
              if (Array.isArray(c.env))
                c.env.forEach((e, ei) => {
                  if (!isObj(e)) return;
                  if (typeof e.name !== "string") add("error", [...cp, "env", ei, "name"], "env entries need a name.");
                  if (e.value !== undefined && typeof e.value !== "string")
                    add(
                      "error",
                      [...cp, "env", ei, "value"],
                      `env ${String(e.name)}: value must be a string; quote it ("${String(e.value)}"). Unquoted numbers and booleans are rejected.`,
                    );
                  if (
                    bestPractices &&
                    typeof e.value === "string" &&
                    /pass(word)?|secret|token|api_?key/i.test(String(e.name)) &&
                    e.value
                  )
                    add(
                      "warning",
                      [...cp, "env", ei, "value"],
                      `env ${String(e.name)} looks like a secret in plain text; use valueFrom.secretKeyRef.`,
                    );
                });
              if (bestPractices && group === "containers") {
                const res = c.resources;
                if (!isObj(get(res, ["requests"])))
                  add(
                    "warning",
                    [...cp, "resources"],
                    `Container "${String(cname)}" has no resource requests; the scheduler can't place it well and it's first to be evicted.`,
                  );
                if (!isObj(get(res, ["limits"])) || get(res, ["limits", "memory"]) === undefined)
                  add(
                    "info",
                    [...cp, "resources"],
                    `Container "${String(cname)}" has no memory limit; a leak can take down the node's other pods.`,
                  );
                if (["Deployment", "StatefulSet", "DaemonSet"].includes(kind) && !c.readinessProbe)
                  add("info", cp, `Container "${String(cname)}" has no readinessProbe; traffic arrives before the app is ready.`);
                const sc = c.securityContext;
                if (get(sc, ["privileged"]) === true)
                  add(
                    "warning",
                    [...cp, "securityContext", "privileged"],
                    "privileged: true gives the container full access to the host.",
                  );
                if (
                  get(sc, ["allowPrivilegeEscalation"]) !== false &&
                  get(pod, ["securityContext", "runAsNonRoot"]) !== true &&
                  get(sc, ["runAsNonRoot"]) !== true
                )
                  add(
                    "info",
                    cp,
                    `Container "${String(cname)}" may run as root; set runAsNonRoot: true and allowPrivilegeEscalation: false where possible.`,
                  );
              }
            });
          }
          if (bestPractices) {
            if (pod.hostNetwork === true)
              add("warning", [...podPath, "hostNetwork"], "hostNetwork: true exposes the node's network stack to the pod.");
            if (Array.isArray(pod.volumes))
              for (const [vi, v] of pod.volumes.entries())
                if (isObj(v) && v.hostPath)
                  add(
                    "warning",
                    [...podPath, "volumes", vi, "hostPath"],
                    "hostPath volumes give access to the node's filesystem.",
                  );
          }
        }
      }

      if (kind === "Service" && isObj(spec)) {
        const ports = spec.ports;
        const type = spec.type ?? "ClusterIP";
        if (!["ClusterIP", "NodePort", "LoadBalancer", "ExternalName"].includes(String(type)))
          add("error", ["spec", "type"], `Unknown Service type "${String(type)}".`);
        if (type !== "ExternalName" && (!Array.isArray(ports) || !ports.length) && spec.clusterIP !== "None")
          add("error", ["spec", "ports"], "A Service needs at least one port.");
        if (Array.isArray(ports)) {
          if (ports.length > 1)
            for (const [pi, p] of ports.entries())
              if (!get(p, ["name"]))
                add("error", ["spec", "ports", pi, "name"], "When a Service has several ports, each needs a name.");
          ports.forEach((p, pi) => {
            const port = get(p, ["port"]);
            if (!Number.isInteger(port) || (port as number) < 1 || (port as number) > 65535)
              add("error", ["spec", "ports", pi, "port"], "port must be an integer from 1 to 65535.");
            const np = get(p, ["nodePort"]);
            if (np !== undefined) {
              if (type === "ClusterIP")
                add(
                  "error",
                  ["spec", "ports", pi, "nodePort"],
                  "nodePort is only allowed for NodePort and LoadBalancer Services.",
                );
              else if (!Number.isInteger(np) || (np as number) < 30000 || (np as number) > 32767)
                add("warning", ["spec", "ports", pi, "nodePort"], "nodePort is outside the default 30000–32767 range.");
            }
          });
        }
        if (type !== "ExternalName" && !isObj(spec.selector))
          add("info", ["spec", "selector"], "No selector: you must manage the Service's EndpointSlices yourself.");
      }
      if (kind === "ConfigMap" && isObj(r.data))
        for (const [k, v] of Object.entries(r.data))
          if (typeof v !== "string")
            add("error", ["data", k], `ConfigMap data "${k}" must be a string; quote it ("${String(v)}").`);
      if (kind === "Secret") {
        if (isObj(r.data))
          for (const [k, v] of Object.entries(r.data))
            if (
              typeof v !== "string" ||
              !/^[A-Za-z0-9+/]*={0,2}$/.test(v.replace(/\s/g, "")) ||
              v.replace(/\s/g, "").length % 4 !== 0
            )
              add("error", ["data", k], `Secret data "${k}" must be base64; put plain text under stringData instead.`);
        if (bestPractices && (isObj(r.data) || isObj(r.stringData)))
          add(
            "info",
            [],
            "Secret values are only base64-encoded, not encrypted; don't commit this manifest. Consider Sealed Secrets or an external secret store.",
          );
      }
      if (kind === "Ingress" && api === "networking.k8s.io/v1" && Array.isArray(get(r, ["spec", "rules"]))) {
        for (const [ri, rule] of (get(r, ["spec", "rules"]) as unknown[]).entries())
          for (const [pi, p] of ((get(rule, ["http", "paths"]) as unknown[] | undefined) ?? []).entries()) {
            if (!get(p, ["pathType"]))
              add(
                "error",
                ["spec", "rules", ri, "http", "paths", pi, "pathType"],
                "pathType (Prefix, Exact or ImplementationSpecific) is required in networking.k8s.io/v1.",
              );
            if (get(p, ["backend", "serviceName"]) !== undefined)
              add(
                "error",
                ["spec", "rules", ri, "http", "paths", pi, "backend"],
                "networking.k8s.io/v1 uses backend.service.name and backend.service.port, not serviceName/servicePort.",
              );
          }
      }
    });

    if (!resources.length)
      throw new ToolError("empty_input", "No resources found; the YAML only contains empty documents.", {
        hint: "Paste a manifest with apiVersion, kind and metadata.",
      });
    const order: Record<Sev, number> = { error: 0, warning: 1, info: 2 };
    issues.sort((a, b) => order[a.severity] - order[b.severity] || (a.line ?? 0) - (b.line ?? 0));
    const count = (s: Sev) => issues.filter((i) => i.severity === s).length;
    const errors = count("error");
    const reasons = issues
      .filter((i) => i.severity === "error")
      .map((i) => `${i.resource}${i.line ? ` (line ${i.line})` : ""}: ${i.message}`);
    return {
      summary: `${resources.length} resource${resources.length === 1 ? "" : "s"} · ${errors ? `${errors} error${errors === 1 ? "" : "s"}` : "no errors"} · ${count("warning")} warning${count("warning") === 1 ? "" : "s"}${count("info") ? ` · ${count("info")} note${count("info") === 1 ? "" : "s"}` : ""} (Kubernetes ${kubernetesVersion})`,
      valid: errors === 0,
      resources,
      issues,
      reasons,
    };
  },
  examples: [
    {
      name: "Deployment with mistakes",
      input: {
        yaml: `apiVersion: apps/v1
kind: Deployment
metadata:
  name: web
spec:
  replicas: 2
  selector:
    matchLabels:
      app: web
  template:
    metadata:
      labels:
        app: website
    spec:
      containers:
        - name: web
          image: nginx
          ports:
            - containerPort: 80
          env:
            - name: WORKERS
              value: 4
`,
        bestPractices: false,
      },
      expect: (o: unknown) => {
        const out = o as { valid: boolean; issues: { line: number | null }[]; summary: string };
        return (
          !out.valid &&
          out.summary === "1 resource · 2 errors · 0 warnings (Kubernetes 1.33)" &&
          out.issues[0]?.line === 13 &&
          out.issues[1]?.line === 22
        );
      },
    },
    {
      name: "Old APIs, Kubernetes 1.29",
      input: {
        yaml: 'apiVersion: batch/v1beta1\nkind: CronJob\nmetadata:\n  name: report\nspec:\n  schedule: "0 2 * * *"\n  jobTemplate:\n    spec:\n      template:\n        spec:\n          restartPolicy: OnFailure\n          containers:\n            - name: report\n              image: registry.example.com/report:1.4.2\n---\napiVersion: extensions/v1beta1\nkind: Ingress\nmetadata:\n  name: web\nspec: {}\n',
        kubernetesVersion: "1.29",
        bestPractices: false,
      },
      expect: (o: unknown) => (o as { reasons: string[] }).reasons.length === 2,
    },
    {
      name: "Clean Service",
      input: {
        yaml: "apiVersion: v1\nkind: Service\nmetadata:\n  name: web\nspec:\n  selector:\n    app: web\n  ports:\n    - name: http\n      port: 80\n      targetPort: 8080\n",
      },
      expect: (o: unknown) =>
        (o as { valid: boolean; issues: unknown[] }).valid && (o as { issues: unknown[] }).issues.length === 0,
    },
  ],
  related: ["yaml-json", "docker-run-to-compose", "json-schema-validator", "cron-explainer"],
  references: [
    {
      label: "Kubernetes deprecated API migration guide",
      url: "https://kubernetes.io/docs/reference/using-api/deprecation-guide/",
    },
    { label: "Object names and IDs", url: "https://kubernetes.io/docs/concepts/overview/working-with-objects/names/" },
  ],
  seo: {
    title: "Kubernetes YAML Validator - lint manifests online",
    description:
      "Validate Kubernetes manifests: removed API versions for your cluster, selector mismatches, unquoted env values, invalid names and best-practice warnings.",
    intro:
      "Paste Kubernetes YAML, one resource or many separated by ---, to find the errors the API server would reject and the mistakes it wouldn't, with line numbers.",
    body: `## What it checks

**Errors** are things the API server or kubectl would reject:

- **Removed API versions** for the Kubernetes version you target, such as \`extensions/v1beta1\` Deployments (gone in 1.16), \`networking.k8s.io/v1beta1\` Ingress (1.22), \`batch/v1beta1\` CronJob and \`policy/v1beta1\` PodDisruptionBudget (1.25), and \`autoscaling/v2beta2\` (1.26), with the replacement to use. Versions that still work but are scheduled for removal are warnings.
- **Wrong apiVersion for a kind**, e.g. a Deployment with \`v1\`.
- **Selector mismatch**: Deployment, StatefulSet, DaemonSet or ReplicaSet template labels that don't satisfy \`spec.selector.matchLabels\`.
- **Type errors** that YAML hides: \`value: 4\` in an env var, numbers in ConfigMap data, or unquoted label values like \`version: 1.10\` (which YAML reads as the number 1.1).
- **Invalid names**: object names must be DNS subdomains, Service and Namespace names DNS labels, container names DNS labels, and they must be unique.
- **Missing required fields**: containers, images, a Job's restartPolicy, CronJob schedules, Service ports and port names, Ingress pathType, the v1 Ingress backend format, and base64 Secret data.

**Warnings and notes** (optional) cover best practices: images without a pinned tag, missing resource requests and memory limits, no readiness probe, privileged containers, hostNetwork and hostPath, secrets in plain env values, and single-replica Deployments.

Every issue shows the resource, the field path and the line number in your YAML.

## Using it before an upgrade

Set the target version to the release you're moving to and paste all your manifests, or the output of \`helm template\` or \`kustomize build\`. Anything that would stop applying after the upgrade shows up as an error, with the apiVersion to switch to. Fields also changed between versions: the v1 Ingress needs a \`pathType\` and a \`backend.service\` block, and CronJob time zones moved from a \`TZ=\` prefix to \`spec.timeZone\`, so those are checked too.

## What it doesn't do

It doesn't contact a cluster, so it can't check that referenced ConfigMaps, Secrets, ServiceAccounts or images exist, or validate custom resources against their CRDs. For full schema validation in CI, run \`kubectl apply --dry-run=server\` against a cluster or kubeconform with your Kubernetes version.`,
    faq: [
      {
        q: "Why does my Deployment fail with 'selector does not match template labels'?",
        a: "Every label in spec.selector.matchLabels must also be on spec.template.metadata.labels with the same value. The tool shows which label differs.",
      },
      {
        q: "Why must env values be quoted in Kubernetes YAML?",
        a: 'env value is a string field. YAML reads unquoted 4, true or 1.10 as a number or boolean, and the API server rejects it. Quote it: "4".',
      },
      {
        q: "How do I find deprecated Kubernetes APIs before upgrading?",
        a: "Set the target version to the one you're upgrading to and paste your manifests; removed APIs become errors with the replacement apiVersion.",
      },
    ],
  },
  since: "2026-12-05",
});
