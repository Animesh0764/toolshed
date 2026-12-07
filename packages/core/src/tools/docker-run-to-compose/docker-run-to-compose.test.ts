import { describe, expect, it } from "vitest";
import YAML from "yaml";
import { createFixedContext } from "../../context";
import { runTool } from "../../run";
import tool from "./index";

type Out = { result: string; services: number; warnings: string[] };
const run = (command: string) => runTool(tool, { command }, createFixedContext());
const out = async (command: string) => {
  const r = await run(command);
  if (!r.ok) throw new Error(r.error.message);
  return r.output as Out;
};
const services = async (command: string) =>
  YAML.parse((await out(command)).result, { version: "1.1" }).services as Record<string, Record<string, unknown>>;

describe("docker-run-to-compose", () => {
  it("rejects empty input with a hint", async () => {
    const r = await run("");
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.error.hint).toBeTruthy();
  });

  it("bundled short flags, attached values and --flag=value", async () => {
    const s = await services("docker run -dit -p8080:80 -eA=1 --name=web -v ./site:/srv:ro --memory=512m nginx");
    expect(s.web).toMatchObject({
      image: "nginx",
      stdin_open: true,
      tty: true,
      ports: ["8080:80"],
      environment: { A: "1" },
      volumes: ["./site:/srv:ro"],
      mem_limit: "512m",
    });
  });

  it("ports stay strings even when YAML 1.1 would read them as base-60", async () => {
    expect((await services("docker run -p 22:22 sshd")).sshd?.ports).toEqual(["22:22"]);
  });

  it("--mount, gpus, ulimits, healthcheck, network_mode", async () => {
    const s = await services(
      "docker run --mount type=volume,src=data,dst=/data,readonly --gpus all --ulimit nofile=1024:2048 --health-cmd 'curl -f localhost' --health-retries 3 --network host app:1",
    );
    expect(s.app).toMatchObject({
      volumes: [{ type: "volume", source: "data", target: "/data", read_only: true }],
      deploy: { resources: { reservations: { devices: [{ driver: "nvidia", count: "all", capabilities: ["gpu"] }] } } },
      ulimits: { nofile: { soft: 1024, hard: 2048 } },
      healthcheck: { test: ["CMD-SHELL", "curl -f localhost"], retries: 3 },
      network_mode: "host",
    });
    expect(YAML.parse((await out("docker run --mount type=volume,src=data,dst=/data app")).result).volumes).toEqual({ data: {} });
  });

  it("several commands, && and duplicate names", async () => {
    const o = await out("docker run nginx && docker run nginx\nsudo docker container run redis");
    expect(o.services).toBe(3);
    expect(Object.keys(YAML.parse(o.result).services)).toEqual(["nginx", "nginx-2", "redis"]);
  });

  it("warns about flags without compose equivalents", async () => {
    const o = await out("docker run --rm -P --link db --frobnicate x img");
    expect(o.warnings.join("\n")).toMatch(/--rm/);
    expect(o.warnings.join("\n")).toMatch(/-P/);
    expect(o.warnings.join("\n")).toMatch(/deprecated/);
    expect(o.warnings.join("\n")).toMatch(/--frobnicate/);
  });

  it("errors without docker run or an image", async () => {
    expect((await run("ls -la")).ok).toBe(false);
    expect((await run("docker run -d")).ok).toBe(false);
  });
});
