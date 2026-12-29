// Run: node --experimental-strip-types tests/mobile-sw.test.ts
// Master 1.80 iPhone web app speed (todolist-mobile/static/sw.js): the service worker opens the saved page after 1.5 s when the
// network is slow, takes a fast network answer as before, falls back when offline, and keeps the Gym scan reader's files
// (/client/ocr/) after their first use. The real file runs in a sandbox with a fake network and fake caches.
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import vm from "node:vm";

let n = 0;
const ok = async (name: string, fn: () => unknown) => { await fn(); n++; console.log("ok -", name); };
const src = readFileSync(new URL("../todolist-mobile/static/sw.js", import.meta.url), "utf8");
const SHELL = "/todolist-mobile/";

type Res = { ok: boolean; body: string; headers: Map<string, string>; clone(): Res; text(): Promise<string> };
const res = (body: string, type = "text/html", ok = true): Res => ({ ok, body, headers: new Map([["content-type", type]]), clone() { return res(body, type, ok); }, async text() { return body; } });
type Req = { url: string };
const pathOf = (r: Req | string) => new URL(typeof r === "string" ? r : r.url, "https://example.test").pathname;

function load(netMs: number | "offline", saved: string | null, files: string[] = []) {
  const store = new Map<string, Map<string, Res>>();
  const netFiles = new Map<string, Res>();
  let skipped = false;
  let fetched = 0;
  const fetch = async (r: Req) => {
    fetched++;
    if (netMs === "offline") throw new Error("offline");
    if (netMs) await new Promise((done) => setTimeout(done, netMs));
    const path = pathOf(r);
    return netFiles.get(path) ?? res(`net:${path}`, path.endsWith(".js") ? "text/javascript" : "text/html");
  };
  const cache = (name: string) => {
    if (!store.has(name)) store.set(name, new Map());
    const m = store.get(name)!;
    return {
      match: async (r: Req | string) => m.get(pathOf(r)),
      put: async (r: Req | string, v: Res) => { m.set(pathOf(r), v); },
      add: async (r: Req) => { const v = await fetch(r); if (!v.ok) throw new Error("unavailable"); m.set(pathOf(r), v); },
    };
  };
  if (saved) cache("psm-test").put(SHELL, res(saved));
  const handlers: Record<string, (e: unknown) => void> = {};
  const sandbox = {
    self: { addEventListener: (t: string, f: (e: unknown) => void) => { handlers[t] = f; }, skipWaiting: () => { skipped = true; }, clients: { claim() {} } },
    location: { origin: "https://example.test" },
    caches: { open: async (nm: string) => cache(nm), match: async (r: Req) => { for (const m of store.values()) if (m.has(pathOf(r))) return m.get(pathOf(r)); }, keys: async () => [...store.keys()], delete: async (k: string) => store.delete(k) },
    fetch,
    Request: class { url: string; constructor(url: string) { this.url = url; } },
    URL, Promise, setTimeout, clearTimeout, Response: { error: () => ({ ok: false, body: "error" }) },
    indexedDB: {},
  };
  vm.runInNewContext(src.replace("__PSM_CACHE__", "psm-test").replace("__PSM_FILES__", JSON.stringify(files)), sandbox);
  const event = (name: string) => {
    let wait: Promise<unknown> | undefined;
    handlers[name]({ waitUntil: (p: Promise<unknown>) => { wait = p; } });
    assert.ok(wait);
    return wait;
  };
  const go = async (path: string, mode = "navigate") => {
    const t0 = Date.now();
    let p: Promise<Res> | null = null;
    const life: Promise<unknown>[] = [];
    handlers.fetch({ request: { url: `https://example.test${path}`, method: "GET", mode }, respondWith: (x: Promise<Res>) => { p = Promise.resolve(x); }, waitUntil: (x: Promise<unknown>) => life.push(x) });
    assert.ok(p, "the worker answered");
    const r = await p!;
    await Promise.all(life);
    return { r, ms: Date.now() - t0 };
  };
  return { go, event, store, netFiles, setNetwork: (state: number | "offline") => { netMs = state; }, skipped: () => skipped, fetches: () => fetched };
}

await ok("a fast network opens the fresh page without replacing the installed offline shell", async () => {
  const sw = load(50, "saved");
  const { r, ms } = await sw.go("/todolist-mobile/");
  assert.equal(r.body, "net:/todolist-mobile/");
  assert.ok(ms < 1000, `${ms} ms`);
  sw.setNetwork("offline");
  assert.equal((await sw.go(SHELL)).r.body, "saved");
});
await ok("a slow network (8 s): the saved page opens after about 1.5 s, not 8 s", async () => {
  const sw = load(8000, "saved");
  const { r, ms } = await sw.go("/todolist-mobile/");
  assert.equal(r.body, "saved");
  assert.ok(ms >= 1400 && ms < 2500, `${ms} ms`);
  console.log(`   measured: slow network 8000 ms, page answered in ${ms} ms (before 1.80: about 8000 ms)`);
});
await ok("offline: the saved page at once", async () => {
  const { r, ms } = await load("offline", "saved").go("/todolist-mobile/");
  assert.equal(r.body, "saved");
  assert.ok(ms < 500, `${ms} ms`);
});
await ok("slow and nothing saved yet: waits for the network", async () => {
  const { r } = await load(1800, null).go("/todolist-mobile/");
  assert.equal(r.body, "net:/todolist-mobile/");
});
await ok("the Gym scan reader files are fetched once, then come from the phone", async () => {
  const sw = load(0, null);
  const deps = ["/client/ocr/t7/worker.min.js", "/client/ocr/t7/core/tesseract-core-lstm.wasm.js",
    "/client/ocr/fast1/eng.traineddata.gz", "/client/ocr/fast1/deu.traineddata.gz"];
  for (const path of deps) assert.equal((await sw.go(path, "cors")).r.body, `net:${path}`);
  sw.setNetwork("offline");
  for (const path of deps) assert.equal((await sw.go(path, "cors")).r.body, `net:${path}`);
  assert.equal(sw.fetches(), deps.length, "the second time came from the cache");
  assert.ok(sw.store.has("psocr-1"), "its own cache, kept across app updates");
});

const app = "/client/assets/App-hash.js", css = "/client/assets/App-hash.css", photo = "/client/assets/gym.png";
const matching = '<meta name="psm-build" content="psm-test" />';
await ok("a complete install opens the app and a previously unopened chunk offline", async () => {
  const sw = load(0, null, [SHELL, app, css, photo]);
  sw.netFiles.set(SHELL, res(matching));
  sw.netFiles.set(css, res("css", "text/css"));
  sw.netFiles.set(photo, res("error", "text/html", false));
  await sw.event("install");
  assert.equal(sw.skipped(), true, "an optional image does not stop installation");
  sw.setNetwork("offline");
  assert.equal((await sw.go(SHELL)).r.body, matching);
  assert.equal((await sw.go(app, "cors")).r.body, `net:${app}`);
  assert.equal((await sw.go(css, "cors")).r.body, "css");
});

await ok("an install with a missing app chunk or mismatched shell leaves the current cache alone", async () => {
  for (const [shell, asset] of [[matching, res("404", "text/html", false)], [matching, res("SPA fallback")], ["shell from newer deploy", res("js", "text/javascript")]] as const) {
    const sw = load(0, null, [SHELL, app]);
    sw.netFiles.set(SHELL, res(shell));
    sw.netFiles.set(app, asset);
    sw.store.set("psm-old", new Map([[SHELL, res("old page")], [app, res("old chunk")]]));
    await assert.rejects(sw.event("install"), /Missing app asset|does not match/);
    assert.equal(sw.skipped(), false);
    assert.equal(sw.store.get("psm-test")?.has(SHELL) ?? false, false);
    assert.equal(sw.store.get("psm-old")?.get(app)?.body, "old chunk");
  }
});

await ok("activation retains the previous complete cache for a warm tab and the OCR cache", async () => {
  const sw = load("offline", "new page");
  sw.store.set("psm-oldest", new Map([[SHELL, res("oldest page")]]));
  sw.store.set("psm-previous", new Map([[SHELL, res("previous page")], [app, res("previous chunk", "text/javascript")]]));
  sw.store.set("psm-failed", new Map([[app, res("incomplete")]]));
  sw.store.set("psocr-1", new Map());
  await sw.event("activate");
  assert.deepEqual([...sw.store.keys()], ["psm-test", "psm-previous", "psocr-1"]);
  assert.equal((await sw.go(SHELL)).r.body, "new page");
  assert.equal((await sw.go(app, "cors")).r.body, "previous chunk");
  sw.store.get("psm-test")!.set(app, res("current chunk", "text/javascript"));
  assert.equal((await sw.go(app, "cors")).r.body, "current chunk");
});

await ok("a first visit without a cached shell cannot open the app offline", async () => {
  assert.equal((await load("offline", null).go(SHELL)).r.ok, false);
});

if (process.env.PS_TEST_DIST === "1") await ok("the real precache includes every built script and stylesheet, including the large app chunk", () => {
  const dir = new URL("../dist/client/assets/", import.meta.url);
  const built = readFileSync(new URL("../dist/todolist-mobile/sw.js", import.meta.url), "utf8");
  const manifest = JSON.parse(built.match(/^const FILES = (.+);$/m)![1]) as string[];
  const files = readdirSync(dir).filter((f) => /\.(js|css)$/.test(f));
  assert.ok(files.length);
  for (const f of files) assert.ok(manifest.includes(`/client/assets/${f}`), f);
  const html = readFileSync(new URL("../dist/todolist-mobile/index.html", import.meta.url), "utf8");
  assert.equal(html.match(/name="psm-build" content="([^"]+)"/)?.[1], built.match(/^const CACHE = "([^"]+)";/m)?.[1]);
});

console.log(`\n${n} passed`);
