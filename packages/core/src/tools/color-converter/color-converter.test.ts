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
