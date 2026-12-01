// Run: node --experimental-strip-types tests/mobile-sw.test.ts
// PS 1.80 iPhone web app speed (todolist-mobile/static/sw.js): the service worker opens the saved page after 1.5 s when the
// network is slow, takes a fast network answer as before, falls back when offline, and keeps the Gym scan reader's files
// (/client/ocr/) after their first use. The real file runs in a sandbox with a fake network and fake caches.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import vm from "node:vm";

let n = 0;
const ok = async (name: string, fn: () => unknown) => { await fn(); n++; console.log("ok -", name); };
const src = readFileSync(new URL("../todolist-mobile/static/sw.js", import.meta.url), "utf8").replace("__PSM_CACHE__", "psm-test").replace("__PSM_FILES__", "[]");

type Res = { ok: boolean; body: string; headers: Map<string, string>; clone(): Res };
const res = (body: string, type = "text/html"): Res => ({ ok: true, body, headers: new Map([["content-type", type]]), clone() { return res(body, type); } });

function load(netMs: number | "offline", saved: string | null) {
  const store = new Map<string, Map<string, Res>>();
  const cache = (name: string) => {
    if (!store.has(name)) store.set(name, new Map());
    const m = store.get(name)!;
    return { match: async (r: { url?: string } | string) => m.get(typeof r === "string" ? r : new URL(r.url!).pathname) ?? undefined,
      put: async (r: { url?: string } | string, v: Res) => { m.set(typeof r === "string" ? r : new URL(r.url!).pathname, v); } };
  };
  if (saved) cache("psm-test").put("/todolist-mobile/", res(saved));
  const handlers: Record<string, (e: unknown) => void> = {};
  let fetched = 0;
  const sandbox = {
    self: { addEventListener: (t: string, f: (e: unknown) => void) => { handlers[t] = f; }, registration: {}, clients: {} },
    location: { origin: "https://example.test" },
    caches: { open: async (nm: string) => cache(nm), match: async (r: string) => { for (const m of store.values()) if (m.has(r)) return m.get(r); return undefined; }, keys: async () => [...store.keys()], delete: async () => true },
    fetch: (r: { url: string }) => { fetched++; return netMs === "offline" ? Promise.reject(new Error("offline")) : new Promise((ok2) => setTimeout(() => ok2(res(`net:${new URL(r.url).pathname}`, r.url.endsWith(".js") ? "text/javascript" : "text/html")), netMs)); },
    URL, Promise, setTimeout, clearTimeout, Response: { error: () => ({ ok: false, body: "error" }) },
    indexedDB: {},
  };
  sandbox.self.addEventListener = sandbox.self.addEventListener.bind(sandbox.self);
  vm.runInNewContext(src.replace(/\bself\.addEventListener/g, "self.addEventListener"), sandbox);
  const go = async (path: string, mode = "navigate") => {
    const t0 = Date.now();
    let p: Promise<Res> | null = null;
    handlers.fetch({ request: { url: `https://example.test${path}`, method: "GET", mode }, respondWith: (x: Promise<Res>) => { p = Promise.resolve(x); }, waitUntil: () => {} });
    assert.ok(p, "the worker answered");
    const r = await p!;
    return { r, ms: Date.now() - t0 };
  };
  return { go, store, fetches: () => fetched };
}

await ok("a fast network answers as before (the new page, kept for next time)", async () => {
  const sw = load(50, "saved");
  const { r, ms } = await sw.go("/todolist-mobile/");
  assert.equal(r.body, "net:/todolist-mobile/");
  assert.ok(ms < 1000, `${ms} ms`);
  await new Promise((d) => setTimeout(d, 10));
  assert.equal(sw.store.get("psm-test")!.get("/todolist-mobile/")!.body, "net:/todolist-mobile/");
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
  const sw = load(20, null);
  const a = await sw.go("/client/ocr/t7/worker.min.js", "cors");
  assert.equal(a.r.body, "net:/client/ocr/t7/worker.min.js");
  await new Promise((d) => setTimeout(d, 10));
  const b = await sw.go("/client/ocr/t7/worker.min.js", "cors");
  assert.equal(b.r.body, "net:/client/ocr/t7/worker.min.js");
  assert.equal(sw.fetches(), 1, "the second time came from the cache");
  assert.ok(sw.store.has("psocr-1"), "its own cache, kept across app updates");
});

console.log(`\n${n} passed`);
