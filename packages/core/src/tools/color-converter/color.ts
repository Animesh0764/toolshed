/**
 * Colour parsing and conversion: CSS hex, rgb(), hsl(), hwb(), oklab(), oklch() and named colours.
 * OKLab follows Björn Ottosson's reference (bottosson.github.io/posts/oklab); sRGB transfer per IEC 61966-2-1.
 */

export interface Rgba {
  r: number; // 0..1, may be out of range before clamping
  g: number;
  b: number;
  a: number; // 0..1
}

// CSS Color 4 named colours (css-color-4 §6.1).
const NAMED_RAW =
  "aliceblue:f0f8ff antiquewhite:faebd7 aqua:00ffff aquamarine:7fffd4 azure:f0ffff beige:f5f5dc bisque:ffe4c4 black:000000 blanchedalmond:ffebcd blue:0000ff blueviolet:8a2be2 brown:a52a2a burlywood:deb887 cadetblue:5f9ea0 chartreuse:7fff00 chocolate:d2691e coral:ff7f50 cornflowerblue:6495ed cornsilk:fff8dc crimson:dc143c cyan:00ffff darkblue:00008b darkcyan:008b8b darkgoldenrod:b8860b darkgray:a9a9a9 darkgreen:006400 darkgrey:a9a9a9 darkkhaki:bdb76b darkmagenta:8b008b darkolivegreen:556b2f darkorange:ff8c00 darkorchid:9932cc darkred:8b0000 darksalmon:e9967a darkseagreen:8fbc8f darkslateblue:483d8b darkslategray:2f4f4f darkslategrey:2f4f4f darkturquoise:00ced1 darkviolet:9400d3 deeppink:ff1493 deepskyblue:00bfff dimgray:696969 dimgrey:696969 dodgerblue:1e90ff firebrick:b22222 floralwhite:fffaf0 forestgreen:228b22 fuchsia:ff00ff gainsboro:dcdcdc ghostwhite:f8f8ff gold:ffd700 goldenrod:daa520 gray:808080 green:008000 greenyellow:adff2f grey:808080 honeydew:f0fff0 hotpink:ff69b4 indianred:cd5c5c indigo:4b0082 ivory:fffff0 khaki:f0e68c lavender:e6e6fa lavenderblush:fff0f5 lawngreen:7cfc00 lemonchiffon:fffacd lightblue:add8e6 lightcoral:f08080 lightcyan:e0ffff lightgoldenrodyellow:fafad2 lightgray:d3d3d3 lightgreen:90ee90 lightgrey:d3d3d3 lightpink:ffb6c1 lightsalmon:ffa07a lightseagreen:20b2aa lightskyblue:87cefa lightslategray:778899 lightslategrey:778899 lightsteelblue:b0c4de lightyellow:ffffe0 lime:00ff00 limegreen:32cd32 linen:faf0e6 magenta:ff00ff maroon:800000 mediumaquamarine:66cdaa mediumblue:0000cd mediumorchid:ba55d3 mediumpurple:9370db mediumseagreen:3cb371 mediumslateblue:7b68ee mediumspringgreen:00fa9a mediumturquoise:48d1cc mediumvioletred:c71585 midnightblue:191970 mintcream:f5fffa mistyrose:ffe4e1 moccasin:ffe4b5 navajowhite:ffdead navy:000080 oldlace:fdf5e6 olive:808000 olivedrab:6b8e23 orange:ffa500 orangered:ff4500 orchid:da70d6 palegoldenrod:eee8aa palegreen:98fb98 paleturquoise:afeeee palevioletred:db7093 papayawhip:ffefd5 peachpuff:ffdab9 peru:cd853f pink:ffc0cb plum:dda0dd powderblue:b0e0e6 purple:800080 rebeccapurple:663399 red:ff0000 rosybrown:bc8f8f royalblue:4169e1 saddlebrown:8b4513 salmon:fa8072 sandybrown:f4a460 seagreen:2e8b57 seashell:fff5ee sienna:a0522d silver:c0c0c0 skyblue:87ceeb slateblue:6a5acd slategray:708090 slategrey:708090 snow:fffafa springgreen:00ff7f steelblue:4682b4 tan:d2b48c teal:008080 thistle:d8bfd8 tomato:ff6347 turquoise:40e0d0 violet:ee82ee wheat:f5deb3 white:ffffff whitesmoke:f5f5f5 yellow:ffff00 yellowgreen:9acd32";

export const NAMED: Record<string, string> = Object.fromEntries(
  NAMED_RAW.split(" ").map((p) => p.split(":") as [string, string]),
);

const clamp01 = (x: number) => Math.min(1, Math.max(0, x));
export const round = (x: number, d: number) => {
  const f = 10 ** d;
  const v = Math.round(x * f) / f;
  return Object.is(v, -0) ? 0 : v;
};

const toLinear = (c: number) => (Math.abs(c) <= 0.04045 ? c / 12.92 : Math.sign(c) * ((Math.abs(c) + 0.055) / 1.055) ** 2.4);
const fromLinear = (c: number) =>
  Math.abs(c) <= 0.0031308 ? c * 12.92 : Math.sign(c) * (1.055 * Math.abs(c) ** (1 / 2.4) - 0.055);

export function rgbToOklab({ r, g, b }: Rgba): [number, number, number] {
  const lr = toLinear(r);
  const lg = toLinear(g);
  const lb = toLinear(b);
  const l = Math.cbrt(0.4122214708 * lr + 0.5363325363 * lg + 0.0514459929 * lb);
  const m = Math.cbrt(0.2119034982 * lr + 0.6806995451 * lg + 0.1073969566 * lb);
  const s = Math.cbrt(0.0883024619 * lr + 0.2817188376 * lg + 0.6299787005 * lb);
  return [
    0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s,
    1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s,
    0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s,
  ];
}

export function oklabToRgb(L: number, A: number, B: number, a = 1): Rgba {
  const l = (L + 0.3963377774 * A + 0.2158037573 * B) ** 3;
  const m = (L - 0.1055613458 * A - 0.0638541728 * B) ** 3;
  const s = (L - 0.0894841775 * A - 1.291485548 * B) ** 3;
  return {
    r: fromLinear(4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s),
    g: fromLinear(-1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s),
    b: fromLinear(-0.0041960863 * l - 0.7034186147 * m + 1.707614701 * s),
    a,
  };
}

export function rgbToHsl({ r, g, b }: Rgba): [number, number, number] {
  const max = Math.max(r, g, b);
  const min = Math.min(r, g, b);
  const l = (max + min) / 2;
  const d = max - min;
  if (d === 0) return [0, 0, l * 100];
  const s = d / (1 - Math.abs(2 * l - 1));
  let h = max === r ? ((g - b) / d) % 6 : max === g ? (b - r) / d + 2 : (r - g) / d + 4;
  h *= 60;
  if (h < 0) h += 360;
  return [h, s * 100, l * 100];
}

function hslToRgb(h: number, s: number, l: number, a: number): Rgba {
  const f = (n: number) => {
    const k = (n + h / 30) % 12;
    const c = s * Math.min(l, 1 - l);
    return l - c * Math.max(-1, Math.min(k - 3, 9 - k, 1));
  };
  return { r: f(0), g: f(8), b: f(4), a };
}

function hwbToRgb(h: number, w: number, bl: number, a: number): Rgba {
  if (w + bl >= 1) {
    const g = w / (w + bl);
    return { r: g, g, b: g, a };
  }
  const { r, g, b } = hslToRgb(h, 1, 0.5, a);
  const k = 1 - w - bl;
  return { r: r * k + w, g: g * k + w, b: b * k + w, a };
}

type M3 = [[number, number, number], [number, number, number], [number, number, number]];
const mul = (m: M3, [x, y, z]: [number, number, number]): [number, number, number] =>
  m.map((r) => r[0] * x + r[1] * y + r[2] * z) as [number, number, number];

// CSS Color 4 sample code (w3.org/TR/css-color-4/#color-conversion-code): sRGB ↔ XYZ D65, Bradford D65 ↔ D50.
const LIN_SRGB_TO_XYZ: M3 = [
  [0.41239079926595934, 0.357584339383878, 0.1804807884018343],
  [0.21263900587151027, 0.715168678767756, 0.07219231536073371],
  [0.01933081871559182, 0.11919477979462598, 0.9505321522496607],
];
const XYZ_TO_LIN_SRGB: M3 = [
  [3.2409699419045226, -1.537383177570094, -0.4986107602930034],
  [-0.9692436362808796, 1.8759675015077202, 0.04155505740717559],
  [0.05563007969699366, -0.20397695888897652, 1.0569715142428786],
];
const D65_TO_D50: M3 = [
  [1.0479298208405488, 0.022946793341019088, -0.05019222954313557],
  [0.029627815688159344, 0.990434484573249, -0.01707382502938514],
  [-0.009243058152591178, 0.015055144896577895, 0.7518742899580008],
];
const D50_TO_D65: M3 = [
  [0.9554734527042182, -0.023098536874261423, 0.0632593086610217],
  [-0.028369706963208136, 1.0099954580058226, 0.021041398966943008],
  [0.012314001688319899, -0.020507696433477912, 1.3303659366080753],
];
const D50_WHITE: [number, number, number] = [0.3457 / 0.3585, 1, (1 - 0.3457 - 0.3585) / 0.3585];
const EPS = 216 / 24389;
const KAPPA = 24389 / 27;

/** CIE Lab (D50, as CSS lab() uses): L 0–100, a and b unbounded. */
export function rgbToLab({ r, g, b }: Rgba): [number, number, number] {
  const xyz = mul(D65_TO_D50, mul(LIN_SRGB_TO_XYZ, [toLinear(r), toLinear(g), toLinear(b)]));
  const f = xyz.map((v, i) => {
    const t = v / (D50_WHITE[i] as number);
    return t > EPS ? Math.cbrt(t) : (KAPPA * t + 16) / 116;
  }) as [number, number, number];
  return [116 * f[1] - 16, 500 * (f[0] - f[1]), 200 * (f[1] - f[2])];
}

export function labToRgb(L: number, A: number, B: number, a = 1): Rgba {
  const fy = (L + 16) / 116;
  const fx = A / 500 + fy;
  const fz = fy - B / 200;
  const xyz50: [number, number, number] = [
    (fx ** 3 > EPS ? fx ** 3 : (116 * fx - 16) / KAPPA) * D50_WHITE[0],
    (L > KAPPA * EPS ? fy ** 3 : L / KAPPA) * D50_WHITE[1],
    (fz ** 3 > EPS ? fz ** 3 : (116 * fz - 16) / KAPPA) * D50_WHITE[2],
  ];
  const [lr, lg, lb] = mul(XYZ_TO_LIN_SRGB, mul(D50_TO_D65, xyz50));
  return { r: fromLinear(lr), g: fromLinear(lg), b: fromLinear(lb), a };
}

export function rgbToHwb(c: Rgba): [number, number, number] {
  const [h] = rgbToHsl(c);
  const w = Math.min(c.r, c.g, c.b);
  const bl = 1 - Math.max(c.r, c.g, c.b);
  return [h, w * 100, bl * 100];
}

/** Naive device CMYK (no ICC profile), the formula most design tools show for screen colours. */
export function rgbToCmyk({ r, g, b }: Rgba): [number, number, number, number] {
  const k = 1 - Math.max(r, g, b);
  if (k >= 1) return [0, 0, 0, 100];
  return [((1 - r - k) / (1 - k)) * 100, ((1 - g - k) / (1 - k)) * 100, ((1 - b - k) / (1 - k)) * 100, k * 100];
}

/** Number with optional %, deg, turn, rad or grad, or "none" (treated as 0). */
function num(tok: string, pctScale: number, kind: "plain" | "angle" = "plain"): number {
  if (tok === "none") return 0;
  const m = /^([-+]?(?:\d+\.?\d*|\.\d+)(?:e[-+]?\d+)?)(%|deg|turn|rad|grad)?$/i.exec(tok);
  if (!m) throw new Error(`"${tok}" isn't a number`);
  const v = Number(m[1]);
  const u = (m[2] ?? "").toLowerCase();
  if (u === "%") return (v / 100) * pctScale;
  if (kind === "angle") {
    if (u === "turn") return v * 360;
    if (u === "rad") return (v * 180) / Math.PI;
    if (u === "grad") return v * 0.9;
  } else if (u && u !== "%") throw new Error(`"${tok}" has an unexpected unit`);
  return v;
}

export type InputFormat = "hex" | "rgb" | "hsl" | "hwb" | "lab" | "lch" | "oklab" | "oklch" | "cmyk" | "named";

export function parseColor(input: string): { rgba: Rgba; format: InputFormat } {
  const s = input.trim().toLowerCase().replace(/;$/, "");
  if (NAMED[s]) return { rgba: parseColor(`#${NAMED[s]}`).rgba, format: "named" };
  if (s === "transparent") return { rgba: { r: 0, g: 0, b: 0, a: 0 }, format: "named" };
  const hex = /^#?([0-9a-f]{3,4}|[0-9a-f]{6}|[0-9a-f]{8})$/.exec(s);
  if (hex) {
    let h = hex[1] as string;
    if (h.length <= 4) h = [...h].map((c) => c + c).join("");
    const n = (i: number) => Number.parseInt(h.slice(i, i + 2), 16) / 255;
    return { rgba: { r: n(0), g: n(2), b: n(4), a: h.length === 8 ? n(6) : 1 }, format: "hex" };
  }
  const cmyk = /^(?:device-)?cmyk\(\s*(.*)\s*\)$/.exec(s);
  if (cmyk) {
    const parts = (cmyk[1] as string).split(/[\s,/]+/).filter(Boolean);
    if (parts.length !== 4) throw new Error("cmyk() needs 4 values");
    // Bare numbers are percentages (cmyk(0, 50, 100, 0)); fractions below 1 with a dot (0.5) are read as 0–1.
    const [c, m, y, k] = parts.map((p) => {
      const v = /%$/.test(p) ? num(p, 1) : Number(p) <= 1 && p.includes(".") ? num(p, 1) : num(p, 1) / 100;
      return clamp01(v);
    }) as [number, number, number, number];
    return { rgba: { r: (1 - c) * (1 - k), g: (1 - m) * (1 - k), b: (1 - y) * (1 - k), a: 1 }, format: "cmyk" };
  }
  const fn = /^(rgba?|hsla?|hwb|lab|lch|oklab|oklch)\(\s*(.*)\s*\)$/.exec(s);
  if (!fn) throw new Error("not a recognised colour");
  const name = (fn[1] === "rgba" || fn[1] === "hsla" ? (fn[1] as string).slice(0, 3) : fn[1]) as
    | "rgb"
    | "hsl"
    | "hwb"
    | "lab"
    | "lch"
    | "oklab"
    | "oklch";
  const body = fn[2] as string;
  const [main = "", alphaSlash] = body.split("/").map((x) => x.trim());
  let toks = main.includes(",") ? main.split(",").map((x) => x.trim()) : main.split(/\s+/);
  let alphaTok = alphaSlash;
  if (!alphaTok && toks.length === 4) {
    alphaTok = toks[3];
    toks = toks.slice(0, 3);
  }
  if (toks.length !== 3) throw new Error(`${name}() needs 3 values`);
  const a = alphaTok === undefined ? 1 : clamp01(num(alphaTok, 1));
  const [t0, t1, t2] = toks as [string, string, string];
  switch (name) {
    case "rgb":
      return { rgba: { r: num(t0, 255) / 255, g: num(t1, 255) / 255, b: num(t2, 255) / 255, a }, format: "rgb" };
    case "hsl":
      return {
        rgba: hslToRgb(((num(t0, 360, "angle") % 360) + 360) % 360, clamp01(num(t1, 100) / 100), clamp01(num(t2, 100) / 100), a),
        format: "hsl",
      };
    case "hwb":
      return {
        rgba: hwbToRgb(((num(t0, 360, "angle") % 360) + 360) % 360, clamp01(num(t1, 100) / 100), clamp01(num(t2, 100) / 100), a),
        format: "hwb",
      };
    case "lab":
      return { rgba: labToRgb(num(t0, 100), num(t1, 125), num(t2, 125), a), format: "lab" };
    case "lch": {
      const L = num(t0, 100);
      const C = Math.max(0, num(t1, 150));
      const H = (num(t2, 360, "angle") * Math.PI) / 180;
      return { rgba: labToRgb(L, C * Math.cos(H), C * Math.sin(H), a), format: "lch" };
    }
    case "oklab":
      return { rgba: oklabToRgb(num(t0, 1), num(t1, 0.4), num(t2, 0.4), a), format: "oklab" };
    case "oklch": {
      const L = num(t0, 1);
      const C = Math.max(0, num(t1, 0.4));
      const H = (num(t2, 360, "angle") * Math.PI) / 180;
      return { rgba: oklabToRgb(L, C * Math.cos(H), C * Math.sin(H), a), format: "oklch" };
    }
  }
}

export function inGamut({ r, g, b }: Rgba): boolean {
  const e = 1e-4;
  return [r, g, b].every((c) => c >= -e && c <= 1 + e);
}

export function clampRgb(c: Rgba): Rgba {
  return { r: clamp01(c.r), g: clamp01(c.g), b: clamp01(c.b), a: c.a };
}

export const to255 = (c: number) => Math.round(clamp01(c) * 255);

/** WCAG 2.x relative luminance (w3.org/TR/WCAG22/#dfn-relative-luminance). */
export function luminance({ r, g, b }: Rgba): number {
  return 0.2126 * toLinear(r) + 0.7152 * toLinear(g) + 0.0722 * toLinear(b);
}

export function contrastRatio(fg: Rgba, bg: Rgba): number {
  const a = luminance(fg);
  const b = luminance(bg);
  return (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05);
}

/** Composite a translucent colour over an opaque background (in sRGB, as browsers do). */
export function over(fg: Rgba, bg: Rgba): Rgba {
  return { r: fg.r * fg.a + bg.r * (1 - fg.a), g: fg.g * fg.a + bg.g * (1 - fg.a), b: fg.b * fg.a + bg.b * (1 - fg.a), a: 1 };
}
