import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";
import ts from "typescript";

const require = createRequire(import.meta.url);
const libDir = dirname(require.resolve("typescript/lib/lib.d.ts"));
const libCache = new Map<string, ts.SourceFile>();
const options: ts.CompilerOptions = {
  strict: true,
  noEmit: true,
  target: ts.ScriptTarget.ES2022,
  lib: ["lib.es2022.d.ts"],
  types: [],
};

/**
 * Type-check one in-memory TypeScript file; returns diagnostics as strings (empty = OK).
 * With `resolveFrom` (a directory), imports resolve against that directory's node_modules.
 */
export function typecheck(code: string, resolveFrom?: string): string[] {
  const main = resolveFrom ? join(resolveFrom, "__typecheck_main.ts") : "/main.ts";
  const opts: ts.CompilerOptions = resolveFrom
    ? {
        ...options,
        module: ts.ModuleKind.ESNext,
        moduleResolution: ts.ModuleResolutionKind.Bundler,
        skipLibCheck: true,
        lib: ["lib.es2022.d.ts", "lib.dom.d.ts"],
      }
    : options;
  const host = ts.createCompilerHost(opts);
  host.getSourceFile = (name, lang) => {
    if (name === main) return ts.createSourceFile(name, code, lang, true);
    const cached = libCache.get(name);
    if (cached) return cached;
    const sf = ts.createSourceFile(name, readFileSync(name.startsWith("/") ? name : join(libDir, name), "utf8"), lang, true);
    libCache.set(name, sf);
    return sf;
  };
  host.getDefaultLibLocation = () => libDir;
  host.getDefaultLibFileName = () => join(libDir, "lib.es2022.d.ts");
  host.fileExists = (f) => f === main || ts.sys.fileExists(f);
  host.readFile = (f) => (f === main ? code : ts.sys.readFile(f));
  const program = ts.createProgram([main], opts, host);
  return ts.getPreEmitDiagnostics(program).map((d) => ts.flattenDiagnosticMessageText(d.messageText, "\n"));
}
