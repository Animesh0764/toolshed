import { type Detection, detectInput, type RunResult, runTool } from "@toolshed/core";
import { loadTool } from "@toolshed/core/registry";
import { useEffect, useRef, useState } from "react";
import { giveHandoff } from "./lib/handoff";
import { runInWorker } from "./lib/worker-runner";
import { ErrorView, OutputView } from "./OutputView";

export interface PasteAnythingProps {
  /** id → display name and whether it runs in a Worker; only for tools the detector can pick. */
  tools: Record<string, { name: string; heavy: boolean }>;
  /** How many tools exist, for the empty state. */
  total: number;
}

const SAMPLES: { label: string; value: string }[] = [
  {
    label: "JWT",
    value:
      "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJzdWIiOiJ1c2VyXzEyMyIsIm5hbWUiOiJBc2hhIFJhbyIsInJvbGUiOiJhZG1pbiIsImlhdCI6MTc5Njg1NzIwMCwiZXhwIjoxNzk2ODcyMzIwfQ.XoyztU4JlrITbFOLmCmxVghE8eWTUcqNpaMhVT5Xt9A",
  },
  { label: "cron", value: "*/15 9-18 * * 1-5" },
  { label: "timestamp", value: "1796860800" },
  { label: "JSON", value: '{"name":"toolshed","tools":112,"tags":["json","cli","mcp"]}' },
  { label: "colour", value: "oklch(70% 0.15 270)" },
  { label: "GSTIN", value: "27AAPFU0939F1ZV" },
  { label: "curl", value: "curl -X POST https://api.example.com/v1/orders -H 'Content-Type: application/json' -d '{\"qty\":2}'" },
];

const RECOGNISES =
  "JWTs, cron, Unix timestamps and dates, JSON, URLs, base64, certificates and keys, curl commands, SQL, colours, CIDR ranges, UUIDs, HTTP status codes, chmod modes, GSTIN, PAN, UPI IDs and more";

/**
 * The homepage "paste anything" box: guesses what the input is, runs the matching tool on this device,
 * and offers to open the full tool with the input carried over.
 */
export function PasteAnything({ tools, total }: PasteAnythingProps) {
  const [text, setText] = useState("");
  const [det, setDet] = useState<Detection>();
  const [result, setResult] = useState<RunResult>();
  const [busy, setBusy] = useState(false);
  const runId = useRef(0);
  const area = useRef<HTMLTextAreaElement>(null);

  useEffect(() => {
    const d = detectInput(text);
    if (!d || !tools[d.id]) {
      setDet(undefined);
      setResult(undefined);
      return;
    }
    const id = ++runId.current;
    const h = setTimeout(async () => {
      setBusy(true);
      setDet(d);
      let r: RunResult;
      try {
        if (tools[d.id]?.heavy && typeof Worker !== "undefined")
          r = await runInWorker(d.id, d.input, new AbortController().signal);
        else {
          const tool = await loadTool(d.id);
          r = tool
            ? await runTool(tool, d.input)
            : { ok: false, error: { code: "internal", message: "Tool failed to load." }, ms: 0 };
        }
      } catch {
        r = { ok: false, error: { code: "internal", message: "Something went wrong running the tool." }, ms: 0 };
      }
      if (id !== runId.current) return;
      setResult(r);
      setBusy(false);
    }, 150);
    return () => clearTimeout(h);
  }, [text, tools]);

  const open = () => {
    if (!det) return;
    giveHandoff(det.id, det.input);
    location.href = `/tools/${det.id}/`;
  };
  const tool = det ? tools[det.id] : undefined;

  return (
    <div className="grid grid-cols-[minmax(0,1fr)] gap-3 lg:grid-cols-2">
      <div className="panel-raised flex min-h-[250px] flex-col overflow-hidden rounded-xl border border-line-strong bg-input transition-[border-color,box-shadow] duration-150 focus-within:border-accent">
        <label
          htmlFor="paste-anything"
          className="flex items-center justify-between border-b border-line bg-elev px-4 py-2.5 text-[12px] text-dim"
        >
          <span className="flex items-center gap-2 font-semibold text-fg">
            <span className="rounded bg-accent px-1.5 py-px font-mono text-[10.5px] font-bold text-bg" aria-hidden="true">
              ⌘V
            </span>
            Paste anything
          </span>
          <span className="font-mono text-faint">runs on this device</span>
        </label>
        <textarea
          id="paste-anything"
          ref={area}
          value={text}
          onChange={(e) => setText(e.target.value)}
          spellCheck={false}
          autoComplete="off"
          autoCapitalize="off"
          autoCorrect="off"
          placeholder="A JWT, a cron expression, a timestamp, JSON, a URL, a certificate…"
          className="min-h-[140px] flex-1 resize-none bg-transparent px-4 py-3.5 font-mono text-[14px] leading-[1.6] text-fg outline-none placeholder:text-faint"
        />
        <div className="flex flex-wrap items-center gap-1.5 border-t border-line px-3.5 py-2.5 text-[12px]">
          <span className="mr-1 text-faint">Try:</span>
          {SAMPLES.map((s) => (
            <button
              key={s.label}
              type="button"
              className="tap rounded-md border border-line-strong bg-elev px-2 py-0.5 font-mono text-[12px] text-dim transition-colors duration-150 hover:border-accent hover:bg-accent-dim hover:text-fg"
              onClick={() => {
                setText(s.value);
                area.current?.focus();
              }}
            >
              {s.label}
            </button>
          ))}
          {text && (
            <button type="button" className="tap ml-auto text-[12px] text-faint hover:text-fg" onClick={() => setText("")}>
              Clear
            </button>
          )}
        </div>
      </div>

      <div
        className={`panel-raised flex min-h-[250px] min-w-0 flex-col overflow-hidden rounded-xl border bg-elev transition-colors duration-150 ${det ? "border-accent/60" : "border-line-strong"}`}
        aria-live="polite"
        aria-busy={busy}
      >
        <div className="flex min-h-[43px] items-center justify-between gap-3 border-b border-line px-4 py-2 text-[12px]">
          {det && tool ? (
            <>
              <span className="flex min-w-0 items-center gap-2 text-dim">
                <span className="shrink-0 rounded-full bg-accent px-2 py-0.5 text-[11.5px] font-semibold text-bg">
                  {det.label}
                </span>
                <span className="truncate text-faint">{tool.name}</span>
              </span>
              <button type="button" className="btn-primary h-7 shrink-0 px-2.5 text-[12px]" onClick={open}>
                Open full tool →
              </button>
            </>
          ) : (
            <span className="font-semibold text-fg">Result</span>
          )}
        </div>
        <div className="max-h-[340px] min-h-0 flex-1 overflow-auto px-4 py-3.5 text-[13px]">
          {!det ? (
            <div className="flex h-full flex-col justify-center gap-2 text-dim">
              <p className="text-[16px] font-medium leading-snug text-fg">
                It works out what you pasted and runs the right tool, here in your browser.
              </p>
              <p className="text-[13px] leading-relaxed">Recognises {RECOGNISES}.</p>
              <p className="text-[12.5px] text-faint">Nothing is sent anywhere. Or search all {total} tools with ⌘K.</p>
            </div>
          ) : result && !busy ? (
            result.ok ? (
              <OutputView output={result.output} />
            ) : (
              <ErrorView error={result.error} />
            )
          ) : (
            <p className="text-faint">Running…</p>
          )}
        </div>
      </div>
    </div>
  );
}
