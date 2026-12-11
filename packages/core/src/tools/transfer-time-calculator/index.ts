import { z } from "zod";
import { defineTool } from "../../define";
import { ToolError } from "../../errors";
import { duration, fmt, human, parse } from "../byte-size-converter/units";

type Out = { seconds: number; time: string; size: string; speed: string; bytes: number; bitsPerSecond: number };

/** Read a speed as bytes per second. Bare "mbps"/"MBps" is ambiguous; "bps" always means bits, "B/s" bytes. */
function parseSpeed(raw: string, convention: "si" | "binary"): { Bps: number; bits: boolean } {
  let s = raw
    .trim()
    .replace(/\s+per\s+second$/i, "")
    .replace(/\s*\/\s*sec(ond)?$/i, "/s");
  // "100 mbps", "1 gbps", "500 kbps", "10 Mibps": bits per second whatever the case of the prefix.
  const bps = /^([\d.,_]+(?:e[+-]?\d+)?)\s*([kmgtp]?)(i?)bps$/i.exec(s);
  if (bps)
    s = `${bps[1]} ${bps[2] === "k" || bps[2] === "K" ? (bps[3] ? "K" : "k") : (bps[2] ?? "").toUpperCase()}${bps[3] ? "i" : ""}b`;
  // "Mbit/s", "Mbits": a prefix letter then "bit" is bits. Words ("megabits") are handled by parse().
  s = s.replace(
    /^([\d.,_]+)\s*([kmgtp])(i?)bits?(\/s)?$/i,
    (_m, n, p, i) => `${n} ${p === "k" || p === "K" ? (i ? "K" : "k") : p.toUpperCase()}${i}b`,
  );
  if (!/[a-z]/i.test(s))
    throw new ToolError("no_unit", `"${raw}" needs a unit.`, {
      hint: 'Write the speed with a unit: "100 Mbps", "12.5 MB/s", "1 Gbps".',
    });
  const { bytes, unit } = parse(s, convention);
  return { Bps: bytes, bits: unit.bits };
}

/** "2h", "1h 30m", "90 min", "1:30:00", "45 s", "1.5 hours", "3 days" → seconds. */
function parseDuration(raw: string): number {
  const s = raw.trim().toLowerCase();
  const clock = /^(\d+):([0-5]?\d)(?::([0-5]?\d(?:\.\d+)?))?$/.exec(s);
  if (clock) {
    const [a, b, c] = [Number(clock[1]), Number(clock[2]), clock[3] === undefined ? undefined : Number(clock[3])];
    return c === undefined ? a * 3600 + b * 60 : a * 3600 + b * 60 + c;
  }
  const UNIT: Record<string, number> = {
    s: 1,
    sec: 1,
    second: 1,
    m: 60,
    min: 60,
    minute: 60,
    h: 3600,
    hr: 3600,
    hour: 3600,
    d: 86400,
    day: 86400,
  };
  let total = 0;
  let matched = "";
  for (const m of s.matchAll(/(\d+(?:\.\d+)?)\s*([a-z]+)/g)) {
    const u = (m[2] as string).replace(/s$/, "") || "s";
    const mult = UNIT[u] ?? UNIT[m[2] as string];
    if (!mult) throw new ToolError("bad_time", `Unknown time unit "${m[2]}".`, { hint: 'Use s, min, h or days, e.g. "1h 30m".' });
    total += Number(m[1]) * mult;
    matched += m[0];
  }
  if (!matched || matched.replace(/\s/g, "") !== s.replace(/\s/g, ""))
    throw new ToolError("bad_time", `Couldn't read "${raw}" as a duration.`, {
      hint: 'Try "2h", "1h 30m", "90 min" or "1:30:00".',
    });
  return total;
}

const speedText = (Bps: number) => `${fmt(Number(((Bps * 8) / 1e6).toPrecision(4)))} Mbps (${human(Bps, 1000)}/s)`;

export default defineTool({
  id: "transfer-time-calculator",
  name: "Transfer Time Calculator",
  short: "How long a download or upload takes, or the speed or size you need, with overhead.",
  category: "encoding",
  keywords: [
    "download time calculator",
    "upload time calculator",
    "transfer time calculator",
    "file transfer time",
    "bandwidth calculator",
    "mbps to mb/s",
    "how long to download",
  ],
  aliases: ["transfer-time", "download-time", "upload-time"],
  runtime: "pure",
  input: z.object({
    solve: z
      .enum(["time", "speed", "size"])
      .default("time")
      .describe("What to calculate: time from size and speed, the speed needed, or how much fits in a time"),
    size: z
      .string()
      .default("4.7 GB")
      .describe('File or data size: "4.7 GB", "700 MiB", "2 TB"')
      .meta({ placeholder: "4.7 GB", showWhen: { solve: ["time", "speed"] } }),
    speed: z
      .string()
      .default("100 Mbps")
      .describe('Connection speed: "100 Mbps", "1 Gbps", "12.5 MB/s"')
      .meta({ placeholder: "100 Mbps", showWhen: { solve: ["time", "size"] } }),
    time: z
      .string()
      .default("1h")
      .describe('Available time: "2h", "1h 30m", "90 min", "1:30:00"')
      .meta({ placeholder: "1h 30m", showWhen: { solve: ["speed", "size"] } }),
    overhead: z
      .number()
      .min(0)
      .max(90)
      .default(5)
      .describe("Protocol overhead in %: about 5 for wired TCP/IP, 10-30 for Wi-Fi or VPNs, 0 for raw line rate"),
    convention: z
      .enum(["si", "binary"])
      .default("si")
      .describe("How to read KB/MB/GB: powers of 1000 (networks, drives) or 1024 (Windows)"),
  }),
  output: z.object({
    summary: z.string(),
    time: z.string().describe("Transfer time, human-readable"),
    seconds: z.number().describe("Transfer time in seconds"),
    size: z.string().describe("Data size in SI and binary units"),
    bytes: z.number(),
    speed: z.string().describe("Line speed in Mbps and MB/s"),
    bitsPerSecond: z.number().describe("Line speed in bits per second"),
    effectiveSpeed: z.string().describe("Speed after overhead"),
    atOtherSpeeds: z
      .array(z.object({ speed: z.string(), time: z.string() }))
      .describe("Same size at common speeds, with the same overhead"),
    notes: z.array(z.string()),
  }),
  run({ solve, size, speed, time, overhead, convention }) {
    const eff = 1 - overhead / 100;
    const notes: string[] = [];
    let bytes: number;
    let Bps: number;
    let seconds: number;
    if (solve !== "size") {
      if (!size.trim()) throw new ToolError("empty_size", "Size is empty.", { hint: 'Type a size such as "4.7 GB".' });
      bytes = parse(size, convention).bytes;
    } else bytes = 0;
    if (solve !== "speed") {
      if (!speed.trim()) throw new ToolError("empty_speed", "Speed is empty.", { hint: 'Type a speed such as "100 Mbps".' });
      const sp = parseSpeed(speed, convention);
      Bps = sp.Bps;
      if (!sp.bits)
        notes.push(
          `Read "${speed.trim()}" as bytes per second. Internet plans are sold in bits per second (Mbps): 100 Mbps is 12.5 MB/s.`,
        );
    } else Bps = 0;
    if (solve !== "time") {
      if (!time.trim()) throw new ToolError("empty_time", "Time is empty.", { hint: 'Type a duration such as "2h".' });
      seconds = parseDuration(time);
      if (seconds <= 0) throw new ToolError("bad_time", "Time must be longer than zero.");
    } else seconds = 0;

    if (solve === "time") {
      if (Bps <= 0) throw new ToolError("bad_speed", "Speed must be greater than zero.");
      seconds = bytes / (Bps * eff);
    } else if (solve === "speed") {
      Bps = bytes / seconds / eff;
    } else {
      if (Bps <= 0) throw new ToolError("bad_speed", "Speed must be greater than zero.");
      bytes = Bps * eff * seconds;
    }
    if (!Number.isFinite(bytes) || !Number.isFinite(Bps) || !Number.isFinite(seconds) || bytes < 0)
      throw new ToolError("bad_input", "The numbers are out of range.");

    const sizeText = `${human(bytes, 1000)} (${human(bytes, 1024)})`;
    const LINKS: [string, number][] = [
      ["10 Mbps", 10e6],
      ["50 Mbps", 50e6],
      ["100 Mbps", 100e6],
      ["300 Mbps", 300e6],
      ["1 Gbps", 1e9],
      ["10 Gbps", 10e9],
    ];
    if (overhead === 0) notes.push("Overhead is 0: real transfers are slower than the line rate, typically by 5% or more.");
    if (solve === "speed" && Bps * 8 > 10e9)
      notes.push("That's faster than a 10 Gbps link: split the transfer or allow more time.");
    const summary =
      solve === "time"
        ? `${sizeText} at ${speed.trim()} takes about ${duration(seconds)}${overhead ? ` (with ${overhead}% overhead)` : ""}.`
        : solve === "speed"
          ? `To move ${sizeText} in ${duration(seconds)} you need at least ${speedText(Bps)}${overhead ? `, allowing ${overhead}% overhead` : ""}.`
          : `In ${duration(seconds)} at ${speed.trim()} you can move about ${sizeText}${overhead ? ` (with ${overhead}% overhead)` : ""}.`;
    return {
      summary,
      time: duration(seconds),
      seconds: Number(seconds.toFixed(3)),
      size: sizeText,
      bytes: Math.round(bytes),
      speed: speedText(Bps),
      bitsPerSecond: Math.round(Bps * 8),
      effectiveSpeed: speedText(Bps * eff),
      atOtherSpeeds: bytes > 0 ? LINKS.map(([s, bps]) => ({ speed: s, time: duration((bytes * 8) / (bps * eff)) })) : [],
      notes,
    };
  },
  examples: [
    {
      name: "A 4.7 GB file on 100 Mbps",
      input: { solve: "time", size: "4.7 GB", speed: "100 Mbps", overhead: 5 },
      expect: (o: unknown) => (o as Out).time === "6 min 36 s" && (o as Out).bitsPerSecond === 100_000_000,
    },
    {
      name: "Speed needed to upload 50 GB overnight (8 h)",
      input: { solve: "speed", size: "50 GB", time: "8h", overhead: 5 },
      expect: (o: unknown) => Math.round((o as Out).bitsPerSecond / 1e6) === 15,
    },
    {
      name: "How much moves in 10 minutes at 12.5 MB/s",
      input: { solve: "size", speed: "12.5 MB/s", time: "10 min", overhead: 0 },
      expect: (o: unknown) => (o as Out).bytes === 7_500_000_000,
    },
  ],
  related: ["byte-size-converter", "timestamp-converter", "iso8601-duration", "number-base"],
  seo: {
    title: "Transfer time calculator: download and upload time",
    description:
      "Work out how long a download or upload takes, the speed you need to finish in time, or how much data fits, with Mbps vs MB/s and protocol overhead handled.",
    intro:
      "Enter a size and a connection speed to get the transfer time, or switch modes to find the speed you need or how much data moves in a given time.",
    body: `## Three questions, one formula

Transfer time is size divided by throughput. This calculator solves that equation for whichever of the three you don't know:

- **Time:** how long will a 40 GB backup take on a 100 Mbps uplink?
- **Speed:** what bandwidth do I need to upload 50 GB overnight in 8 hours?
- **Size:** how much can I copy in 10 minutes at 12.5 MB/s?

It also shows the same size at common link speeds (10 Mbps to 10 Gbps), so you can see what an upgrade would buy.

## Bits versus bytes

Connection speeds are sold in **bits** per second (Mbps, Gbps), while file sizes are in **bytes**. There are 8 bits in a byte, so a 100 Mbps line moves at most 12.5 megabytes per second. The calculator reads \`Mbps\`, \`mbps\`, \`Mbit/s\` and \`megabits per second\` as bits, and \`MB/s\` as bytes, which is what browsers and download managers display. When a speed is read as bytes, a note says so, because mixing the two up is the usual reason an estimate is 8 times off.

Sizes can be SI (1 GB = 1,000,000,000 bytes, used by networks and drive makers) or binary (1 GiB = 1,073,741,824 bytes, which Windows shows as "GB"). Write \`GiB\` to be explicit, or switch the convention.

## Overhead

A real transfer never reaches the line rate. On wired Ethernet with a 1500-byte MTU, TCP/IP and Ethernet framing use roughly 5% of the bandwidth, so the default overhead is 5%. Wi-Fi, VPNs, TLS on small requests and congested links lose more, often 10 to 30%. Set overhead to 0 to see the theoretical best case. The result also shows the effective speed after overhead.

What overhead can't model: the other end's disk speed, server-side throttling, latency on many small files, and other traffic on the same line. Treat the result as the best you can expect on a clean link, and test with a real file when it matters.

## Input formats

Sizes like \`4.7 GB\`, \`700 MiB\` or \`2 TB\`; speeds like \`100 Mbps\`, \`1 Gbps\` or \`12.5 MB/s\`; times like \`2h\`, \`1h 30m\`, \`90 min\`, \`45 s\` or \`1:30:00\`. The same calculation is available offline in the terminal:

\`\`\`sh
npx toolshed-cli transfer-time --size "40 GB" --speed "20 Mbps"
npx toolshed-cli transfer-time --solve speed --size "50 GB" --time 8h
\`\`\`

For converting a size between units, use the [byte size converter](/tools/byte-size-converter/).`,
    faq: [
      {
        q: "How long does it take to download 1 GB at 100 Mbps?",
        a: "About 80 seconds at the raw line rate (1 GB is 8,000 megabits), and about 84 seconds with 5% protocol overhead. Real downloads are often slower because of the server or Wi-Fi.",
      },
      {
        q: "What is the difference between Mbps and MB/s?",
        a: "Mbps is megabits per second, used for connection speeds. MB/s is megabytes per second, used by download managers. Divide Mbps by 8 to get MB/s: 100 Mbps is 12.5 MB/s.",
      },
      {
        q: "Why is my download slower than the calculation?",
        a: "The calculation assumes the whole line is yours and the other end can keep up. Wi-Fi, VPNs, a busy server, other devices on the network and many small files all reduce throughput. Raise the overhead to model them.",
      },
      {
        q: "What overhead should I use?",
        a: "Around 5% for wired Ethernet, 10-30% for Wi-Fi, VPNs or long-distance links, and 0 to see the theoretical maximum.",
      },
    ],
  },
  since: "2026-12-11",
});
