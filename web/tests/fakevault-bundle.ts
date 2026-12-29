// Shared by tests/endday-v180.test.ts and tests/crm-row-menu-v180.test.ts (Master 1.80): bundles REAL app modules with esbuild, with
// only the vault's storage swapped for an in memory stand in (no keys, no network). Set up globals (window, localStorage,
// document, a fixed clock) before calling bundle(). FICTIONAL data only.
import { build } from "esbuild";
import { existsSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";

export const root = new URL("..", import.meta.url).pathname;
const localRegistry = join(root, "core-root/features.json");
const registry = existsSync(localRegistry) ? localRegistry : join(root, "../features.json");

/** lines: export lines for the entry, with ROOT standing for the repo root ("export { x } from ROOT/src/y.ts"). The stand in
 *  vault is exported as V (V.load(docs, extra), V.F: the snapshot, put count, failPuts, failKind). */
/** Master 1.87 verify, optional: `define` replaces build constants for this bundle (another MODE, the What's new notes); `react`
 *  lets the bundle render components to HTML in Node (react-dom/server's own node modules, and a server snapshot for
 *  useSyncExternalStore that reads the same store). */
export async function bundle(lines: string[], o: { define?: Record<string, string>; react?: boolean } = {}) {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), "master-v180-")));
  process.on("exit", () => rmSync(dir, { recursive: true, force: true }));   // about 4 MB each time, and it stayed
  const vaultShim = join(dir, "vault.ts"), entry = join(dir, "entry.ts"), out = join(dir, "out.mjs");
  const vaultSrc = readFileSync(join(root, "src/core/vault.ts"), "utf8");
  const names = [...vaultSrc.matchAll(/^export (?:async )?(?:function|const|let|class) ([A-Za-z_$][\w$]*)/gm)].map((m) => m[1]);
  const mine = new Set(["vaultStore", "doc", "docs", "put", "remove", "removeByHand", "settled", "freshCopy", "serverTime", "NEEDS_SYNC", "sb", "PROJECT", "PROJECT_HANDLE", "BASE", "setMerger", "unlockToken"]);
  writeFileSync(vaultShim, `
export const F = { snap: null, subs: new Set(), puts: 0, failPuts: false, failKind: null, beforePut: null, freshCopy: null, hold: null, opts: [], mergers: new Map() };
export function setMerger(kind, fn) { F.mergers.set(kind, fn); }   // the real mergers the app registers (tests/twprivate.test.ts calls the settings one)
let n = 0;
const set = (docs) => { F.snap = { ...F.snap, docs }; F.subs.forEach((f) => f()); };
export function load(list, extra = {}) {
  F.snap = { status: "unlocked", role: "owner", red: true, primary: true, userId: "fixture-user", lastSync: "2026-12-01T00:00:00Z", local: null, ...extra, docs: new Map(list.map((d) => [d.id, d])) };
  F.subs.forEach((f) => f());
}
export const vaultStore = { get: () => F.snap, subscribe(f) { F.subs.add(f); return () => F.subs.delete(f); } };
export function doc(id) { return F.snap.docs.get(id); }
export function docs(kind) { return [...F.snap.docs.values()].filter((d) => d.kind === kind); }
export async function put(kind, data, o = {}) {
  await new Promise((r) => setTimeout(r, 1));   // encrypting takes a moment
  F.beforePut?.(kind, data);
  if (F.hold) await F.hold(kind, data);   // Master 1.89 taps189: a save held on its way (tests/phonetaps.test.ts)
  F.opts.push({ kind, id: o.id ?? null, expectedAccount: o.expectedAccount ?? null, madeAt: o.madeAt ?? null });
  if (o.expectedAccount != null && (F.snap.status !== "unlocked" || F.snap.userId !== o.expectedAccount)) throw new Error("Vault changed.");
  if (o.current && o.current() === false) throw new Error("Vault changed.");   // Master 1.91 r1: a guarded write, as the real vault
  if (F.failPuts && (!F.failKind || F.failKind === kind)) throw new Error("Saving failed: the fixture refused it.");
  F.puts++;
  const id = o.id ?? "rec-" + (++n);
  set(new Map(F.snap.docs).set(id, { id, kind, ws: o.ws ?? null, author: null, updatedAt: new Date().toISOString(), data: JSON.parse(JSON.stringify(data)) }));
  return id;
}
export async function remove(id, expectedAccount, current, _drop, seen) {
  await new Promise((r) => setTimeout(r, 1));
  if (expectedAccount != null && (F.snap.status !== "unlocked" || F.snap.userId !== expectedAccount)) throw new Error("Vault changed.");
  if (current && current() === false) throw new Error("Vault changed.");
  if (seen !== undefined && F.snap.docs.get(id)?.data !== seen) throw new Error("Record changed.");   // Master 1.91 r2: one version only, as the real vault
  if (F.failPuts && (!F.failKind || F.failKind === "remove")) throw new Error("Removing failed: the fixture refused it.");
  const m = new Map(F.snap.docs); m.delete(id); set(m);
}
export const removeByHand = (id, expectedAccount) => remove(id, expectedAccount);
// Master 1.91 r1: the unlock's id (the real one is per unlock); a test opens the vault again with { tok } to stand for a new unlock.
export function unlockToken() { return F.snap && F.snap.status === "unlocked" ? (F.snap.tok ?? "tok-0") : null; }   // Master 1.89 syncmerge: a task deleted by hand (core/actions.ts deleteTodo); here it is the same removal
export async function settled() {}
export function serverTime(ms) { return ms + (F.skew || 0); }   // taps189 fix2: the server's clock is the device's plus F.skew
export async function freshCopy() { return (await F.freshCopy?.()) ?? true; }
export const NEEDS_SYNC = "This needs sync.";
export const sb = new Proxy({}, { get: () => () => ({}) });
export const PROJECT = { url: "", key: "", red: true }; export const PROJECT_HANDLE = "fixture"; export const BASE = "/client/";
${names.filter((x) => !mine.has(x)).map((x) => `export function ${x}() { return undefined; }`).join("\n")}
`);
  writeFileSync(entry, [`export * as V from ${JSON.stringify(vaultShim)};`, ...lines.map((l) => l.replace(/ROOT\/([^\s;]+)/g, (_m, f) => JSON.stringify(root + f)))].join("\n"));
  const shim = join(dir, "react-shim.cjs");
  if (o.react) writeFileSync(shim, `const R = require(${JSON.stringify(realpathSync(join(root, "node_modules/react/index.js")))});
module.exports = { ...R, useSyncExternalStore: (s, g, gs) => R.useSyncExternalStore(s, g, gs || g) };`);
  await build({
    ...(o.react ? { nodePaths: [join(root, "node_modules")], banner: { js: "import { createRequire as __cr } from 'node:module'; const require = __cr(import.meta.url);" } } : {}),
    plugins: [...(o.react ? [{ name: "react-shim", setup(b: import("esbuild").PluginBuild) { b.onResolve({ filter: /^react$/ }, (a) => a.importer.includes("/src/") ? { path: shim } : undefined); } }] : []), { name: "vault", setup(b) {
      b.onResolve({ filter: /(^|\/)vault(\.ts)?$/ }, (a) => (a.path.startsWith(".") && (a.importer.includes("/src/core/") ? /^\.\/vault(\.ts)?$/.test(a.path) : /core\/vault(\.ts)?$/.test(a.path))) ? { path: vaultShim } : undefined);
    } }],
    entryPoints: [entry], outfile: out, bundle: true, format: "esm", platform: "node", logLevel: "silent", jsx: "automatic",
    loader: { ".css": "empty", ".png": "empty", ".svg": "empty", ".webp": "empty", ".mp3": "empty", ".wav": "empty" },
    define: { "import.meta.env": JSON.stringify({ MODE: "test", DEV: false, BASE_URL: "/client/", VITE_SB_URL: "https://fixture.invalid", VITE_SB_KEY: "fixture" }),
      __MASTER_VERSION__: JSON.stringify({ name: "V1.80", build: "fixture" }),
      __MASTER_BUILD__: JSON.stringify({ flavour: null, core: null, layer: null, profile: null, features: JSON.parse(readFileSync(registry, "utf8")).features, version: null, own: null }),
      __MASTER_WHATSNEW__: JSON.stringify([]), __WEB_SRC__: '""', __WEB_BUILT__: '""', ...o.define },
  });
  return import(pathToFileURL(out).href);
}

/** The browser bits the app's modules touch at load, as plain stand ins. */
export function fakeBrowser(mem = new Map<string, string>()) {
  const g = globalThis as Record<string, unknown>;
  g.window = globalThis;
  g.localStorage = { getItem: (k: string) => mem.get(k) ?? null, setItem: (k: string, v: string) => void mem.set(k, v), removeItem: (k: string) => void mem.delete(k) };
  g.document = { addEventListener() {}, removeEventListener() {}, visibilityState: "visible", querySelector: () => null, querySelectorAll: () => [], documentElement: { classList: { contains: () => false } } };
  g.addEventListener = () => {};
  g.matchMedia = () => ({ matches: false, addEventListener() {}, removeEventListener() {} });
}
