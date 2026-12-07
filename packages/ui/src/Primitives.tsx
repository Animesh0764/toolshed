import { type ReactNode, useState } from "react";

export function Kbd({ children }: { children: ReactNode }) {
  return (
    <kbd className="inline-flex h-[18px] min-w-[18px] items-center justify-center rounded border border-line bg-elev px-1 font-mono text-[11px] text-dim">
      {children}
    </kbd>
  );
}

export function Badge({
  tone = "neutral",
  children,
  title,
}: {
  tone?: "neutral" | "ok" | "warn" | "err" | "accent";
  children: ReactNode;
  title?: string;
}) {
  const tones = {
    neutral: "border-line text-dim",
    ok: "border-ok/30 bg-ok-dim text-ok",
    warn: "border-warn/30 bg-warn-dim text-warn",
    err: "border-err/30 bg-err-dim text-err",
    accent: "border-accent/30 bg-accent-dim text-accent",
  };
  return (
    <span
      title={title}
      className={`inline-flex items-center gap-1 rounded border px-1.5 py-px text-[11px] font-medium ${tones[tone]}`}
    >
      {children}
    </span>
  );
}

export async function copyText(text: string): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    return false;
  }
}

export function CopyButton({ text, label = "Copy", className = "" }: { text: string; label?: string; className?: string }) {
  const [state, setState] = useState<"idle" | "done" | "fail">("idle");
  return (
    <button
      type="button"
      className={`btn-ghost ${className}`}
      onClick={async () => {
        setState((await copyText(text)) ? "done" : "fail");
        setTimeout(() => setState("idle"), 1200);
      }}
    >
      {state === "done" ? "Copied" : state === "fail" ? "Copy failed" : label}
    </button>
  );
}
