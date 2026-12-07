import { describe, expect, it } from "vitest";
import { createFixedContext } from "../../context";
import { runTool } from "../../run";
import tool from "./index";

type Out = { summary: string; browser: string; engine: string; os: string; device: string; bot: string | null };
const out = async (ua: string) => {
  const r = await runTool(tool, { ua }, createFixedContext());
  if (!r.ok) throw new Error(r.error.message);
  return r.output as Out;
};

describe("user-agent-parser", () => {
  it("rejects empty input with a hint", async () => {
    const r = await runTool(tool, { ua: "" }, createFixedContext());
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.error.hint).toBeTruthy();
  });

  const cases: [string, Partial<Out>][] = [
    [
      "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36 Edg/131.0.0.0",
      { browser: "Microsoft Edge", engine: "Blink", device: "desktop" },
    ],
    [
      "Mozilla/5.0 (Macintosh; Intel Mac OS X 10.15; rv:133.0) Gecko/20100101 Firefox/133.0",
      { browser: "Firefox", engine: "Gecko", os: "macOS" },
    ],
    [
      "Mozilla/5.0 (Linux; Android 10; K) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Mobile Safari/537.36",
      { browser: "Chrome", os: "Android", device: "mobile" },
    ],
    [
      "Mozilla/5.0 (Linux; Android 14; SM-X710) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36",
      { device: "tablet" },
    ],
    [
      "Mozilla/5.0 (iPad; CPU OS 17_6 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) CriOS/131.0.6778.73 Mobile/15E148 Safari/604.1",
      { browser: "Chrome (iOS)", engine: "WebKit", os: "iPadOS", device: "tablet" },
    ],
    [
      "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36 OPR/116.0.0.0",
      { browser: "Opera" },
    ],
    [
      "Mozilla/5.0 (X11; CrOS x86_64 14541.0.0) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36",
      { os: "ChromeOS" },
    ],
    ["curl/8.7.1", { bot: "curl 8.7.1 (HTTP client)", device: "bot" }],
    [
      "Mozilla/5.0 AppleWebKit/537.36 (KHTML, like Gecko; compatible; GPTBot/1.2; +https://openai.com/gptbot)",
      { bot: "GPTBot (OpenAI) 1.2 (AI crawler)" },
    ],
    ["python-requests/2.32.3", { bot: "python-requests 2.32.3 (HTTP client)" }],
    ["Mozilla/5.0 (Windows NT 6.1; Trident/7.0; rv:11.0) like Gecko", { browser: "Internet Explorer", os: "Windows 7" }],
  ];
  for (const [ua, want] of cases)
    it(ua.slice(0, 60), async () => {
      expect(await out(ua)).toMatchObject(want);
    });

  it("accepts a header line", async () => {
    expect((await out("User-Agent: curl/8.7.1")).bot).toMatch(/^curl/);
  });
});
