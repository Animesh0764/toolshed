import { describe, expect, it } from "vitest";
import { createFixedContext } from "../../context";
import { runTool } from "../../run";
import tool from "./index";

type Issue = { severity: string; path: string; line: number | null; message: string };
type Out = { valid: boolean; issues: Issue[]; resources: string[] };
const run = (yaml: string, extra: Record<string, unknown> = {}) => runTool(tool, { yaml, ...extra }, createFixedContext());
const out = async (yaml: string, extra: Record<string, unknown> = {}) => {
  const r = await run(yaml, extra);
  if (!r.ok) throw new Error(r.error.message);
  return r.output as Out;
};
const errors = (o: Out) => o.issues.filter((i) => i.severity === "error").map((i) => i.message);

const pod = (containers: string, extra = "") =>
  `apiVersion: v1\nkind: Pod\nmetadata:\n  name: p\nspec:\n${extra}  containers:\n${containers}`;

describe("k8s-yaml-validator", () => {
  it("rejects empty input and YAML syntax errors with position and hint", async () => {
    const e = await run("");
    expect(e.ok).toBe(false);
    const s = await run("apiVersion: v1\nkind: Pod\nmetadata:\n  name: [p\n");
    expect(s.ok).toBe(false);
    if (!s.ok) expect([s.error.code, typeof s.error.line, Boolean(s.error.hint)]).toEqual(["syntax_error", "number", true]);
  });

  it("removed vs deprecated depends on the target version", async () => {
    const y = "apiVersion: autoscaling/v2beta2\nkind: HorizontalPodAutoscaler\nmetadata:\n  name: h\n";
    expect((await out(y, { kubernetesVersion: "1.26" })).issues[0]?.severity).toBe("error");
    expect((await out(y, { kubernetesVersion: "1.25" })).issues[0]).toMatchObject({ severity: "warning", line: 1 });
    expect(
      errors(
        await out(
          "apiVersion: v1\nkind: Deployment\nmetadata:\n  name: d\nspec:\n  selector: {}\n  template:\n    spec:\n      containers: [{name: a, image: a:1}]\n",
        ),
      )[0],
    ).toMatch(/apps\/v1, not v1/);
  });

  it("names, labels and annotations", async () => {
    const o = await out(
      'apiVersion: v1\nkind: Service\nmetadata:\n  name: 1web\n  labels:\n    version: 1.10\n    tier: "-bad"\nspec:\n  ports: [{port: 80}]\n  selector: {a: b}\n',
    );
    const e = errors(o);
    expect(e[0]).toMatch(/valid Service name/);
    expect(e.join("\n")).toMatch(/"version" must be a string/);
    expect(e.join("\n")).toMatch(/Label value "-bad"/);
    expect((await out("apiVersion: v1\nkind: ConfigMap\nmetadata:\n  name: app.config-1\ndata:\n  a: b\n")).valid).toBe(true);
  });

  it("pod checks: containers, duplicate names, ports, env, restartPolicy", async () => {
    const o = await out(
      pod(
        "    - name: a\n      image: x:1\n      ports: [{containerPort: 70000}]\n    - name: a\n      image: x:1\n    - name: Bad_Name\n",
      ),
      { bestPractices: false },
    );
    expect(errors(o)).toEqual([
      "containerPort must be an integer from 1 to 65535.",
      'Duplicate container name "a".',
      "Container name \"Bad_Name\" must be a DNS label (lowercase, digits, '-').",
      "Container image is required.",
    ]);
    const job =
      "apiVersion: batch/v1\nkind: Job\nmetadata:\n  name: j\nspec:\n  template:\n    spec:\n      containers: [{name: a, image: a:1}]\n";
    expect(errors(await out(job))[0]).toMatch(/default Always isn't allowed/);
  });

  it("services, configmaps, secrets and ingress", async () => {
    const svc = errors(
      await out(
        "apiVersion: v1\nkind: Service\nmetadata:\n  name: s\nspec:\n  type: ClusterIP\n  selector: {a: b}\n  ports:\n    - port: 80\n      nodePort: 30001\n    - port: 443\n",
      ),
    );
    expect(svc).toHaveLength(3);
    expect(errors(await out("apiVersion: v1\nkind: ConfigMap\nmetadata:\n  name: c\ndata:\n  debug: true\n"))[0]).toMatch(
      /must be a string/,
    );
    expect(errors(await out("apiVersion: v1\nkind: Secret\nmetadata:\n  name: s\ndata:\n  password: hunter2\n"))[0]).toMatch(
      /base64/,
    );
    const ing =
      "apiVersion: networking.k8s.io/v1\nkind: Ingress\nmetadata:\n  name: i\nspec:\n  rules:\n    - http:\n        paths:\n          - path: /\n            backend:\n              serviceName: web\n              servicePort: 80\n";
    expect(errors(await out(ing))).toHaveLength(2);
  });

  it("best practices are optional", async () => {
    const y = pod(
      "    - name: a\n      image: nginx\n      env:\n        - name: DB_PASSWORD\n          value: hunter2\n      securityContext:\n        privileged: true\n",
      "  hostNetwork: true\n",
    );
    const on = await out(y);
    expect(on.valid).toBe(true);
    expect(on.issues.filter((i) => i.severity === "warning").map((i) => i.path)).toEqual([
      "spec.hostNetwork",
      "spec.containers[0].resources",
      "spec.containers[0].image",
      "spec.containers[0].env[0].value",
      "spec.containers[0].securityContext.privileged",
    ]);
    expect((await out(y, { bestPractices: false })).issues).toEqual([]);
  });

  it("multi-document input, empty documents and CRDs", async () => {
    const o = await out("---\n# comment only\n---\napiVersion: example.com/v1\nkind: Widget\nmetadata:\n  name: w\n---\n");
    expect(o.resources).toEqual(["Widget/w"]);
    expect(o.issues).toEqual([]);
  });
});
