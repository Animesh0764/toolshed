import { z } from "zod";
import { defineTool } from "../../define";
import { ToolError } from "../../errors";
import {
  clampRgb,
  contrastRatio,
  inGamut,
  NAMED,
  over,
  parseColor,
  type Rgba,
  rgbToCmyk,
  rgbToHsl,
  rgbToHwb,
  rgbToLab,
  rgbToOklab,
  round,
  to255,
} from "./color";

const WHITE: Rgba = { r: 1, g: 1, b: 1, a: 1 };
const BLACK: Rgba = { r: 0, g: 0, b: 0, a: 1 };

const hex2 = (c: number) => to255(c).toString(16).padStart(2, "0");
const pct = (x: number) => `${round(x, 2)}%`;

function check(fg: Rgba, bg: Rgba, against: string) {
  const ratio = round(contrastRatio(fg, bg), 2);
  return {
    against,
    ratio,
    aaNormal: ratio >= 4.5,
    aaLarge: ratio >= 3,
    aaaNormal: ratio >= 7,
    aaaLarge: ratio >= 4.5,
  };
}

export default defineTool({
  id: "color-converter",
  name: "Color Converter & Contrast Checker",
  short: "Convert colours between hex, RGB, HSL, HWB, Lab, LCH, OKLCH and CMYK; check contrast.",
  category: "encoding",
  keywords: [
    "color converter",
    "hex to rgb",
    "rgb to hex",
    "hex to oklch",
    "hsl to hex",
    "contrast checker",
    "wcag contrast ratio",
    "oklch converter",
    "hex to cmyk",
    "lab color converter",
  ],
  aliases: ["color", "colour"],
  runtime: "pure",
  input: z.object({
    color: z
      .string()
      .describe("A colour: hex, rgb(), hsl(), hwb(), lab(), lch(), oklab(), oklch(), cmyk() or a CSS name")
      .meta({ widget: "text", placeholder: "#7c9cff" }),
    background: z
      .string()
      .default("")
      .describe("Background to check contrast against (optional; white and black are always checked)")
      .meta({ widget: "text", placeholder: "#0b0c0e" }),
  }),
  output: z.object({
    summary: z.string(),
    hex: z.string(),
    rgb: z.string(),
    hsl: z.string(),
    oklch: z.string(),
    oklab: z.string(),
    hwb: z.string(),
    lab: z.string().describe("CIE Lab (D50), as CSS lab()"),
    lch: z.string().describe("CIE LCH (D50), as CSS lch()"),
    cmyk: z.string().describe("Naive device CMYK (no colour profile)"),
    name: z.string().nullable(),
    inputFormat: z.string(),
    swatchSvg: z.string(),
    contrast: z.array(
      z.object({
        against: z.string(),
        ratio: z.number(),
        aaNormal: z.boolean(),
        aaLarge: z.boolean(),
        aaaNormal: z.boolean(),
        aaaLarge: z.boolean(),
      }),
    ),
    warnings: z.array(z.string()),
  }),
  primary: "color",
  run({ color, background }) {
    if (!color.trim())
      throw new ToolError("empty_input", "Enter a color.", {
        hint: "For example #7c9cff, rgb(124 156 255), hsl(225 100% 74%) or oklch(70% 0.15 270).",
      });
    const parse = (s: string, what: string) => {
      try {
        return parseColor(s);
      } catch (e) {
        throw new ToolError("parse_error", `Couldn't read the ${what} "${s.trim()}": ${(e as Error).message}.`, {
          hint: "Use hex (#rgb, #rrggbb, #rrggbbaa), rgb(), hsl(), hwb(), lab(), lch(), oklab(), oklch(), cmyk() or a CSS color name.",
        });
      }
    };
    const { rgba: raw, format } = parse(color, "color");
    const warnings: string[] = [];
    if (format === "cmyk")
      warnings.push(
        "CMYK was converted with the simple formula, without a print profile. Printed colours depend on the paper and press profile (for example FOGRA39 or GRACoL), so treat this as a screen preview.",
      );
    if (!inGamut(raw))
      warnings.push(
        "This color is outside the sRGB gamut, so hex, RGB and HSL show the nearest sRGB color (clipped). Browsers on wide-gamut screens can show the original OKLCH/OKLab value.",
      );
    const c = clampRgb(raw);
    const alpha = c.a < 1;
    const [L, A, B] = rgbToOklab(format === "oklch" || format === "oklab" || format === "lab" || format === "lch" ? raw : c);
    const C = Math.sqrt(A * A + B * B);
    let H = (Math.atan2(B, A) * 180) / Math.PI;
    if (H < 0) H += 360;
    const achromatic = C < 0.0002;
    const [h, s, l] = rgbToHsl(c);
    const a = round(c.a, 3);
    const hex = `#${hex2(c.r)}${hex2(c.g)}${hex2(c.b)}${alpha ? hex2(c.a) : ""}`;
    const rgb = alpha
      ? `rgba(${to255(c.r)}, ${to255(c.g)}, ${to255(c.b)}, ${a})`
      : `rgb(${to255(c.r)}, ${to255(c.g)}, ${to255(c.b)})`;
    const hsl = alpha ? `hsla(${round(h, 1)}, ${pct(s)}, ${pct(l)}, ${a})` : `hsl(${round(h, 1)}, ${pct(s)}, ${pct(l)})`;
    const slashA = alpha ? ` / ${a}` : "";
    const oklch = `oklch(${pct(L * 100)} ${round(C, 4)} ${achromatic ? 0 : round(H, 2)}${slashA})`;
    const oklab = `oklab(${pct(L * 100)} ${round(A, 4)} ${round(B, 4)}${slashA})`;
    const wide = format === "oklch" || format === "oklab" || format === "lab" || format === "lch";
    const [lL, la, lb] = rgbToLab(wide ? raw : c);
    const lC = Math.sqrt(la * la + lb * lb);
    let lH = (Math.atan2(lb, la) * 180) / Math.PI;
    if (lH < 0) lH += 360;
    const lab = `lab(${pct(lL)} ${round(la, 2)} ${round(lb, 2)}${slashA})`;
    const lch = `lch(${pct(lL)} ${round(lC, 2)} ${lC < 0.0015 ? 0 : round(lH, 2)}${slashA})`;
    const [hh, ww, bb] = rgbToHwb(c);
    const hwb = `hwb(${round(hh, 1)} ${pct(ww)} ${pct(bb)}${slashA})`;
    const cmyk = `cmyk(${rgbToCmyk(c)
      .map((v) => pct(v))
      .join(" ")})`;
    const plainHex = hex.slice(1, 7);
    const name = alpha ? null : (Object.keys(NAMED).find((n) => NAMED[n] === plainHex && !n.includes("grey")) ?? null);

    const contrast = [];
    let bg: Rgba | undefined;
    if (background.trim()) {
      bg = parse(background, "background").rgba;
      if (bg.a < 1) {
        warnings.push("The background is translucent; it was placed over white for the contrast check.");
        bg = over(clampRgb(bg), WHITE);
      }
      bg = clampRgb(bg);
    }
    const fgOn = (b: Rgba) => (alpha ? over(c, b) : c);
    if (bg) contrast.push(check(fgOn(bg), bg, background.trim()));
    contrast.push(check(fgOn(WHITE), WHITE, "white"), check(fgOn(BLACK), BLACK, "black"));
    if (alpha) warnings.push("The color is translucent; contrast is measured after placing it over each background.");

    const swatch = `#${plainHex}`;
    const bgHex = bg ? `#${hex2(bg.r)}${hex2(bg.g)}${hex2(bg.b)}` : "#ffffff";
    const swatchSvg = `<svg xmlns="http://www.w3.org/2000/svg" width="240" height="96" viewBox="0 0 240 96"><rect width="120" height="96" fill="${swatch}"${alpha ? ` fill-opacity="${a}"` : ""}/><rect x="120" width="120" height="96" fill="${bgHex}"/><text x="180" y="58" font-family="sans-serif" font-size="28" font-weight="600" text-anchor="middle" fill="${swatch}"${alpha ? ` fill-opacity="${a}"` : ""}>Aa</text></svg>`;

    const best = contrast.slice(-2).reduce((x, y) => (y.ratio > x.ratio ? y : x));
    const lead = contrast[0] as ReturnType<typeof check>;
    return {
      summary: `${hex} · ${oklch}${bg ? ` · ${lead.ratio}:1 on ${lead.against}${lead.aaNormal ? " (AA)" : lead.aaLarge ? " (AA large text only)" : " (fails AA)"}` : ` · best text on ${best.against} (${best.ratio}:1)`}`,
      hex,
      rgb,
      hsl,
      oklch,
      oklab,
      hwb,
      lab,
      lch,
      cmyk,
      name,
      inputFormat: format,
      swatchSvg,
      contrast,
      warnings,
    };
  },
  examples: [
    {
      name: "Hex to every format",
      input: { color: "#ff0000" },
      expect: (o: unknown) => {
        const out = o as { rgb: string; hsl: string; oklch: string; name: string };
        return (
          out.rgb === "rgb(255, 0, 0)" &&
          out.hsl === "hsl(0, 100%, 50%)" &&
          out.oklch === "oklch(62.8% 0.2577 29.23)" &&
          out.name === "red"
        );
      },
    },
    {
      name: "Contrast on a dark background",
      input: { color: "#7f838d", background: "#0b0c0e" },
      expect: (o: unknown) => {
        const c = (o as { contrast: { ratio: number; aaNormal: boolean }[] }).contrast[0];
        return c?.ratio === 5.16 && c.aaNormal === true;
      },
    },
    {
      name: "OKLCH with alpha",
      input: { color: "oklch(70% 0.15 270 / 50%)" },
      expect: (o: unknown) => (o as { hex: string }).hex.length === 9,
    },
  ],
  related: ["number-base", "hex-encoder", "unicode-inspector", "case-converter"],
  seo: {
    title: "Color Converter - hex, RGB, HSL, OKLCH and contrast",
    description:
      "Convert any CSS color between hex, RGB, HSL, OKLCH and OKLab, see its name, and check WCAG contrast against white, black or your background. Runs locally.",
    intro:
      "Paste a color in any CSS format to get it in every other format, plus its WCAG contrast ratio against white, black and an optional background. Everything is computed in your browser.",
    body: `## Formats

The converter reads every color syntax CSS supports for sRGB and OKLab colors:

- **Hex**: \`#rgb\`, \`#rgba\`, \`#rrggbb\` and \`#rrggbbaa\`.
- **rgb() and hsl()**, in both the legacy comma syntax (\`rgb(124, 156, 255)\`) and the modern space syntax with an optional slash alpha (\`rgb(124 156 255 / 50%)\`).
- **hwb()**, **lab()**, **lch()**, **oklab()** and **oklch()**, with percentages, \`deg\`, \`turn\` and \`rad\` units and \`none\` components.
- **cmyk()** (or \`device-cmyk()\`), as percentages: \`cmyk(0% 50% 100% 0%)\` or \`cmyk(0, 50, 100, 0)\`.
- **The 148 CSS named colors**, such as \`rebeccapurple\`, and \`transparent\`.

The output gives hex, rgb(), hsl(), hwb(), lab(), lch(), oklch(), oklab() and CMYK, plus the CSS name when the color matches one exactly.

## Lab, LCH and CMYK

\`lab()\` and \`lch()\` are CIE Lab and its polar form, with the D50 white point that CSS Color 4 specifies, so the values match what browsers and design tools such as Figma's color picker report. The conversion goes sRGB → linear light → XYZ D65 → Bradford adaptation to D50 → Lab, using the matrices from the CSS Color 4 specification. CMYK is the plain device formula (K = 1 − max(R, G, B)) that most design tools show for screen colors; it isn't a print conversion, because real CMYK depends on the paper and press profile.

## Why OKLCH

OKLCH describes a color by lightness, chroma and hue in a perceptually uniform space: two colors with the same L look equally light, which isn't true in HSL (\`hsl(60 100% 50%)\` yellow looks far lighter than \`hsl(240 100% 50%)\` blue). That makes OKLCH good for design tokens and palettes: change L for lighter and darker steps, keep C and H, and the steps look even. All current browsers support \`oklch()\`.

OKLCH can describe colors outside the sRGB gamut. When you enter one, the tool warns you and shows the nearest sRGB color for hex, RGB and HSL, while the OKLCH and OKLab values keep the original.

## Contrast checking

The contrast ratio is calculated with the WCAG 2.2 formula from relative luminance, from 1:1 (identical) to 21:1 (black on white). WCAG level AA needs **4.5:1** for normal text and **3:1** for large text (24px, or 18.66px bold) and UI components; AAA needs 7:1 and 4.5:1. Translucent colors are placed over each background first, as a browser would draw them.

The tool always checks against white and black, which tells you which text color works on top of this color; add a background to check a specific pair.

## Precision

Conversions use the reference OKLab matrices from Björn Ottosson, who designed the space, and the sRGB transfer function from IEC 61966-2-1, the same math browsers use. Values are rounded for display: 2 decimal places for percentages and hue, 4 for chroma and OKLab a and b.`,
    faq: [
      {
        q: "How do I convert hex to RGB?",
        a: "Split the 6 hex digits into three pairs and convert each from base 16: #7c9cff is 7c=124, 9c=156, ff=255, so rgb(124, 156, 255). Paste any hex code here to get it instantly, along with HSL and OKLCH.",
      },
      {
        q: "What contrast ratio do I need for accessible text?",
        a: "WCAG 2.2 level AA requires at least 4.5:1 for normal text and 3:1 for large text and interface components. Level AAA requires 7:1 for normal text.",
      },
      {
        q: "What is OKLCH in CSS?",
        a: "oklch(L C H) is a CSS color function using lightness (0 to 100%), chroma (about 0 to 0.4) and hue (0 to 360 degrees) in the perceptually uniform OKLab space, so equal changes in lightness look equal.",
      },
    ],
  },
  since: "2026-12-08",
});
