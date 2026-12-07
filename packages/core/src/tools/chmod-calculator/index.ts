import { z } from "zod";
import { defineTool } from "../../define";
import { ToolError } from "../../errors";

const WHO = ["owner", "group", "others"] as const;

/** Mode as 12 bits: setuid setgid sticky | rwx rwx rwx. */
function parseMode(raw: string): { mode: number; from: string } {
  const s = raw.trim();
  if (!s)
    throw new ToolError("empty_input", "Input is empty.", {
      hint: "Enter an octal mode (755), symbolic permissions (rwxr-xr-x) or chmod syntax (u=rwx,go=rx).",
    });

  // Octal: 755, 0755, 0o755, 4755
  const oct = /^(?:0o)?([0-7]{3,4})$/i.exec(s);
  if (oct) {
    const digits = oct[1] as string;
    if (digits.length === 4 && digits[0] === "0") return { mode: Number.parseInt(digits.slice(1), 8), from: "octal" };
    return { mode: Number.parseInt(digits, 8), from: "octal" };
  }

  // ls -l style: -rwxr-xr-x, drwxr-sr-t, rwSr--r--
  const ls = /^([-dlcbps])?([r-][w-][xsS-])([r-][w-][xsS-])([r-][w-][xtT-])[.+@]?$/.exec(s);
  if (ls) {
    let mode = 0;
    const triads = [ls[2], ls[3], ls[4]] as string[];
    triads.forEach((t, i) => {
      const shift = (2 - i) * 3;
      if (t[0] === "r") mode |= 4 << shift;
      if (t[1] === "w") mode |= 2 << shift;
      const x = t[2] as string;
      if (x === "x" || x === "s" || x === "t") mode |= 1 << shift;
      if (x === "s" || x === "S") mode |= i === 0 ? 0o4000 : 0o2000;
      if (x === "t" || x === "T") mode |= 0o1000;
    });
    return { mode, from: ls[1] ? "ls -l" : "symbolic" };
  }

  // chmod symbolic (absolute and relative to 000): u=rwx,g=rx,o=r / a+x / ug+rw,o-w
  if (/^[ugoa]*[=+-][rwxXst]*(?:[=+-][rwxXst]*)*(?:,[ugoa]*[=+-][rwxXst]*(?:[=+-][rwxXst]*)*)*$/.test(s)) {
    let mode = 0;
    for (const clause of s.split(",")) {
      const m = /^([ugoa]*)(.*)$/.exec(clause) as RegExpExecArray;
      const who = (m[1] || "a").replace("a", "ugo");
      for (const action of (m[2] as string).match(/[=+-][rwxXst]*/g) ?? []) {
        const op = action[0];
        const perms = action.slice(1);
        let bits = 0;
        for (const w of who) {
          const shift = w === "u" ? 6 : w === "g" ? 3 : 0;
          if (perms.includes("r")) bits |= 4 << shift;
          if (perms.includes("w")) bits |= 2 << shift;
          if (perms.includes("x") || perms.includes("X")) bits |= 1 << shift;
          if (perms.includes("s") && w === "u") bits |= 0o4000;
          if (perms.includes("s") && w === "g") bits |= 0o2000;
        }
        if (perms.includes("t")) bits |= 0o1000;
        const mask = [...who].reduce(
          (acc, w) => acc | (7 << (w === "u" ? 6 : w === "g" ? 3 : 0)) | (w === "u" ? 0o4000 : w === "g" ? 0o2000 : 0o1000),
          0,
        );
        if (op === "=") mode = (mode & ~mask) | bits;
        else if (op === "+") mode |= bits;
        else mode &= ~bits;
      }
    }
    return { mode, from: "chmod symbolic (applied to 000)" };
  }

  throw new ToolError("unrecognized", `Couldn't read "${s}" as a file mode.`, {
    hint: "Use octal (644, 0755, 4755), symbolic (rw-r--r--, -rwxr-xr-x) or chmod syntax (u=rwx,g=rx,o=).",
  });
}

function symbolic(mode: number): string {
  let out = "";
  for (let i = 0; i < 3; i++) {
    const t = (mode >> ((2 - i) * 3)) & 7;
    out += t & 4 ? "r" : "-";
    out += t & 2 ? "w" : "-";
    const x = Boolean(t & 1);
    const special = i === 0 ? mode & 0o4000 : i === 1 ? mode & 0o2000 : mode & 0o1000;
    out += special ? (i === 2 ? (x ? "t" : "T") : x ? "s" : "S") : x ? "x" : "-";
  }
  return out;
}

function chmodSymbolic(mode: number): string {
  const part = (w: string, i: number) => {
    const t = (mode >> ((2 - i) * 3)) & 7;
    let p = `${t & 4 ? "r" : ""}${t & 2 ? "w" : ""}${t & 1 ? "x" : ""}`;
    if ((i === 0 && mode & 0o4000) || (i === 1 && mode & 0o2000)) p += "s";
    if (i === 2 && mode & 0o1000) p += "t";
    return `${w}=${p}`;
  };
  return ["u", "g", "o"].map(part).join(",");
}

export default defineTool({
  id: "chmod-calculator",
  name: "chmod Calculator",
  short: "Convert file permissions between octal (755), symbolic (rwxr-xr-x) and chmod syntax.",
  category: "backend",
  keywords: [
    "chmod calculator",
    "chmod 755",
    "rwxr-xr-x to octal",
    "linux file permissions",
    "octal permissions",
    "chmod 644",
    "setuid sticky bit",
  ],
  aliases: ["chmod", "perms", "permissions"],
  runtime: "pure",
  input: z.object({
    mode: z
      .string()
      .describe("Mode: octal, rwx string or chmod syntax")
      .meta({ widget: "text", placeholder: "755 · rwxr-xr-x · u=rw,go=r" }),
    path: z.string().default("file").describe("File name for the example command").meta({ widget: "text" }),
  }),
  output: z.object({
    summary: z.string(),
    octal: z.string(),
    symbolic: z.string(),
    chmod: z.string().describe("Equivalent chmod symbolic form"),
    commands: z.array(z.string()),
    permissions: z.array(z.object({ who: z.string(), read: z.boolean(), write: z.boolean(), execute: z.boolean() })),
    special: z.array(z.string()),
    umask: z.string().describe("umask that gives this mode to new files (modes without x) or directories"),
    warnings: z.array(z.string()),
  }),
  primary: "mode",
  async run({ mode: raw, path }) {
    const { mode, from } = parseMode(raw);
    const octal = (mode & 0o7000 ? mode.toString(8).padStart(4, "0") : mode.toString(8).padStart(3, "0")).slice(-4);
    const sym = symbolic(mode);
    const special: string[] = [];
    if (mode & 0o4000) special.push("setuid: runs as the file's owner");
    if (mode & 0o2000) special.push("setgid: runs as the file's group (on a directory: new files inherit its group)");
    if (mode & 0o1000) special.push("sticky: in a shared directory, only a file's owner can delete or rename it");
    const warnings: string[] = [];
    if (mode & 0o002 && !(mode & 0o1000))
      warnings.push("World-writable without the sticky bit: any user on the system can modify or replace this.");
    if ((mode & 0o777) === 0o777)
      warnings.push(
        "777 grants everyone full access. It is almost never the right fix for a permission error; check the owner (chown) instead.",
      );
    if (mode & 0o4000 && mode & 0o002) warnings.push("setuid plus world-writable is a privilege-escalation risk.");
    if ((mode & 0o4000 || mode & 0o2000) && !(mode & 0o111))
      warnings.push("setuid/setgid without execute permission has no effect (shown as a capital S).");
    if (mode & 0o077 && /(^|\/)(id_(rsa|ed25519|ecdsa)|.*\.pem|.*\.key)$/.test(path))
      warnings.push(
        "SSH and TLS private keys must not be readable by group or others; ssh refuses keys with permissions looser than 600.",
      );
    const sp = path.includes(" ") ? `'${path}'` : path;
    const perms = WHO.map((who, i) => {
      const t = (mode >> ((2 - i) * 3)) & 7;
      return { who, read: Boolean(t & 4), write: Boolean(t & 2), execute: Boolean(t & 1) };
    });
    return {
      summary: `${octal} = ${sym} (from ${from})`,
      octal,
      symbolic: sym,
      chmod: chmodSymbolic(mode),
      commands: [`chmod ${octal} ${sp}`, `chmod ${chmodSymbolic(mode)} ${sp}`],
      permissions: perms,
      special,
      umask: ((mode & 0o111 ? 0o777 : 0o666) & ~mode & 0o777).toString(8).padStart(3, "0"),
      warnings,
    };
  },
  examples: [
    {
      name: "755 (executables, directories)",
      input: { mode: "755", path: "deploy.sh" },
      expect: {
        summary: "755 = rwxr-xr-x (from octal)",
        octal: "755",
        symbolic: "rwxr-xr-x",
        chmod: "u=rwx,g=rx,o=rx",
        commands: ["chmod 755 deploy.sh", "chmod u=rwx,g=rx,o=rx deploy.sh"],
        permissions: [
          { who: "owner", read: true, write: true, execute: true },
          { who: "group", read: true, write: false, execute: true },
          { who: "others", read: true, write: false, execute: true },
        ],
        special: [],
        umask: "022",
        warnings: [],
      },
    },
    {
      name: "From ls -l output",
      input: { mode: "-rw-r--r--", path: "~/.ssh/id_ed25519" },
      expect: {
        summary: "644 = rw-r--r-- (from ls -l)",
        octal: "644",
        symbolic: "rw-r--r--",
        chmod: "u=rw,g=r,o=r",
        commands: ["chmod 644 ~/.ssh/id_ed25519", "chmod u=rw,g=r,o=r ~/.ssh/id_ed25519"],
        permissions: [
          { who: "owner", read: true, write: true, execute: false },
          { who: "group", read: true, write: false, execute: false },
          { who: "others", read: true, write: false, execute: false },
        ],
        special: [],
        umask: "022",
        warnings: [
          "SSH and TLS private keys must not be readable by group or others; ssh refuses keys with permissions looser than 600.",
        ],
      },
    },
    {
      name: "Sticky bit (/tmp)",
      input: { mode: "drwxrwxrwt", path: "/tmp" },
      expect: (o: unknown) => {
        const out = o as { octal: string; special: string[]; warnings: string[] };
        return out.octal === "1777" && out.special.length === 1 && out.warnings.some((w) => w.startsWith("777"));
      },
    },
  ],
  related: ["number-base", "cidr-calculator", "env-diff", "docker-run-to-compose"],
  seo: {
    title: "chmod Calculator — 755, 644, rwxr-xr-x converter",
    description:
      "Convert Linux file permissions between octal (755, 0644), symbolic (rwxr-xr-x), ls -l output and chmod syntax, including setuid, setgid and the sticky bit.",
    intro:
      "Type a mode in any form (755, rwxr-xr-x, -rw-r--r-- from ls, or u=rwx,go=rx) and see every other form, what each permission means, and the chmod command to set it.",
    body: `## What this tool does

Unix file permissions are three sets of three bits: read, write and execute for the file's **owner**, its **group** and **everyone else**. Each set is one octal digit (read = 4, write = 2, execute = 1), so \`rwxr-xr-x\` is \`7 5 5\`. This calculator converts between:

- **octal**: \`755\`, \`0644\`, \`0o600\`, or four digits with special bits such as \`4755\`
- **symbolic**: \`rwxr-xr-x\`, or a full \`ls -l\` column such as \`-rw-r--r--\` or \`drwxrwxrwt\` (the leading file type is ignored)
- **chmod syntax**: \`u=rwx,g=rx,o=rx\`, \`a+x\`, \`ug=rw,o=\` (applied to a mode of 000)

and shows the \`chmod\` commands for both notations.

## Common modes

| Mode | Symbolic | Typical use |
| --- | --- | --- |
| 644 | rw-r--r-- | regular files, web content |
| 600 | rw------- | private keys, \`.env\` files, credentials |
| 755 | rwxr-xr-x | directories, scripts and binaries |
| 700 | rwx------ | \`~/.ssh\`, private directories |
| 775 | rwxrwxr-x | shared project directories |
| 1777 | rwxrwxrwt | \`/tmp\` |

On a directory, **execute** means "may enter and access files inside", and **read** means "may list names". A directory with \`r\` but not \`x\` can be listed but its files can't be opened.

## Special bits

The optional first octal digit holds three special bits. **setuid** (4) makes an executable run as its owner (\`/usr/bin/passwd\` is \`4755\`). **setgid** (2) makes it run as its group; on a directory, new files inherit the directory's group, which is useful for shared folders. **sticky** (1) on a directory means only a file's owner can delete or rename it, which is why \`/tmp\` is \`1777\`. In \`ls\` output they replace the execute letter with \`s\` or \`t\` (capital \`S\`/\`T\` when execute isn't set, meaning the bit has no effect).

## umask

New directories are created with \`777\` minus the umask and new files with \`666\` minus the umask, so the calculator also shows the umask that produces this mode: \`022\` gives \`755\` directories and \`644\` files.

## Warnings

The tool flags world-writable files, \`777\`, setuid combined with world-write, and private keys readable by others: OpenSSH refuses keys that aren't \`600\` or stricter ("UNPROTECTED PRIVATE KEY FILE").`,
    faq: [
      {
        q: "What does chmod 755 mean?",
        a: "The owner can read, write and execute (7 = 4+2+1); the group and everyone else can read and execute (5 = 4+1). It's the usual mode for directories and scripts.",
      },
      {
        q: "What is the difference between 644 and 755?",
        a: "755 adds execute permission for everyone. Use 644 for regular files and 755 for directories and programs. A directory needs x to be entered.",
      },
      {
        q: "Should I use chmod 777 to fix a permission denied error?",
        a: "No. It lets every user on the system modify the file. The usual real fix is the right owner (chown) or group, plus 644/755 or 664/775 for shared group access.",
      },
    ],
  },
  since: "2026-12-05",
});
