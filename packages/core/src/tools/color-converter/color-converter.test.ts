import { describe, expect, it } from "vitest";
import { createFixedContext } from "../../context";
import { runTool } from "../../run";
import { contrastRatio, parseColor, rgbToOklab } from "./color";
import tool from "./index";

type Out = {
  hex: string;
  rgb: string;
  hsl: string;
  oklch: string;
  oklab: string;
  name: string | null;
  inputFormat: string;
  contrast: { against: string; ratio: number; aaNormal: boolean; aaLarge: boolean }[];
  warnings: string[];
};
const run = (color: string, background = "") => runTool(tool, { color, background }, createFixedContext());
const out = async (color: string, background = "") => {
  const r = await run(color, background);
  if (!r.ok) throw new Error(r.error.message);
  return r.output as Out;
};

describe("OKLab reference values (sRGB primaries, from the css-color-4 sample code / Ottosson)", () => {
  const cases: [string, [number, number, number]][] = [
    ["#ff0000", [0.627955, 0.224863, 0.125846]],
    ["#00ff00", [0.86644, -0.233888, 0.179498]],
    ["#0000ff", [0.452014, -0.032457, -0.311528]],
    ["#ffffff", [1, 0, 0]],
  ];
  for (const [hex, want] of cases)
    it(hex, () => {
      const got = rgbToOklab(parseColor(hex).rgba);
      for (const [i, v] of got.entries()) expect(v).toBeCloseTo(want[i] as number, 4);
    });
});

describe("WCAG contrast", () => {
  const ratio = (a: string, b: string) => contrastRatio(parseColor(a).rgba, parseColor(b).rgba);
  it("matches known pairs", () => {
    expect(ratio("#000", "#fff")).toBeCloseTo(21, 5);
    expect(ratio("#777777", "#fff")).toBeCloseTo(4.48, 2);
    expect(ratio("#767676", "#fff")).toBeCloseTo(4.54, 2);
    expect(ratio("#fff", "#fff")).toBe(1);
  });
});

describe("color-converter", () => {
  it("rejects empty and unreadable input with hints", async () => {
    for (const c of ["", "#12345", "rgb(1, 2)", "notacolor", "hsl(10 20px 30%)"]) {
      const r = await run(c);
      expect(r.ok, c).toBe(false);
      if (!r.ok) expect(r.error.hint).toBeTruthy();
    }
  });

  it("reads every syntax to the same color", async () => {
    for (const c of [
      "#7c9cff",
      "7C9CFF",
      "rgb(124, 156, 255)",
      "rgb(124 156 255)",
      "rgba(124,156,255,1)",
      "hsl(225.3 100% 74.3%)",
    ])
      expect((await out(c)).hex, c).toBe("#7c9cff");
    expect((await out("#f00")).hex).toBe("#ff0000");
    expect((await out("rebeccapurple")).hex).toBe("#663399");
    expect((await out("hwb(0 0% 0%)")).hex).toBe("#ff0000");
    expect((await out("hsl(0.5turn 100% 50%)")).hex).toBe("#00ffff");
  });

  it("round-trips through OKLCH and OKLab", async () => {
    for (const hex of ["#7c9cff", "#3ecf8e", "#0b0c0e", "#f5b84a"]) {
      const o = await out(hex);
      expect((await out(o.oklch)).hex, o.oklch).toBe(hex);
      expect((await out(o.oklab)).hex, o.oklab).toBe(hex);
    }
  });

  it("handles alpha in every format", async () => {
    const o = await out("#7c9cff80");
    expect(o.rgb).toBe("rgba(124, 156, 255, 0.502)");
    expect(o.oklch).toMatch(/ \/ 0\.502\)$/);
    expect((await out("rgb(124 156 255 / 50%)")).hex).toBe("#7c9cff80");
    expect(o.warnings.join()).toMatch(/translucent/);
  });

  it("names exact CSS colors and prefers gray over grey", async () => {
    expect((await out("#808080")).name).toBe("gray");
    expect((await out("#00ffff")).name).toBe("aqua");
    expect((await out("#123456")).name).toBeNull();
  });

  it("warns when an OKLCH color is outside sRGB but keeps its OKLCH value", async () => {
    const o = await out("oklch(70% 0.35 150)");
    expect(o.warnings.join()).toMatch(/outside the sRGB gamut/);
    expect(o.oklch).toBe("oklch(70% 0.35 150)");
  });

  it("checks contrast against white, black and an optional background", async () => {
    const o = await out("#767676", "white");
    expect(o.contrast.map((c) => c.against)).toEqual(["white", "white", "black"]);
    expect(o.contrast[0]).toMatchObject({ aaNormal: true, aaLarge: true });
    expect((await out("#777777")).contrast[0]).toMatchObject({ against: "white", aaNormal: false, aaLarge: true });
  });
});

describe("color-converter: Lab, LCH, HWB, CMYK", () => {
  const conv = async (color: string) => {
    const r = await runTool(tool, { color }, createFixedContext());
    if (!r.ok) throw new Error(r.error.message);
    return r.output as { hex: string; lab: string; lch: string; hwb: string; cmyk: string; inputFormat: string };
  };

  it("sRGB red matches the CSS Color 4 Lab/LCH values (D50)", async () => {
    const o = await conv("#ff0000");
    // css-color-4 §9: red is lab(54.29% 80.8 69.89) / lch(54.29% 106.84 40.85) to 2 decimals.
    expect(o.lab).toMatch(/^lab\(54\.29% 80\.8\d? 69\.8\d\)$/);
    expect(o.lch).toMatch(/^lch\(54\.29% 106\.8\d 40\.8\d\)$/);
    expect(o.hwb).toBe("hwb(0 0% 0%)");
    expect(o.cmyk).toBe("cmyk(0% 100% 100% 0%)");
  });

  it("white and black are the Lab endpoints", async () => {
    expect((await conv("#fff")).lab).toBe("lab(100% 0 0)");
    expect((await conv("#000")).lab).toBe("lab(0% 0 0)");
    expect((await conv("#000")).cmyk).toBe("cmyk(0% 0% 0% 100%)");
  });

  it.each(["#7c9cff", "#3654d1", "#137347", "#bf2d33", "#808080"])(
    "round-trips %s through lab(), lch() and cmyk()",
    async (hex) => {
      const o = await conv(hex);
      expect((await conv(o.lab)).hex).toBe(hex);
      expect((await conv(o.lch)).hex).toBe(hex);
      expect((await conv(o.cmyk)).hex).toBe(hex);
      expect((await conv(o.hwb)).hex).toBe(hex);
    },
  );

  it("reads cmyk() with bare percentages and warns that it's unprofiled", async () => {
    const r = await runTool(tool, { color: "cmyk(0, 50, 100, 0)" }, createFixedContext());
    if (!r.ok) throw new Error(r.error.message);
    const o = r.output as { hex: string; inputFormat: string; warnings: string[] };
    expect(o.hex).toBe("#ff8000");
    expect(o.inputFormat).toBe("cmyk");
    expect(o.warnings.join(" ")).toMatch(/print profile/);
  });
});
