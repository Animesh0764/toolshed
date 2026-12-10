import { z } from "zod";
import { defineTool } from "../../define";
import { ToolError } from "../../errors";

type Ctx = { root: number; parent: number; vw: number; vh: number };

/** px per unit, per CSS Values and Units Level 4 (1in = 96px). */
function pxPer(unit: string, c: Ctx): number | undefined {
  switch (unit) {
    case "px":
      return 1;
    case "rem":
      return c.root;
    case "em":
      return c.parent;
    case "%":
      return c.parent / 100;
    case "vw":
      return c.vw / 100;
    case "vh":
      return c.vh / 100;
    case "vmin":
      return Math.min(c.vw, c.vh) / 100;
    case "vmax":
      return Math.max(c.vw, c.vh) / 100;
    case "pt":
      return 96 / 72;
    case "pc":
      return 16;
    case "in":
      return 96;
    case "cm":
      return 96 / 2.54;
    case "mm":
      return 96 / 25.4;
    case "q":
      return 96 / 101.6;
    default:
      return undefined;
  }
}

const UNITS = ["px", "rem", "em", "%", "vw", "vh", "vmin", "vmax", "pt", "pc", "in", "cm", "mm", "Q"];
const ROUND = (n: number) => Number(n.toFixed(4)).toString();

export default defineTool({
  id: "css-unit-converter",
  name: "CSS Unit Converter (px, rem, em, vw)",
  short: "Convert CSS lengths between px, rem, em, %, vw, vh, pt and cm, with your base sizes.",
  category: "encoding",
  keywords: [
    "px to rem",
    "rem to px",
    "css unit converter",
    "px to em",
    "px to vw",
    "pt to px",
    "rem calculator",
    "fluid typography clamp",
  ],
  aliases: ["px2rem", "rem", "css-units"],
  runtime: "pure",
  input: z.object({
    value: z
      .string()
      .describe('CSS length, or several separated by spaces: "24px", "1.5rem", "16px 24px"')
      .meta({ placeholder: "24px" }),
    rootFontSize: z.number().positive().max(1000).default(16).describe("Root font size in px (html), used for rem"),
    parentFontSize: z.number().positive().max(1000).default(16).describe("Parent font size in px, used for em and %"),
    viewportWidth: z.number().positive().max(100000).default(1440).describe("Viewport width in px, used for vw"),
    viewportHeight: z.number().positive().max(100000).default(900).describe("Viewport height in px, used for vh"),
  }),
  output: z.object({
    summary: z.string(),
    px: z.number().describe("The first value in px"),
    table: z.array(z.object({ unit: z.string(), value: z.string() })).describe("The first value in every unit"),
    converted: z.array(z.object({ input: z.string(), px: z.string(), rem: z.string() })).describe("Every value as px and rem"),
    notes: z.array(z.string()),
  }),
  primary: "value",
  run({ value, rootFontSize, parentFontSize, viewportWidth, viewportHeight }) {
    const c: Ctx = { root: rootFontSize, parent: parentFontSize, vw: viewportWidth, vh: viewportHeight };
    const tokens = value
      .trim()
      .split(/[\s,]+/)
      .filter(Boolean);
    if (!tokens.length)
      throw new ToolError("empty_input", "Input is empty.", { hint: 'Type a length such as "24px" or "1.5rem".' });
    const notes: string[] = [];
    const parsed = tokens.map((t) => {
      const m = /^([+-]?(?:\d+(?:\.\d*)?|\.\d+))([a-zA-Z%]*)$/.exec(t);
      if (!m)
        throw new ToolError("bad_input", `"${t}" isn't a CSS length.`, {
          hint: "Use a number with a unit, such as 24px, 1.5rem or 50vw.",
        });
      let unit = (m[2] || "px").toLowerCase();
      if (!m[2])
        notes.push(
          `"${t}" has no unit; read as px. In CSS, a bare number is only valid for 0 and some properties like line-height.`,
        );
      const per = pxPer(unit, c);
      if (per === undefined)
        throw new ToolError("bad_unit", `Unknown or unsupported unit "${m[2]}".`, { hint: `Supported: ${UNITS.join(", ")}.` });
      if (unit === "q") unit = "Q";
      return { input: t, px: Number(m[1]) * per };
    });
    const first = parsed[0] as { input: string; px: number };
    const table = UNITS.map((u) => ({ unit: u, value: `${ROUND(first.px / (pxPer(u.toLowerCase(), c) as number))}${u}` }));
    if (/em$|%$/.test(first.input) && !/rem$/.test(first.input))
      notes.push(
        "em and % depend on the parent's font size (for font-size) or the element's own font size (for other properties). Set the parent size to match.",
      );
    if (rootFontSize !== 16)
      notes.push(
        `Root size ${rootFontSize}px: browsers default to 16px, and users can change it, which is why rem respects their setting.`,
      );
    return {
      summary:
        parsed.length === 1
          ? `${first.input} = ${ROUND(first.px)}px = ${ROUND(first.px / rootFontSize)}rem`
          : `${parsed.map((p) => `${ROUND(p.px / rootFontSize)}rem`).join(" ")} (from ${tokens.join(" ")})`,
      px: Number(first.px.toFixed(4)),
      table,
      converted: parsed.map((p) => ({ input: p.input, px: `${ROUND(p.px)}px`, rem: `${ROUND(p.px / rootFontSize)}rem` })),
      notes,
    };
  },
  examples: [
    {
      name: "px to rem",
      input: { value: "24px" },
      expect: (o: unknown) => {
        const out = o as { summary: string; table: { unit: string; value: string }[] };
        return out.summary === "24px = 24px = 1.5rem" && out.table.find((r) => r.unit === "pt")?.value === "18pt";
      },
    },
    {
      name: "A padding shorthand to rem",
      input: { value: "8px 12px 16px 24px" },
      expect: (o: unknown) => (o as { summary: string }).summary === "0.5rem 0.75rem 1rem 1.5rem (from 8px 12px 16px 24px)",
    },
    {
      name: "vw on a phone",
      input: { value: "50vw", viewportWidth: 390 },
      expect: (o: unknown) => (o as { px: number }).px === 195,
    },
  ],
  related: ["color-converter", "byte-size-converter", "number-base", "case-converter"],
  seo: {
    title: "CSS Unit Converter - px to rem, em, vw, pt",
    description:
      "Convert CSS lengths between px, rem, em, %, vw, vh, pt, cm and mm using your root font size and viewport. Converts whole shorthands like padding at once.",
    intro:
      "Type a CSS length, or a whole shorthand such as 8px 16px, and see it in px, rem, em, viewport units and print units, using your own root font size and viewport.",
    body: `## How the units relate

CSS has absolute units, which are fixed ratios of each other, and relative units, which depend on a font size or the viewport.

**Absolute units** are defined by the CSS Values and Units specification: \`1in = 96px = 72pt = 6pc = 2.54cm = 25.4mm = 101.6Q\`. A CSS pixel is a fixed fraction of an inch for layout purposes, not a device pixel, so on a high-density phone screen one CSS pixel spans two or three physical pixels.

**Font-relative units:**

- \`rem\` is relative to the root element's font size. Browsers default to 16px, so \`1rem = 16px\` unless your CSS or the user's browser settings change it.
- \`em\` is relative to the font size of the element itself, and for the \`font-size\` property, to the parent's. Nested \`em\` sizes compound: 1.2em inside 1.2em is 1.44 times the outer size.
- \`%\` for \`font-size\` is relative to the parent's font size; for widths it's relative to the containing block, which this tool doesn't know.

**Viewport units:** \`1vw\` is 1% of the viewport width and \`1vh\` 1% of its height; \`vmin\` and \`vmax\` use the smaller or larger side. On phones, \`vh\` uses the largest viewport (browser bars hidden); use \`svh\` or \`dvh\` when content must fit with the bars showing.

## Why rem for font sizes

If a user sets their browser's default font size to 20px because they find 16px hard to read, text sized in \`rem\` grows with it, while text in \`px\` stays fixed. That's why accessibility guidance favours \`rem\` for font sizes and often for spacing. Convert your design's pixel values here using the root size your CSS sets, usually 16.

## Converting shorthands

Paste a whole value such as \`8px 12px 16px 24px\` to convert every part at once; the summary line is ready to paste back as \`0.5rem 0.75rem 1rem 1.5rem\`. Values can be separated by spaces or commas.

## Avoid the 62.5% trick

Setting \`html { font-size: 62.5% }\` makes \`1rem = 10px\` for easy maths, but it forces you to reset body text to 1.6rem and breaks third-party components that assume 16px. If you use it, set the root size to 10 here.`,
    faq: [
      {
        q: "How many px is 1rem?",
        a: "16px by default, because browsers set the root font size to 16px. If your CSS sets html { font-size } to something else, or the user changes their browser's default, 1rem follows that value.",
      },
      {
        q: "What is the difference between em and rem?",
        a: "rem is always relative to the root font size, so it's predictable anywhere. em is relative to the current element's font size (the parent's, for font-size itself), so nested em values multiply.",
      },
      {
        q: "How do I convert px to pt?",
        a: "Multiply by 0.75: CSS defines 1pt as 1/72 inch and 1px as 1/96 inch, so 16px is 12pt. Points are mainly useful in print stylesheets.",
      },
    ],
  },
  since: "2026-12-10",
});
