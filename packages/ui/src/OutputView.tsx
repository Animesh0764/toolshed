import type { RunFailure } from "@toolshed/core";
import { CopyButton } from "./Primitives";

type Obj = Record<string, unknown>;
const isObj = (v: unknown): v is Obj => typeof v === "object" && v !== null && !Array.isArray(v);

const LABELS: Record<string, string> = {
  formatted: "Output",
  warnings: "Warnings",
  reasons: "Why it failed",
  nextRuns: "Next runs",
  fields: "Fields",
  claims: "Claims",
  header: "Header",
  payload: "Payload",
  verification: "Verification",
  stats: "Stats",
};
/** Humanize camelCase keys ("bytesIn" → "Bytes in"); leave data-like keys ("UTC", "Asia/Kolkata") as they are. */
const title = (k: string) =>
  LABELS[k] ??
  (/^[a-z][a-zA-Z0-9]*$/.test(k)
    ? k
        .replace(/([A-Z])/g, " $1")
        .toLowerCase()
        .replace(/^./, (c) => c.toUpperCase())
    : k);

/** The main result fields: always a copyable block, even when short. Same names as core's primaryOutput. */
const MAIN = ["formatted", "output", "result", "text"];
/** Rendered with diff highlighting; inline (word/char) diffs first, they're the most specific. */
const DIFF = ["inline", "unified"];

const isScalar = (v: unknown) => v === null || ["string", "number", "boolean"].includes(typeof v);

function fmt(v: unknown): string {
  if (v === undefined) return "";
  if (typeof v === "string") return v;
  return JSON.stringify(v);
}

export function ErrorView({ error }: { error: RunFailure["error"] }) {
  return (
    <div role="alert" className="rounded-md border border-err/30 bg-err-dim p-3 text-[13px]">
      <div className="font-medium text-err">{error.message}</div>
      {error.line !== undefined && (
        <div className="mt-1 font-mono text-[12px] text-dim">
          line {error.line}
          {error.column !== undefined && `, column ${error.column}`}
        </div>
      )}
      {error.hint && <div className="mt-1.5 text-dim">{error.hint}</div>}
    </div>
  );
}

export function OutputView({ output }: { output: unknown }) {
  if (!isObj(output)) return <Block name="output" value={output} />;
  const { summary, valid, files, ...rest } = output;
  const entries = Object.entries(rest).filter(([, v]) => v !== undefined && !(Array.isArray(v) && v.length === 0));
  const scalars = entries.filter(
    ([k, v]) =>
      !MAIN.includes(k) &&
      !DIFF.includes(k) &&
      !k.endsWith("Svg") &&
      (v === null || ["number", "boolean"].includes(typeof v) || (typeof v === "string" && !v.includes("\n") && v.length < 120)),
  );
  const blocks = entries.filter((e) => !scalars.includes(e));
  // Warnings and failure reasons go first: they're what the user must not miss.
  const order = (k: string) =>
    k === "reasons" ? 0 : k === "warnings" ? 1 : MAIN.includes(k) ? 2 : DIFF.includes(k) ? 2 + DIFF.indexOf(k) / 10 : 3;
  blocks.sort((a, b) => order(a[0]) - order(b[0]));

  return (
    <div className="flex flex-col gap-4">
      {(typeof valid === "boolean" || typeof summary === "string") && (
        <div aria-live="polite" className="flex flex-col gap-2">
          {typeof valid === "boolean" && (
            <div
              className={`inline-flex w-fit items-center gap-2 rounded-md border px-2.5 py-1 text-[13px] font-semibold ${valid ? "border-ok/30 bg-ok-dim text-ok" : "border-err/30 bg-err-dim text-err"}`}
            >
              <span aria-hidden>{valid ? "✓" : "✗"}</span>
              {valid ? "Valid" : "Invalid"}
            </div>
          )}
          {typeof summary === "string" && <p className="text-[14px] leading-snug text-fg">{summary}</p>}
        </div>
      )}
      {Array.isArray(files) && files.length > 0 && <FilesBlock files={files as OutFile[]} />}
      {blocks.map(([k, v]) => (
        <Block key={k} name={k} value={v} />
      ))}
      {scalars.length > 0 && (
        <dl className="grid grid-cols-[max-content_1fr] gap-x-4 gap-y-1 text-[13px]">
          {scalars.map(([k, v]) => (
            <div key={k} className="contents">
              <dt className="text-dim">{title(k)}</dt>
              <dd className="break-all font-mono text-[12.5px]">
                {v === null ? <span className="text-faint">null</span> : fmt(v)}
              </dd>
            </div>
          ))}
        </dl>
      )}
    </div>
  );
}

type OutFile = { name: string; mimeType: string; bytes: number; base64: string };

function download(f: OutFile) {
  const bin = atob(f.base64);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  const url = URL.createObjectURL(new Blob([bytes], { type: f.mimeType }));
  const a = document.createElement("a");
  a.href = url;
  a.download = f.name;
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 30_000);
}

const size = (n: number) => (n < 1000 ? `${n} B` : n < 1e6 ? `${(n / 1e3).toFixed(1)} kB` : `${(n / 1e6).toFixed(1)} MB`);

/** Produced files: built into a Blob only when clicked, so nothing is fetched or stored. */
function FilesBlock({ files }: { files: OutFile[] }) {
  return (
    <section className="flex flex-col gap-1.5">
      <div className="flex items-center justify-between">
        <h3 className="text-[11px] font-medium uppercase tracking-wider text-faint">
          {files.length === 1 ? "File" : `Files (${files.length})`}
        </h3>
        {files.length > 1 && (
          <button
            type="button"
            className="tap link text-[12px]"
            onClick={() => {
              for (const [i, f] of files.entries()) setTimeout(() => download(f), i * 250);
            }}
          >
            Download all
          </button>
        )}
      </div>
      <ul className="m-0 flex list-none flex-col gap-1 p-0">
        {files.map((f) => (
          <li key={f.name} className="flex items-center gap-2 rounded-md border border-line bg-elev px-2.5 py-1.5 text-[13px]">
            <span className="min-w-0 flex-1 truncate font-mono text-[12.5px]">{f.name}</span>
            <span className="font-mono text-[12px] text-faint">{size(f.bytes)}</span>
            <button type="button" data-download className="btn-primary h-7 px-2.5 text-[12px]" onClick={() => download(f)}>
              Download
            </button>
          </li>
        ))}
      </ul>
    </section>
  );
}

function Section({ name, children, copy }: { name: string; children: React.ReactNode; copy?: string }) {
  return (
    <section className="flex flex-col gap-1.5">
      <div className="flex items-center justify-between">
        <h3 className="text-[11px] font-medium uppercase tracking-wider text-faint">{title(name)}</h3>
        {copy !== undefined && <CopyButton text={copy} />}
      </div>
      {children}
    </section>
  );
}

/** Unified diff with +/- lines colored. */
function UnifiedDiff({ text }: { text: string }) {
  return (
    <pre className="code-block" data-output="unified">
      {text.split("\n").map((line, i) => {
        const cls =
          line.startsWith("+++") || line.startsWith("---")
            ? "text-dim"
            : line.startsWith("+")
              ? "bg-ok-dim text-ok"
              : line.startsWith("-")
                ? "bg-err-dim text-err"
                : line.startsWith("@@")
                  ? "text-accent"
                  : "";
        return (
          // biome-ignore lint/suspicious/noArrayIndexKey: diff lines are positional
          <span key={i} className={`block ${cls}`}>
            {line || " "}
          </span>
        );
      })}
    </pre>
  );
}

/** Inline word/char diff: [-removed-] and {+added+} markers rendered as highlights. */
function InlineDiff({ text }: { text: string }) {
  const parts = text.split(/(\[-[\s\S]*?-\]|\{\+[\s\S]*?\+\})/);
  return (
    <pre className="code-block whitespace-pre-wrap" data-output="inline">
      {parts.map((p, i) =>
        p.startsWith("[-") && p.endsWith("-]") ? (
          // biome-ignore lint/suspicious/noArrayIndexKey: positional
          <del key={i} className="bg-err-dim text-err">
            {p.slice(2, -2)}
          </del>
        ) : p.startsWith("{+") && p.endsWith("+}") ? (
          // biome-ignore lint/suspicious/noArrayIndexKey: positional
          <ins key={i} className="bg-ok-dim text-ok no-underline">
            {p.slice(2, -2)}
          </ins>
        ) : (
          p
        ),
      )}
    </pre>
  );
}

function Block({ name, value }: { name: string; value: unknown }) {
  if (typeof value === "string" && name.endsWith("Svg") && value.startsWith("<svg")) {
    // As an <img> data URL, so nothing in the SVG can run scripts or touch the page.
    const src = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(value)}`;
    return (
      <Section name={name.replace(/Svg$/, "")} copy={value}>
        <div className="flex items-center gap-3">
          <img
            src={src}
            alt="QR code"
            width={192}
            height={192}
            className="rounded-md border border-line"
            style={{ imageRendering: "pixelated" }}
          />
          <a className="tap link text-[12px]" href={src} download={`${name.replace(/Svg$/, "")}.svg`}>
            Download SVG
          </a>
        </div>
      </Section>
    );
  }
  if (typeof value === "string" && (name === "unified" || name === "inline")) {
    return (
      <Section name={name === "unified" ? "Unified diff" : "Inline diff"} copy={value}>
        {name === "unified" ? <UnifiedDiff text={value} /> : <InlineDiff text={value} />}
      </Section>
    );
  }
  if (typeof value === "string") {
    return (
      <Section name={name} copy={value}>
        <pre className="code-block" data-output={name}>
          {value}
        </pre>
      </Section>
    );
  }
  if (Array.isArray(value) && value.every((x) => typeof x === "string")) {
    const tone = name === "reasons" ? "text-err" : name === "warnings" ? "text-warn" : "text-fg";
    const mark = name === "reasons" ? "✗" : name === "warnings" ? "!" : "•";
    return (
      <Section name={name}>
        <ul className="flex flex-col gap-1 text-[13px]">
          {(value as string[]).map((s) => (
            <li key={s} className="flex gap-2">
              <span aria-hidden className={`${tone} font-mono`}>
                {mark}
              </span>
              <span>{s}</span>
            </li>
          ))}
        </ul>
      </Section>
    );
  }
  if (Array.isArray(value) && value.length > 0 && value.every(isObj)) {
    const cols = [...new Set((value as Obj[]).flatMap((r) => Object.keys(r)))];
    return (
      <Section name={name} copy={JSON.stringify(value, null, 2)}>
        <div className="overflow-x-auto rounded-md border border-line">
          <table className="w-full border-collapse text-left text-[12.5px]">
            <thead>
              <tr className="border-b border-line bg-elev">
                {cols.map((c) => (
                  <th key={c} scope="col" className="whitespace-nowrap px-2.5 py-1.5 font-medium text-dim">
                    {title(c)}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {(value as Obj[]).map((row, i) => (
                // biome-ignore lint/suspicious/noArrayIndexKey: rows have no stable id
                <tr key={i} className="border-b border-line last:border-0">
                  {cols.map((c) => (
                    <td key={c} className="whitespace-nowrap px-2.5 py-1.5 font-mono">
                      {fmt(row[c])}
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </Section>
    );
  }
  const json = JSON.stringify(value, null, 2);
  if (isObj(value) && Object.values(value).every(isScalar)) {
    return (
      <Section name={name} copy={json}>
        <dl className="grid grid-cols-[max-content_1fr] gap-x-4 gap-y-1 rounded-md border border-line px-2.5 py-2 text-[13px]">
          {Object.entries(value).map(([k, v]) => (
            <div key={k} className="contents">
              <dt className="text-dim">{title(k)}</dt>
              <dd className="break-all font-mono text-[12.5px]">
                {v === null ? <span className="text-faint">null</span> : fmt(v)}
              </dd>
            </div>
          ))}
        </dl>
      </Section>
    );
  }
  return (
    <Section name={name} copy={json}>
      <pre className="code-block">{json}</pre>
    </Section>
  );
}
