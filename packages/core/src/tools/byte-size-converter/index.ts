import { z } from "zod";
import { defineTool } from "../../define";
import { ToolError } from "../../errors";
import { duration, fmt, human, parse, UNITS } from "./units";

export default defineTool({
  id: "byte-size-converter",
  name: "Byte Size Converter (KB, MB, GB, KiB, MiB)",
  short: "Convert bytes, KB, MB, GB and KiB, MiB, GiB, and bits and bytes, with download times.",
  category: "encoding",
  keywords: [
    "byte converter",
    "mb to gb",
    "kib vs kb",
    "gib to gb",
    "bits to bytes",
    "mbps to mb/s",
    "file size converter",
    "data size",
  ],
  aliases: ["bytes", "filesize", "data-size"],
  runtime: "pure",
  input: z.object({
    value: z.string().describe('Size with a unit: "1.5 GB", "512 MiB", "100 Mbps", "4096" (bytes)').meta({ placeholder: "1 TB" }),
    convention: z
      .enum(["si", "binary"])
      .default("si")
      .describe("How to read KB/MB/GB: SI powers of 1000 (drives, networks, macOS) or binary powers of 1024 (Windows, RAM)"),
  }),
  output: z.object({
    summary: z.string(),
    bytes: z.number(),
    decimal: z.string().describe("Best SI unit (powers of 1000)"),
    binary: z.string().describe("Best IEC unit (powers of 1024)"),
    table: z.array(z.object({ unit: z.string(), name: z.string(), value: z.string() })),
    transfer: z
      .array(z.object({ link: z.string(), time: z.string() }))
      .describe("Time to transfer at common link speeds, ignoring overhead"),
    notes: z.array(z.string()),
  }),
  primary: "value",
  run({ value, convention }) {
    if (!value.trim())
      throw new ToolError("empty_input", "Input is empty.", { hint: 'Type a size such as "1 TB" or "250 MiB".' });
    const { bytes, unit, ambiguous } = parse(value, convention);
    if (!Number.isFinite(bytes) || bytes < 0) throw new ToolError("bad_input", "Size must be a finite, non-negative number.");
    const table = UNITS.filter((u) => {
      const v = bytes / u.bytes;
      return u.unit === "B" || u.unit === "b" || (v >= 0.001 && v < 1e7);
    }).map((u) => ({ unit: u.unit, name: u.name, value: fmt(bytes / u.bytes) }));
    const bits = bytes * 8;
    const LINKS: [string, number][] = [
      ["10 Mbps", 10e6],
      ["100 Mbps", 100e6],
      ["1 Gbps", 1e9],
      ["10 Gbps", 10e9],
    ];
    const notes: string[] = [];
    if (ambiguous)
      notes.push(
        convention === "si"
          ? `Read "${value.trim()}" as SI (1 ${unit.unit} = ${fmt(unit.bytes)} bytes). Windows and RAM sizes use 1024; switch the convention if you meant ${unit.unit[0] === "k" ? "Ki" : `${unit.unit[0]}i`}B.`
          : `Read "${value.trim()}" as binary (1 ${unit.unit} = ${fmt(unit.bytes)} bytes), as Windows shows it.`,
      );
    if (unit.unit === "kb") notes.push('Lowercase "kb" is kilobits (1000 bits). For kilobytes write kB or KB.');
    if (unit.bits)
      notes.push("Network speeds are in bits: divide by 8 for bytes. 100 Mbps moves at most 12.5 MB/s before protocol overhead.");
    if (bytes >= 1e11 && !unit.unit.includes("i"))
      notes.push(
        `A drive sold as ${human(bytes, 1000)} shows as ${human(bytes, 1024).replace("i", "")} in Windows, which divides by 1024 but labels it GB/TB.`,
      );
    return {
      summary: `${value.trim()} = ${fmt(bytes)} bytes = ${human(bytes, 1000)} = ${human(bytes, 1024)}`,
      bytes,
      decimal: human(bytes, 1000),
      binary: human(bytes, 1024),
      table,
      transfer: LINKS.map(([link, bps]) => ({ link, time: duration(bits / bps) })),
      notes,
    };
  },
  examples: [
    {
      name: "Why a 1 TB drive shows 931 GB",
      input: { value: "1 TB" },
      expect: (o: unknown) => {
        const out = o as { bytes: number; binary: string; notes: string[] };
        return out.bytes === 1e12 && out.binary === "931.32 GiB" && out.notes.some((n) => n.includes("931.32 GB"));
      },
    },
    {
      name: "Network speed in bits",
      input: { value: "100 Mbps" },
      expect: (o: unknown) => (o as { bytes: number; decimal: string }).decimal === "12.5 MB",
    },
    {
      name: "Binary convention",
      input: { value: "512 MB", convention: "binary" },
      expect: (o: unknown) => (o as { bytes: number }).bytes === 536870912,
    },
  ],
  related: ["number-base", "css-unit-converter", "hex-encoder", "text-stats"],
  seo: {
    title: "Byte Size Converter - KB vs KiB, MB, GB, bits",
    description:
      "Convert between bytes, KB, MB, GB, TB and KiB, MiB, GiB, TiB, and bits and bytes. See why a 1 TB drive shows 931 GB, and how long a download takes.",
    intro:
      "Type a size such as 1.5 GB, 512 MiB or 100 Mbps and see it in every unit, decimal and binary, plus how long it takes to transfer at common link speeds.",
    body: `## KB or KiB: two meanings of "gigabyte"

There are two sets of units for data size, and they differ by up to 15% at the terabyte scale:

| Decimal (SI) | Bytes | Binary (IEC) | Bytes |
| --- | --- | --- | --- |
| 1 kB | 1,000 | 1 KiB | 1,024 |
| 1 MB | 1,000,000 | 1 MiB | 1,048,576 |
| 1 GB | 1,000,000,000 | 1 GiB | 1,073,741,824 |
| 1 TB | 10¹² | 1 TiB | 1,099,511,627,776 |

Drive makers, network speeds, macOS (since 10.6) and most Linux tools with \`--si\` use decimal units. Windows Explorer, RAM sizes and many programs divide by 1024 but still print "KB", "MB" and "GB". That's why a drive sold as 1 TB, which really is 10¹² bytes, shows up in Windows as about 931 GB: it is 931.32 GiB.

The tool reads "GB" as decimal by default. Switch the convention to binary to read it the way Windows does; "GiB" and the other IEC units always mean powers of 1024.

## Bits and bytes

A byte is 8 bits. Network and internet speeds are quoted in bits per second, with a lowercase b: Mbps or Mb/s. File sizes and download progress bars use bytes, with a capital B. So a 100 Mbps connection moves at most 12.5 MB per second, and less after TCP, TLS and Wi-Fi overhead, typically 5 to 10% on a good wired link.

The tool accepts "Mbps", "Mb/s" and "Mb" as megabits, and "MB" as megabytes. Lowercase "mb" is ambiguous; it's read as megabytes, the more common intent.

## Transfer times

The transfer table shows how long the size takes at 10 Mbps, 100 Mbps, 1 Gbps and 10 Gbps, using the raw line rate. Real transfers are slower because of protocol overhead and congestion, so treat the times as a lower bound.

## Accepted input

Numbers with or without a space before the unit, decimals, thousands separators and scientific notation all work: \`1.5GB\`, \`1,048,576\`, \`4.7e9 B\`, \`2^30\`, \`4 gigabytes\`, \`250 mebibytes\`. A number with no unit is bytes.`,
    faq: [
      {
        q: "Why does my 1 TB drive show as 931 GB?",
        a: "The drive holds 10^12 bytes (decimal TB). Windows divides by 1024 three times and labels the result GB, so it shows 931.32. Nothing is missing; it's the same number of bytes in a different unit.",
      },
      {
        q: "Is 1 MB 1000 or 1024 KB?",
        a: "Officially 1 MB is 1000 kB and 1 MiB is 1024 KiB (IEC 80000-13). In practice Windows and RAM vendors use MB to mean 1024 KB. This tool shows both and lets you choose how to read ambiguous input.",
      },
      {
        q: "How many MB per second is 100 Mbps?",
        a: "12.5 MB/s at most: divide megabits by 8 to get megabytes. Expect around 11 to 11.8 MB/s in real downloads because of protocol overhead.",
      },
    ],
  },
  since: "2026-12-10",
});
