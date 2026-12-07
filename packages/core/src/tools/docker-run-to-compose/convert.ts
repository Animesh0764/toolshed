import { ToolError } from "../../errors";

type Service = Record<string, unknown>;

interface Flag {
  /** compose key, or a handler */
  apply: (svc: Service, value: string, ctx: Ctx) => void;
  takesValue: boolean;
}

interface Ctx {
  warnings: string[];
  volumes: Set<string>;
  networks: Set<string>;
  name?: string;
}

const list = (svc: Service, key: string, v: unknown) => {
  const arr = (svc[key] as unknown[] | undefined) ?? [];
  arr.push(v);
  svc[key] = arr;
};
const map = (svc: Service, key: string, k: string, v: unknown) => {
  const obj = (svc[key] as Record<string, unknown> | undefined) ?? {};
  obj[k] = v;
  svc[key] = obj;
};
const kv = (s: string): [string, string | null] => {
  const i = s.indexOf("=");
  return i < 0 ? [s, null] : [s.slice(0, i), s.slice(i + 1)];
};

function volume(svc: Service, v: string, ctx: Ctx) {
  const src = v.split(":")[0] as string;
  if (v.includes(":") && !/^[./~]/.test(src) && !/^[A-Za-z]:\\/.test(src) && !src.startsWith("$")) ctx.volumes.add(src);
  list(svc, "volumes", v);
}

function mount(svc: Service, v: string, ctx: Ctx) {
  const o: Record<string, unknown> = {};
  for (const part of v.split(",")) {
    const [k, val] = kv(part);
    const key = k === "src" ? "source" : k === "dst" || k === "destination" ? "target" : k;
    if (key === "readonly" || key === "ro") o.read_only = val === null || val === "true" || val === "1";
    else o[key] = val ?? true;
  }
  if (o.type === "volume" && typeof o.source === "string") ctx.volumes.add(o.source);
  list(svc, "volumes", o);
}

const HEALTH: Record<string, string> = {
  "health-cmd": "test",
  "health-interval": "interval",
  "health-timeout": "timeout",
  "health-retries": "retries",
  "health-start-period": "start_period",
};

const FLAGS: Record<string, Flag> = {
  detach: { takesValue: false, apply: () => {} },
  rm: {
    takesValue: false,
    apply: (_s, _v, c) =>
      c.warnings.push("--rm has no compose equivalent; `docker compose run --rm` does the same for one-off runs."),
  },
  interactive: {
    takesValue: false,
    apply: (s) => {
      s.stdin_open = true;
    },
  },
  tty: {
    takesValue: false,
    apply: (s) => {
      s.tty = true;
    },
  },
  name: {
    takesValue: true,
    apply: (s, v, c) => {
      s.container_name = v;
      c.name = v;
    },
  },
  publish: { takesValue: true, apply: (s, v) => list(s, "ports", v) },
  "publish-all": {
    takesValue: false,
    apply: (_s, _v, c) => c.warnings.push("-P (publish all) has no compose equivalent; list the ports explicitly."),
  },
  expose: { takesValue: true, apply: (s, v) => list(s, "expose", v) },
  volume: { takesValue: true, apply: volume },
  mount: { takesValue: true, apply: mount },
  env: {
    takesValue: true,
    apply: (s, v, c) => {
      const [k, val] = kv(v);
      if (val === null)
        c.warnings.push(`-e ${k} passes ${k} from the shell; in compose that's \`${k}:\` with no value (or \${${k}}).`);
      map(s, "environment", k, val);
    },
  },
  "env-file": { takesValue: true, apply: (s, v) => list(s, "env_file", v) },
  network: {
    takesValue: true,
    apply: (s, v, c) => {
      if (v === "host" || v === "none" || v === "bridge" || v.startsWith("container:")) s.network_mode = v;
      else {
        c.networks.add(v);
        list(s, "networks", v);
      }
    },
  },
  "network-alias": {
    takesValue: true,
    apply: (_s, v, c) => c.warnings.push(`--network-alias ${v}: add it under the service's networks.<name>.aliases.`),
  },
  restart: { takesValue: true, apply: (s, v) => (s.restart = v) },
  workdir: { takesValue: true, apply: (s, v) => (s.working_dir = v) },
  user: { takesValue: true, apply: (s, v) => (s.user = v) },
  entrypoint: { takesValue: true, apply: (s, v) => (s.entrypoint = v) },
  label: {
    takesValue: true,
    apply: (s, v) => {
      const [k, val] = kv(v);
      map(s, "labels", k, val ?? "");
    },
  },
  hostname: { takesValue: true, apply: (s, v) => (s.hostname = v) },
  "add-host": { takesValue: true, apply: (s, v) => list(s, "extra_hosts", v) },
  dns: { takesValue: true, apply: (s, v) => list(s, "dns", v) },
  "cap-add": { takesValue: true, apply: (s, v) => list(s, "cap_add", v) },
  "cap-drop": { takesValue: true, apply: (s, v) => list(s, "cap_drop", v) },
  privileged: {
    takesValue: false,
    apply: (s, _v, c) => {
      s.privileged = true;
      c.warnings.push("privileged gives the container full access to the host. Prefer specific cap_add entries.");
    },
  },
  memory: { takesValue: true, apply: (s, v) => (s.mem_limit = v) },
  cpus: { takesValue: true, apply: (s, v) => (s.cpus = Number(v)) },
  "shm-size": { takesValue: true, apply: (s, v) => (s.shm_size = v) },
  ulimit: {
    takesValue: true,
    apply: (s, v) => {
      const [k, val] = kv(v);
      const [soft, hard] = (val ?? "").split(":");
      map(s, "ulimits", k, hard ? { soft: Number(soft), hard: Number(hard) } : Number(soft));
    },
  },
  device: { takesValue: true, apply: (s, v) => list(s, "devices", v) },
  "log-driver": { takesValue: true, apply: (s, v) => map(s, "logging", "driver", v) },
  "log-opt": {
    takesValue: true,
    apply: (s, v) => {
      const logging = (s.logging as Record<string, unknown> | undefined) ?? {};
      const [k, val] = kv(v);
      logging.options = { ...((logging.options as Record<string, string>) ?? {}), [k]: val ?? "" };
      s.logging = logging;
    },
  },
  "read-only": { takesValue: false, apply: (s) => (s.read_only = true) },
  tmpfs: { takesValue: true, apply: (s, v) => list(s, "tmpfs", v) },
  platform: { takesValue: true, apply: (s, v) => (s.platform = v) },
  pull: { takesValue: true, apply: (s, v) => (s.pull_policy = v) },
  init: { takesValue: false, apply: (s) => (s.init = true) },
  "stop-signal": { takesValue: true, apply: (s, v) => (s.stop_signal = v) },
  "stop-timeout": { takesValue: true, apply: (s, v) => (s.stop_grace_period = `${v}s`) },
  pid: { takesValue: true, apply: (s, v) => (s.pid = v) },
  ipc: { takesValue: true, apply: (s, v) => (s.ipc = v) },
  "security-opt": { takesValue: true, apply: (s, v) => list(s, "security_opt", v) },
  sysctl: {
    takesValue: true,
    apply: (s, v) => {
      const [k, val] = kv(v);
      map(s, "sysctls", k, val ?? "");
    },
  },
  "group-add": { takesValue: true, apply: (s, v) => list(s, "group_add", v) },
  link: {
    takesValue: true,
    apply: (s, v, c) => {
      list(s, "links", v);
      c.warnings.push("--link is deprecated. Services on the same compose network reach each other by service name.");
    },
  },
  gpus: {
    takesValue: true,
    apply: (s, v) => {
      s.deploy = {
        resources: {
          reservations: {
            devices: [
              { driver: "nvidia", count: v === "all" ? "all" : Number(v.replace(/^count=/, "")) || v, capabilities: ["gpu"] },
            ],
          },
        },
      };
    },
  },
  "sig-proxy": { takesValue: true, apply: () => {} },
};
for (const [flag, key] of Object.entries(HEALTH))
  FLAGS[flag] = {
    takesValue: true,
    apply: (s, v) => {
      const hc = (s.healthcheck as Record<string, unknown> | undefined) ?? {};
      hc[key] = key === "test" ? ["CMD-SHELL", v] : key === "retries" ? Number(v) : v;
      s.healthcheck = hc;
    },
  };
FLAGS["no-healthcheck"] = { takesValue: false, apply: (s) => (s.healthcheck = { disable: true }) };

const SHORT: Record<string, string> = {
  d: "detach",
  i: "interactive",
  t: "tty",
  p: "publish",
  P: "publish-all",
  v: "volume",
  e: "env",
  u: "user",
  w: "workdir",
  l: "label",
  m: "memory",
  h: "hostname",
};
const ALIASES: Record<string, string> = { net: "network", "health-start-interval": "health-start-period" };

export interface Converted {
  services: Record<string, Service>;
  volumes: string[];
  networks: string[];
  warnings: string[];
}

export function convert(words: string[][]): Converted {
  const services: Record<string, Service> = {};
  const volumes = new Set<string>();
  const networks = new Set<string>();
  const warnings: string[] = [];
  for (const cmd of words) {
    let i = 0;
    if (cmd[i] === "sudo") i++;
    if (!/^(docker|podman)$/.test(cmd[i] ?? "")) continue;
    i++;
    if (cmd[i] === "container") i++;
    if (cmd[i] !== "run" && cmd[i] !== "create") continue;
    i++;
    const svc: Service = {};
    const ctx: Ctx = { warnings, volumes, networks };
    let image: string | undefined;
    for (; i < cmd.length; i++) {
      const w = cmd[i] as string;
      if (w === "--") {
        i++;
        image = cmd[i];
        break;
      }
      if (w.startsWith("--")) {
        const [rawName, inline] = kv(w.slice(2));
        const name = ALIASES[rawName] ?? rawName;
        const f = FLAGS[name];
        if (!f) {
          warnings.push(`--${rawName} isn't converted; check the compose reference for an equivalent.`);
          if (inline === null && cmd[i + 1] && !cmd[i + 1]?.startsWith("-") && cmd[i + 2] !== undefined) i++;
          continue;
        }
        const value = f.takesValue ? (inline ?? cmd[++i] ?? "") : (inline ?? "true");
        if (f.takesValue || value !== "false") f.apply(svc, value, ctx);
      } else if (w.startsWith("-") && w.length > 1) {
        // Bundled short flags: -dit, -p8080:80, -eKEY=v
        for (let j = 1; j < w.length; j++) {
          const long = SHORT[w[j] as string];
          if (!long) {
            warnings.push(`-${w[j]} isn't converted.`);
            continue;
          }
          const f = FLAGS[long] as Flag;
          if (f.takesValue) {
            const rest = w.slice(j + 1);
            f.apply(svc, rest || (cmd[++i] ?? ""), ctx);
            break;
          }
          f.apply(svc, "true", ctx);
        }
      } else {
        image = w;
        break;
      }
    }
    if (!image)
      throw new ToolError("no_image", "No image found in the docker run command.", {
        hint: "The image name comes after the options, such as docker run -p 80:80 nginx:1.27.",
      });
    svc.image = image;
    const args = cmd.slice(i + 1);
    if (args.length) svc.command = args;
    const base = ctx.name ?? image.replace(/^.*\//, "").replace(/[:@].*$/, "");
    let key = base.replace(/[^a-zA-Z0-9_.-]/g, "-") || "app";
    for (let n = 2; services[key]; n++) key = `${base}-${n}`;
    // image first, then the rest in a conventional order
    const { image: img, ...rest } = svc;
    services[key] = { image: img, ...rest };
  }
  if (!Object.keys(services).length)
    throw new ToolError("no_docker_run", "No docker run command found.", {
      hint: "Paste one or more commands starting with docker run.",
    });
  return { services, volumes: [...volumes], networks: [...networks], warnings };
}
