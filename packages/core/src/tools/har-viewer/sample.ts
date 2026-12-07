/** A small, synthetic HAR (example.com hosts) used for examples and tests. */
const entry = (
  startedDateTime: string,
  method: string,
  url: string,
  status: number,
  mimeType: string,
  size: number,
  time: number,
  wait: number,
  extra: Record<string, unknown> = {},
) => ({
  startedDateTime,
  time,
  request: {
    method,
    url,
    httpVersion: "h2",
    headers: [{ name: "accept", value: "*/*" }],
    queryString: [],
    cookies: [],
    headersSize: -1,
    bodySize: 0,
  },
  response: {
    status,
    statusText: "",
    httpVersion: "h2",
    headers: [{ name: "content-type", value: mimeType }],
    cookies: [],
    content: { size, mimeType },
    redirectURL: "",
    headersSize: -1,
    bodySize: size,
    _transferSize: size + 300,
  },
  cache: {},
  timings: { blocked: 1, dns: -1, ssl: -1, connect: -1, send: 0.2, wait, receive: Math.max(0, time - wait - 1.2) },
  ...extra,
});

const withAuth = (e: ReturnType<typeof entry>, body?: string) => ({
  ...e,
  request: {
    ...e.request,
    headers: [...e.request.headers, { name: "Authorization", value: "Bearer REDACTED-EXAMPLE" }],
    ...(body ? { postData: { mimeType: "application/json", text: body } } : {}),
  },
});

export const SAMPLE_HAR = JSON.stringify(
  {
    log: {
      version: "1.2",
      creator: { name: "WebInspector", version: "537.36" },
      pages: [],
      entries: [
        entry("2026-12-01T10:00:00.000Z", "GET", "https://www.example.com/", 200, "text/html", 14000, 180, 120),
        entry("2026-12-01T10:00:00.200Z", "GET", "https://cdn.example.net/app.js", 200, "application/javascript", 38000, 240, 40),
        entry("2026-12-01T10:00:00.210Z", "GET", "https://cdn.example.net/hero.webp", 200, "image/webp", 6000, 90, 30),
        withAuth(
          entry("2026-12-01T10:00:00.600Z", "POST", "https://api.example.com/v1/search", 200, "application/json", 0, 820, 760),
          '{"q":"shoes"}',
        ),
        withAuth(entry("2026-12-01T10:00:00.500Z", "GET", "https://api.example.com/v1/cart", 401, "application/json", 0, 60, 55)),
      ],
    },
  },
  null,
  2,
);
