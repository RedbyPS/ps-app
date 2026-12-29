// Run: node --import ./tests/silent-preload.mjs --experimental-strip-types tests/localonly-save.test.ts
// A list kept only on this Mac (Start now, "Log in and create a password later"): every save says it is saved, everything with a second step
// goes to its end, End day too, and it is all there after closing and opening. From 1.93 on every save there threw "Could not save on this
// device" although it was on the disk (core/vault.ts persist, the local branch, never told outKnown), so End day never worked. No test noticed,
// because they all open a synced account. The REAL vault, actions, End day and local list; a disk and a Keychain in memory. FICTIONAL data
// only. No browser, no network (a request fails the test), no sound.
import assert from "node:assert/strict";
import { build } from "esbuild";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import vm from "node:vm";

const root = new URL("..", import.meta.url).pathname;
for (const k of ["uncaughtException", "unhandledRejection"] as const) process.on(k, (e: unknown) => { console.log(`CRASH ${k}: ${(e as Error)?.stack ?? e}`); process.exit(1); });
const env = JSON.stringify({ MODE: "ps", DEV: false, BASE_URL: "/client/", VITE_SUPABASE_URL: "https://fixture.invalid", VITE_SUPABASE_KEY: "sb_publishable_fictional_fixture_key" });
const made = JSON.stringify({ flavour: null, core: null, layer: null, profile: null, features: JSON.parse(readFileSync(root + "core-root/features.json", "utf8")).features, version: null, own: null });
const { outputFiles } = await build({ absWorkingDir: root, nodePaths: [root + "node_modules"], stdin: { resolveDir: root, contents: `
  export * as vault from "./src/core/vault"; export * as act from "./src/core/actions"; export * as lf from "./src/localfirst";
  export { localKeyMessage } from "./src/core/localholders"; export { closeDay } from "./src/endday";
` }, bundle: true, format: "cjs", platform: "browser", write: false, logLevel: "silent", jsx: "automatic",
  loader: { ".css": "empty", ".png": "empty", ".svg": "empty", ".webp": "empty", ".mp3": "empty", ".wav": "empty", ".jpg": "empty", ".woff2": "empty" },
  define: { "process.env.NODE_ENV": '"production"', "import.meta.env": env, __MASTER_VERSION__: JSON.stringify({ name: "V2.00", build: "fixture" }), __MASTER_BUILD__: made, __MASTER_WHATSNEW__: '""', __WEB_SRC__: '""', __WEB_BUILT__: '""' } });
const code = new vm.Script(outputFiles[0].text, { filename: "localonly.cjs" });

const wait = (ms = 0) => new Promise<void>((r) => setTimeout(r, ms));
const disk = new Map<string, Map<string, unknown>>(), values = new Map<string, string>();   // both stay when the app is closed
let key: string | null = null, asked = 0;
/** IndexedDB in memory: a transaction's writes land together when it completes. */
const indexedDB = { open(name: string) {
  if (!disk.has(name)) disk.set(name, new Map());
  const m = disk.get(name)!, q: any = { onsuccess: null, onupgradeneeded: null, onerror: null };
  q.result = { close() {}, objectStoreNames: { contains: () => true }, createObjectStore() {}, transaction() {
    const w = new Map<string, { v?: unknown; del?: true }>(), see = (k: string) => (w.has(k) ? w.get(k)!.v : m.get(k)); let open = 0, over = false;
    const t: any = { oncomplete: null, onerror: null, onabort: null, error: null, abort() { over = true; t.onabort?.({ target: t }); } };
    const end = () => { if (over || open) return; over = true; for (const [k, x] of w) if (x.del) m.delete(k); else m.set(k, x.v); setImmediate(() => t.oncomplete?.({ target: t })); };
    const step = (run: () => unknown) => { open++; const r: any = { onsuccess: null, onerror: null }; setImmediate(() => { r.result = run(); r.onsuccess?.({ target: r }); open--; setImmediate(end); }); return r; };
    setImmediate(() => setImmediate(end));
    t.objectStore = () => ({ get: (k: string) => step(() => structuredClone(see(k))), put: (x: unknown, k: string) => { const c = structuredClone(x); return step(() => { w.set(k, { v: c }); return k; }); }, delete: (k: string) => step(() => { w.set(k, { del: true }); }),
      getAllKeys: (r?: { lower: string; upper: string }) => step(() => [...new Set([...m.keys(), ...w.keys()])].filter((k) => see(k) !== undefined && (!r || (k >= r.lower && k <= r.upper))).sort()) });
    return t;
  } };
  queueMicrotask(() => q.onsuccess?.({ target: q }));
  return q;
} };
/** The app's main page, opened on that disk. */
function open() {
  const timers = new Set<any>(), ticks = new Set<any>(), module = { exports: {} as Record<string, any> }, ev = new EventTarget();
  const el = (): any => ({ style: {}, classList: { add() {}, remove() {}, contains: () => false, toggle() {} }, dataset: {}, setAttribute() {}, appendChild() {}, remove() {}, addEventListener() {} });
  const doc = Object.assign(new EventTarget(), { visibilityState: "visible", hidden: false, querySelector: () => null, querySelectorAll: () => [], createElement: el, head: el(), body: el(), documentElement: el() });
  const ls = { getItem: (k: string) => values.get(k) ?? null, setItem: (k: string, v: string) => { values.set(k, String(v)); }, removeItem: (k: string) => { values.delete(k); }, key: () => null, length: 0, clear: () => values.clear() };
  // The Mac's Keychain: one key, made when it is asked for.
  const mac = { postMessage(s: string) { const m = JSON.parse(s); if (!String(m.type).startsWith("localkey:")) return;
    if (m.type === "localkey:create") key = Buffer.from(crypto.getRandomValues(new Uint8Array(32))).toString("base64");
    setTimeout(() => module.exports.localKeyMessage({ type: "localkey", req: m.req, ...(key ? { status: "ok", key } : { status: "missing" }) }), 1); } };
  class NoSocket { static CONNECTING = 0; static OPEN = 1; static CLOSING = 2; static CLOSED = 3; readyState = 3; send() {} close() {} addEventListener() {} removeEventListener() {} }
  const page: any = vm.createContext({ module, exports: module.exports, require: createRequire(import.meta.url), console: { ...console, log() {}, warn() {}, error() {} }, URL, URLSearchParams, TextEncoder, TextDecoder, ArrayBuffer, Uint8Array, DataView, Event, EventTarget, CustomEvent, structuredClone, crypto, atob, btoa, performance, Date,
    Headers, Request, Response, AbortController, AbortSignal, Blob, FormData, ReadableStream, DOMException, WebSocket: NoSocket, queueMicrotask, navigator: { onLine: true, userAgent: "Macintosh", language: "en-GB" }, indexedDB, localStorage: ls, sessionStorage: ls, location: new URL("ps://app/client/"), document: doc,
    webkit: { messageHandlers: new Proxy({}, { get: () => mac }) }, matchMedia: () => ({ matches: false, addEventListener() {}, removeEventListener() {} }), requestAnimationFrame: () => 0, cancelAnimationFrame() {},
    setTimeout: (f: (...a: unknown[]) => void, ms?: number, ...a: unknown[]) => { const t = setTimeout(() => { timers.delete(t); f(...a); }, ms); timers.add(t); return t; }, clearTimeout: (t: any) => { clearTimeout(t); timers.delete(t); },
    setInterval: (f: () => void, ms?: number) => { const t = setInterval(f, ms); ticks.add(t); return t; }, clearInterval: (t: any) => { clearInterval(t); ticks.delete(t); },
    addEventListener: ev.addEventListener.bind(ev), removeEventListener: ev.removeEventListener.bind(ev), dispatchEvent: ev.dispatchEvent.bind(ev), fetch: async () => { asked++; throw new TypeError("Load failed"); } });
  page.window = page; page.globalThis = page; page.self = page;
  code.runInContext(page);
  const p = module.exports, docs = (kind: string) => [...p.vault.vaultStore.get().docs.values()].filter((d: any) => d.kind === kind) as any[];
  return { p, docs, task: (t: string) => docs("todo").find((d) => d.data.title === t), snap: () => p.vault.vaultStore.get(), close() { p.vault.lock(); timers.forEach(clearTimeout); ticks.forEach(clearInterval); } };
}

let n = 0, failed = 0;
const ok = async (name: string, f: () => unknown) => { try { await f(); n++; console.log("ok -", name); } catch (e) { failed++; console.log(`not ok - ${name}\n    ${String((e as Error).message).split("\n")[0]}`); } };
/** Every save of the list settles by itself 0.4 s later; the next step starts on a quiet list, as a person's does. */
const quiet = () => wait(500);

let a = open(); const A = a.p.act;
await ok("the button on the sign in makes the list, with its first example task", async () => { assert.equal(await a.p.lf.startLater(), "started"); await quiet(); assert.equal(a.snap().status, "unlocked"); assert.ok(a.snap().local); assert.ok(a.docs("todo").length >= 1, "the second save of the start was made too"); });
await ok("a task, a daily one and a setting: each save says it is saved", async () => { await A.addTodo({ title: "Fictional once", due: null, type: "once" }); await A.addTodo({ title: "Fictional daily", due: null, type: "daily" }); await A.addTodo({ title: "Fictional idea", due: null, type: "once" }); await A.saveSettings({ tmHeadline: "Fictional day" }); await quiet(); });
await ok("ticked", async () => { await A.setTodoDone(a.task("Fictional once").id, true); await A.setTodoDone(a.task("Fictional daily").id, true); await quiet(); });
await ok("moved to Ideas: there, and no longer on the list", async () => { await A.moveTaskToIdea(a.task("Fictional idea").id, "act", 0); await quiet(); assert.ok(!a.task("Fictional idea"), "it is still on the list"); assert.match(JSON.stringify(a.docs("settings")[0].data), /Fictional idea/); });
await ok("deleted", async () => { await A.addTodo({ title: "Fictional gone", due: null, type: "once" }); await quiet(); await A.deleteTodo(a.task("Fictional gone").id); await quiet(); assert.ok(!a.task("Fictional gone")); });
await ok("many at once, some to the same task, while the list settles: each says it is saved, and the last word stands", async () => {
  const id = (await A.addTodo({ title: "Fictional many", due: null, type: "once" })) as string, all: Promise<unknown>[] = [];
  for (let i = 0; i < 12; i++) { all.push(A.addTodo({ title: `Fictional many ${i}`, due: null, type: "once" }), A.updateTodo(id, { title: `Fictional many, word ${i}` }), A.saveSettings({ tmHeadline: `Fictional ${i}` })); await wait(i * 12); }
  await Promise.all(all); await quiet();
  assert.equal(a.docs("todo").filter((d) => /^Fictional many \d+$/.test(d.data.title)).length, 12); assert.ok(a.task("Fictional many, word 11")); assert.equal(a.docs("settings")[0].data.tmHeadline, "Fictional 11");
});
await ok("End day ends the day", async () => { const r = await a.p.closeDay({ via: "button" }); assert.equal(r.ok, true, r.msg ?? ""); await quiet(); assert.equal(a.task("Fictional daily").data.done, false, "the daily task is open again"); });
await ok("nothing is left unsaved", () => { assert.equal(a.p.vault.allSaved(), true); assert.equal(a.snap().syncError, null); });
const before = JSON.stringify([...a.snap().docs.values()].map((d: any) => [d.id, d.kind, d.data]).sort((x: any, y: any) => (x[0] < y[0] ? -1 : 1)));
a.close(); a = open();
await ok("closed and opened again: all of it is there, word for word", async () => { await a.p.lf.bootLocal(); await quiet(); assert.equal(a.snap().status, "unlocked"); assert.equal(JSON.stringify([...a.snap().docs.values()].map((d: any) => [d.id, d.kind, d.data]).sort((x: any, y: any) => (x[0] < y[0] ? -1 : 1))), before); });
await ok("no request to any server", () => assert.equal(asked, 0));
a.close();
console.log(failed ? `${failed} of ${n + failed} failed` : `${n} passed`);
process.exit(failed ? 1 : 0);
