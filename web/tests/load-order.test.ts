// Run: node --import ./tests/silent-preload.mjs --experimental-strip-types tests/load-order.test.ts
// master.ts and hundreds of files import each other in a circle, so most of them run before master.ts is ready. A file that uses something of
// master.ts while it loads (outside every function) kills the page at its start: found on 29 Dec 2026 in the phone page of 1.94 (sleepmode/list.ts,
// sleepmode/sound.ts, setuphook.ts, macupdate.ts). This walks the real load order from every start page and names such files.
import assert from "node:assert/strict";
import { existsSync, readFileSync, statSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import ts from "typescript";
const root = new URL("../", import.meta.url).pathname, M = `${root}src/master.ts`, cache = new Map<string, string[]>();
const find = (p: string) => [p, `${p}.ts`, `${p}.tsx`, `${p}.js`, join(p, "index.ts"), join(p, "index.tsx")].find((x) => existsSync(x) && statSync(x).isFile());
function deps(f: string): string[] {
  const had = cache.get(f); if (had) return had;
  const out: string[] = [], js = ts.transpileModule(readFileSync(f, "utf8"), { fileName: f, compilerOptions: { target: 99, module: 99, jsx: 4 } }).outputText;
  for (const s of ts.createSourceFile(f, js, 99, false, 1).statements) if ((ts.isImportDeclaration(s) || ts.isExportDeclaration(s)) && s.moduleSpecifier) { const t = (s.moduleSpecifier as ts.StringLiteral).text; if (!t.startsWith(".")) continue; const p = find(resolve(dirname(f), t.split("?")[0])); if (p && /\.(ts|tsx|js)$/.test(p)) out.push(p); }
  cache.set(f, out); return out;
}
function before(entry: string): string[] { const seen = new Set<string>(), out: string[] = []; const go = (f: string) => { if (seen.has(f)) return; seen.add(f); deps(f).forEach(go); out.push(f); }; go(root + entry); return out.slice(0, out.indexOf(M)); }
function early(f: string): string[] {
  const sf = ts.createSourceFile(f, readFileSync(f, "utf8"), 99, true, f.endsWith("x") ? 4 : 3), names = new Set<string>(), hit = new Set<string>();
  for (const s of sf.statements) if (ts.isImportDeclaration(s) && !s.importClause?.isTypeOnly) { const t = (s.moduleSpecifier as ts.StringLiteral).text, b = s.importClause?.namedBindings; if (t.startsWith(".") && find(resolve(dirname(f), t)) === M && b && ts.isNamedImports(b)) for (const e of b.elements) if (!e.isTypeOnly) names.add(e.name.text); }
  const walk = (n: ts.Node) => { if (ts.isFunctionLike(n) || ts.isImportDeclaration(n) || ts.isTypeNode(n)) return; if (ts.isIdentifier(n) && names.has(n.text)) hit.add(n.text); ts.forEachChild(n, walk); };
  if (names.size) walk(sf); return [...hit];
}
for (const e of ["src/main.tsx", "src/gos/main.tsx", "src/mobile/app.tsx"]) {
  const l = before(e); assert.ok(l.length > 100, `${e}: ${l.length}`);
  assert.deepEqual(l.map((f) => [f.replace(root, ""), ...early(f)]).filter((x) => x.length > 1), [], `${e}: these use master.ts before it is ready`);
  console.log("ok -", e, l.length, "files load before master.ts, none uses it while loading");
}
