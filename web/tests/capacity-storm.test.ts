// Capacity warnings (next release; design master-capacity v2 sections 2.2, 2.3 and 2.8): the REAL vault, the REAL capacity
// runtime and the REAL supabase-js against a fictional project, on a virtual clock. Request counts under the live message
// only 402 over a simulated hour (0 sockets, 0 whatsapp_status, 0 capacity reads, sign in at most once per 30 s), the
// resume after one success, the sign in words with and without a copy, a 402 without the token and an unrelated error, and
// the capacity read's missing function, denied and ok answers. FICTIONAL data only. Silent: no audio, no browser, no app,
// no real server, nothing left running.
// Run: node --import ./tests/silent-preload.mjs --experimental-strip-types tests/capacity-storm.test.ts
import assert from "node:assert/strict";
import { build } from "esbuild";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import vm from "node:vm";
import * as C from "../src/core/crypto.ts";
import { RED_PROJECT_URL } from "../src/core/project.ts";

const root = new URL("..", import.meta.url).pathname;
const KEY = "sb_publishable_fictional_capacity_fixture_key";
const BASE = Date.parse("2026-12-20T09:00:00.000Z");
const SEC = 1000, MIN = 60_000, H = 3_600_000;
const REAL_402 = JSON.stringify({ message: "Service for this project is restricted due to the following violations: exceed_egress_quota." });
const NOCODE_402 = JSON.stringify({ message: "Payment required" });

const CUSTOM_URL = "https://fictionalcustomproj1.supabase.co";   // a linked project of the person's own (not the developer's)
let bundle: vm.Script | undefined;
async function codeFor() {
  if (bundle) return bundle;
  const features = root + "core-root/features.json";
  const { outputFiles } = await build({ absWorkingDir: root, nodePaths: [root + "node_modules"], stdin: { resolveDir: root, contents: `
    export * as vault from "./src/core/vault";
    export * as cap from "./src/capacity";
    export { readWaStatus } from "./src/views/WhatsAppSettings";
    export { syncLine } from "./src/core/savestate";
    export { CapacityLockNote } from "./src/views/Capacity";
    export { createElement } from "react";
    export { renderToStaticMarkup } from "react-dom/server";
  ` }, bundle: true, format: "cjs", platform: "browser", write: false, logLevel: "silent", jsx: "automatic",
    loader: { ".css": "empty", ".png": "empty", ".svg": "empty", ".webp": "empty", ".mp3": "empty", ".wav": "empty", ".jpg": "empty", ".woff2": "empty" },
    define: { "process.env.NODE_ENV": '"production"', "import.meta.env": JSON.stringify({ MODE: "ps", DEV: false, BASE_URL: "/client/", VITE_SUPABASE_URL: RED_PROJECT_URL, VITE_SUPABASE_KEY: KEY }),
      __MASTER_VERSION__: JSON.stringify({ name: "V1.94", build: "fixture" }),
      __MASTER_BUILD__: JSON.stringify({ flavour: null, core: null, profile: null, features: JSON.parse(readFileSync(features, "utf8")).features, own: null }),
      __MASTER_WHATSNEW__: '""', __WEB_SRC__: '""', __WEB_BUILT__: '""' },
  });
  const script = new vm.Script(outputFiles[0].text, { filename: "capacity-storm.cjs" });
  bundle = script;
  return script;
}

type Account = { user: string; email: string; authPassword: string; raw: string; keys: Record<string, unknown> };
async function account(user: string): Promise<Account> {
  const pass = "fixture only, opens no account " + user.slice(0, 4);
  const email = await C.loginEmail(user);
  const { authPassword, kek } = await C.deriveFromPassphrase(pass, user, undefined, true);
  const raw = C.b64url(new Uint8Array(await crypto.subtle.exportKey("raw", kek)));
  const vk = await C.newAesKey();
  const kp = await C.newInboxKeypair();
  const keys = { user_id: user, wrapped_vk: await C.wrapKey(kek, vk, C.aad.vk), wrapped_vk_prev: null, public_key: kp.publicKey, wrapped_private_key: await C.encryptBytes(vk, kp.privatePkcs8, C.aad.priv) };
  return { user, email, authPassword, raw, keys };
}

let clock = 0;
const realWait = (ms = 0) => new Promise<void>((r) => setTimeout(r, ms));

type Hit = { origin: string; schema: string | null; path: string; grant: string | null; status: number; at: number };
function project(accounts: Account[]) {
  const s = { beforeAnswer: null as null | ((url: URL) => Promise<void>), hits: [] as Hit[], sockets: 0, quota: null as null | "all" | "data", body402: REAL_402, auth400: false, quotaPaths: [] as string[],
    capacity: "missing" as "missing" | "denied" | "ok" | "fail" | "quota500" | "budget", role: "red", tokens: new Map<string, string>(), refresh: new Map<string, string>() };
  const json = (status: number, body: unknown) => new Response(status === 204 ? null : JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
  const b64u = (o: unknown) => Buffer.from(JSON.stringify(o)).toString("base64url");
  const session = (a: Account) => {
    const iat = Math.floor((BASE + clock) / 1000), exp = iat + 3600;
    const token = `${b64u({ alg: "HS256", typ: "JWT" })}.${b64u({ sub: a.user, role: "authenticated", aud: "authenticated", exp, iat, n: s.tokens.size })}.c2ln`;
    const refresh = "fixture-refresh-" + (s.refresh.size + 1);
    s.tokens.set(token, a.user); s.refresh.set(refresh, a.user);
    return { access_token: token, token_type: "bearer", expires_in: 3600, expires_at: exp, refresh_token: refresh,
      user: { id: a.user, aud: "authenticated", role: "authenticated", email: a.email, app_metadata: {}, user_metadata: {}, created_at: new Date(BASE).toISOString() } };
  };
  function fetchFor(net: { onLine: boolean }) {
    return async (input: string | URL, init: RequestInit = {}): Promise<Response> => {
      if (!net.onLine) throw new TypeError("Load failed");
      const url = new URL(String(input));
      if (s.beforeAnswer) await s.beforeAnswer(url);
      const path = url.pathname, method = (init.method || "GET").toUpperCase(), body = typeof init.body === "string" ? init.body : "";
      const done = (r: Response) => { s.hits.push({ origin: url.origin, schema: new Headers(init.headers).get("content-profile"), path, grant: url.searchParams.get("grant_type"), status: r.status, at: clock }); return r; };
      const isAuth = path.startsWith("/auth/");
      if (s.quota === "all" || (s.quota === "data" && !isAuth) || s.quotaPaths.some((x) => path.includes(x))) return done(new Response(s.body402, { status: 402, headers: { "content-type": "application/json" } }));
      if (path === "/auth/v1/token") {
        if (s.auth400) return done(json(400, { code: "invalid_credentials", error_code: "invalid_credentials", msg: "Invalid login credentials" }));
        const b = JSON.parse(body || "{}");
        const a = url.searchParams.get("grant_type") === "refresh_token" ? accounts.find((x) => x.user === s.refresh.get(b.refresh_token)) : accounts.find((x) => x.email === b.email && x.authPassword === b.password);
        if (!a) return done(json(400, { code: "invalid_credentials", error_code: "invalid_credentials", msg: "Invalid login credentials" }));
        return done(json(200, session(a)));
      }
      if (isAuth) return done(json(204, null));
      if (!path.startsWith("/rest/v1/")) return done(json(200, { ok: true }));
      const table = path.slice("/rest/v1/".length);
      const user = s.tokens.get((new Headers(init.headers).get("Authorization") || "").replace(/^Bearer /, "")) ?? null;
      if (!user) return done(json(401, { code: "42501", message: `permission denied for ${table}` }));
      if (table === "rpc/vault_role") return done(json(200, s.role));
      if (table === "rpc/vault_probe") return done(json(200, { r: null, rfp: "0:0:null:0", i: "0", k: "0" }));
      if (table === "rpc/vault_capacity") {
        if (s.capacity === "missing") return done(json(404, { code: "PGRST202", details: null, hint: null, message: "Could not find the function public.vault_capacity without parameters in the schema cache" }));
        if (s.capacity === "denied") return done(json(403, { code: "42501", details: null, hint: null, message: "not allowed" }));
        if (s.capacity === "budget") return done(json(400, { code: "22000", message: "capacity aggregate unavailable" }));
        if (s.capacity === "fail") return done(json(500, { code: "XX000", message: "fixture failure" }));
        // Review r1, 1: a non-402 error that quotes the provider's quota words (never a confirmed block).
        if (s.capacity === "quota500") return done(json(500, { code: "XX000", details: null, hint: null, message: "upstream said exceed_egress_quota" }));
        return done(json(200, { v: 1, db: 279_000_000, files: 0, ro: false, at: new Date(BASE + clock).toISOString() }));
      }
      if (table === "rpc/whatsapp_status") return done(json(200, { linked: false }));
      if (table.startsWith("rpc/")) return done(json(200, null));
      if (table === "user_keys") return done(json(200, method === "GET" ? [accounts.find((a) => a.user === user)!.keys] : []));
      if (table === "records" && method === "POST") return done(json(201, (JSON.parse(body) as { id: string; deleted: boolean }[]).map((r) => ({ id: r.id, workspace_id: null, author_id: user, deleted: r.deleted, updated_at: new Date(BASE + clock).toISOString().replace("Z", "+00:00") }))));
      return done(json(200, []));
    };
  }
  function socketFor() {
    return class FakeSocket {
      static CONNECTING = 0; static OPEN = 1; static CLOSING = 2; static CLOSED = 3;
      readyState = 0; binaryType = "arraybuffer"; url: string; bufferedAmount = 0;
      onopen: ((e: unknown) => void) | null = null; onclose: ((e: unknown) => void) | null = null; onerror: ((e: unknown) => void) | null = null; onmessage: unknown = null;
      constructor(url: string) {
        this.url = String(url); s.sockets++;
        // The real restricted project answers the handshake with 402: page code only sees a failed socket.
        setTimeout(() => { if (this.readyState === 3) return; this.readyState = 3; this.onerror?.({}); this.onclose?.({ code: 1006, reason: "fixture", wasClean: false }); }, 0).unref();
      }
      send() {} close() { if (this.readyState === 3) return; this.readyState = 3; this.onclose?.({ code: 1000, reason: "", wasClean: true }); }
      addEventListener() {} removeEventListener() {}
    };
  }
  return { s, fetchFor, socketFor };
}

/** IndexedDB in memory (kept across a lock), enough for the vault's cache. */
function database() {
  const stores = new Map<string, Map<string, unknown>>();
  const map = (name: string) => { if (!stores.has(name)) stores.set(name, new Map()); return stores.get(name)!; };
  return { open(name: string) {
    const m = map(name);
    const request = { onsuccess: () => {}, onupgradeneeded: null, result: { close() {}, objectStoreNames: { contains: () => true }, createObjectStore() {}, transaction() {
      const staged = new Map<string, { v?: unknown; del?: true }>();
      const read = (k: string) => staged.has(k) ? (staged.get(k)!.del ? undefined : staged.get(k)!.v) : m.get(k);
      const tx: any = { oncomplete: () => {}, onerror: () => {}, onabort: () => {}, error: null, abort() {},
        objectStore: () => ({
          get(key: string) { const q = { onsuccess: () => {}, onerror: () => {}, result: undefined as unknown }; const r = structuredClone(read(key)); queueMicrotask(() => { q.result = r; q.onsuccess(); }); return q; },
          put(value: unknown, key: string) { staged.set(key, { v: structuredClone(value) }); return {}; },
          delete(key: string) { staged.set(key, { del: true }); },
          getAllKeys(range: { lower: string; upper: string }) {
            const q = { onsuccess: () => {}, onerror: () => {}, result: undefined as unknown };
            const keys = new Set<string>([...m.keys(), ...staged.keys()]);
            const r = [...keys].filter((k) => read(k) !== undefined && k >= range.lower && k <= range.upper).sort();
            queueMicrotask(() => { q.result = r; q.onsuccess(); });
            return q;
          },
        }) };
      setTimeout(() => { for (const [k, x] of staged) if (x.del) m.delete(k); else m.set(k, x.v); tx.oncomplete(); }, 0);
      return tx;
    } } };
    queueMicrotask(() => request.onsuccess());
    return request;
  } };
}

/** One Mac page on a virtual clock: timers of 1 ms or more wait for advance(); shorter ones run at once. */
async function device(p: ReturnType<typeof project>, url = RED_PROJECT_URL) {
  const code = await codeFor();
  const net = { onLine: true, userAgent: "Macintosh", language: "en-GB" };
  class DeviceDate extends Date {
    constructor(...a: unknown[]) { if (a.length === 0) super(BASE + clock); else super(...(a as [string])); }
    static now() { return BASE + clock; }
  }
  const values = new Map<string, string>();
  const storage = { getItem: (k: string) => values.get(k) ?? null, setItem: (k: string, v: string) => values.set(k, String(v)), removeItem: (k: string) => values.delete(k), key: (i: number) => [...values.keys()][i] ?? null, get length() { return values.size; }, clear: () => values.clear() };
  const keys = () => [...values.keys()];
  const ev = new EventTarget();
  const el = () => ({ style: {}, classList: { add() {}, remove() {}, contains: () => false, toggle() {} }, dataset: {}, setAttribute() {}, appendChild() {}, remove() {}, addEventListener() {} });
  const doc = Object.assign(new EventTarget(), { visibilityState: "visible", hidden: false, querySelector: () => null, querySelectorAll: () => [], createElement: el, head: el(), body: el(), documentElement: el() });
  const module = { exports: {} as Record<string, any> };
  let seq = 0, alive = true;
  const queue = new Map<number, { at: number; f: () => void }>();
  const posted: string[] = [];
  const quiet = { ...console, log() {}, info() {}, warn() {}, error() {} };
  const serverFetch = p.fetchFor(net);
  const context = vm.createContext({ module, exports: module.exports, require: createRequire(import.meta.url), console: quiet,
    URL, URLSearchParams, TextEncoder, TextDecoder, ArrayBuffer, Uint8Array, DataView, Event, EventTarget, structuredClone, crypto, atob, btoa, performance, Date: DeviceDate,
    Headers, Request, Response, AbortController, AbortSignal, Blob, FormData, ReadableStream, WebSocket: p.socketFor(), queueMicrotask, MessageChannel,   // MessageChannel: react-dom/server's scheduler (the lock note render)
    navigator: net, indexedDB: database(), localStorage: storage, sessionStorage: storage, location: new URL("ps://app/client/"), document: doc,
    webkit: { messageHandlers: { ps: { postMessage: (m: string) => { posted.push(m); } } } },
    setTimeout: (f: () => void, ms = 0) => {
      if (!(ms >= 1)) { const t = setTimeout(() => { if (alive) f(); }, 0); t.unref(); return t; }
      const id = ++seq; queue.set(id, { at: clock + ms, f }); return id;
    },
    clearTimeout: (id: unknown) => { if (typeof id === "number") queue.delete(id); else clearTimeout(id as ReturnType<typeof setTimeout>); },
    setInterval: () => 0, clearInterval: () => {}, requestAnimationFrame: () => 0, cancelAnimationFrame: () => {},
    addEventListener: ev.addEventListener.bind(ev), removeEventListener: ev.removeEventListener.bind(ev), dispatchEvent: ev.dispatchEvent.bind(ev),
    matchMedia: () => ({ matches: false, addEventListener() {}, removeEventListener() {} }),
    fetch: (i: string | URL, init?: RequestInit) => alive ? serverFetch(i, init) : new Promise<Response>(() => {}),
  });
  if (url !== RED_PROJECT_URL) context.__psProject = { url, key: KEY, schema: "ps" };
  context.window = context; context.globalThis = context; context.self = context;
  code.runInContext(context);
  const page = module.exports, v = page.vault;
  page.cap.startCapacity();
  const settle = async (n = 6) => { for (let i = 0; i < n; i++) await realWait(2); };
  /** Moves the clock in 5 s steps (the vault's own nudge interval runs at each), firing every timer that falls due. */
  async function advance(ms: number, each?: (t: number) => void | Promise<void>) {
    const end = clock + ms;
    while (clock < end) {
      clock = Math.min(end, clock + 5 * SEC);
      for (let guard = 0; guard < 200; guard++) {
        const due = [...queue.entries()].filter(([, t]) => t.at <= clock).sort((a, b) => a[1].at - b[1].at);
        if (!due.length) break;
        for (const [id, t] of due) { queue.delete(id); try { t.f(); } catch { /* the page's own */ } }
        await settle(2);
      }
      v.nudge();
      await each?.(clock);
      await settle(3);
    }
  }
  return { v, page, values, keys, posted, net, advance, settle, open: (a: Account) => v.unlockRemembered(a.user, a.authPassword, a.raw),
    fire: (e: Event) => ev.dispatchEvent(e),
    asks: () => posted.filter((m) => JSON.parse(m).type === "capacity:device").length,
    lockNote: (err: string) => page.renderToStaticMarkup(page.createElement(page.CapacityLockNote, { err })) as string,
    kill() { alive = false; queue.clear(); } };
}

let passed = 0, failed = 0;
const check = async (name: string, f: () => Promise<void>) => {
  clock = 0;
  try { await f(); passed++; console.log(`ok - ${name}`); }
  catch (e) { failed++; console.log(`not ok - ${name}\n    ${String((e as Error).stack || e).split("\n").slice(0, 8).join("\n    ")}`); }
};
const note = (t: string) => console.log(`    (${t})`);
const A = await account("11111111-2222-4333-8444-555555555555");
const B = await account("22222222-3333-4444-8555-666666666666");
const count = (p: ReturnType<typeof project>, from: number, f: (h: Hit) => boolean) => p.s.hits.slice(from).filter(f).length;
const signIns = (p: ReturnType<typeof project>, from: number) => p.s.hits.slice(from).filter((h) => h.path === "/auth/v1/token" && h.grant === "password");

/** A Mac that opened A once (a saved copy), then locked. */
async function cached(p: ReturnType<typeof project>) {
  const d = await device(p);
  await d.open(A); await d.settle(20);
  d.v.lock(); await d.settle(4);
  return d;
}

await check("live message only 402 at sign in WITH a copy: opens local only; over a simulated hour 0 sockets, 0 whatsapp_status, 0 capacity reads, no data request, sign in at most once per 30 s; the block line says 'Opened' only after the verified unlock", async () => {
  const p = project([A]);
  const d = await cached(p);
  p.s.quota = "all";
  const from = p.s.hits.length, sockets = p.s.sockets;
  await d.open(A); await d.settle(10);
  assert.equal(d.v.vaultStore.get().status, "unlocked"); assert.equal(d.v.localMode(), true);
  assert.equal(d.v.blockState()?.code, "exceed_egress_quota");
  const line = d.page.cap.capStore.get().line;
  assert.equal(line?.kind, "block");
  // Review r1, 3: the verified, unlocked list carries the help for the quota and the plan (plan not set here).
  assert.deepEqual([...line.lines], ["You cannot sign in right now. Your Supabase plan has used up its data for this month.", "Opened from the copy on this device.", "At Supabase you see what was used, and the larger plans."]);
  // Any page module that joins a live channel on unlock (the Mac's link, Second Computer and fitness pokes do): the
  // realtime client then reconnects on its own timer (about 325 an hour on Grace under the live 402).
  d.v.sb.channel("fixture-live").subscribe();
  let wa = 0;
  await d.advance(H, (t) => { if (t % (5 * MIN) === 0) { wa++; void d.page.readWaStatus(); } });   // the "Did you know?" intro's 5 minute read
  const signs = signIns(p, from);
  note(`${p.s.hits.length - from} requests in the hour: ${signs.length} sign ins, ${wa} automatic WhatsApp reads asked`);
  assert.equal(p.s.sockets - sockets, 0, "no realtime socket");
  assert.equal(count(p, from, (h) => h.path.endsWith("/rpc/whatsapp_status")), 0, "no whatsapp_status");
  assert.equal(count(p, from, (h) => h.path.endsWith("/rpc/vault_capacity")), 0, "no capacity read");
  assert.equal(count(p, from, (h) => !h.path.startsWith("/auth/")), 0, "no data request");
  assert.ok(signs.length >= 100 && signs.length <= 121, `about one sign in per 30 s (${signs.length})`);
  for (let i = 1; i < signs.length; i++) assert.ok(signs[i].at - signs[i - 1].at >= 30 * SEC, "spaced at least 30 s");
  // The block lifts: one successful sign in resumes everything, the block clears, one capacity read goes (missing: Not set up).
  p.s.quota = null;
  const back = p.s.hits.length;
  await d.advance(2 * MIN);
  assert.equal(d.v.localMode(), false, "normal mode again");
  assert.equal(d.v.blockState(), null, "the block cleared");
  assert.equal(d.page.cap.capStore.get().line, null, "the line went");
  await d.advance(10 * MIN);
  assert.equal(count(p, back, (h) => h.path.endsWith("/rpc/vault_capacity")), 1, "one capacity read after the resume");
  const rows = d.page.cap.capStore.get().rows;
  assert.equal(rows.find((r: any) => r.project === "vault").reading.state, "notSetUp", "the missing function shows Not set up");
  await d.advance(H);
  assert.equal(count(p, back, (h) => h.path.endsWith("/rpc/vault_capacity")), 1, "never asked again this session");
  d.kill();
});

await check("live 402 at sign in WITHOUT a copy: refused with the block and the no copy line; 402 without the token: no usage or upgrade claim; unrelated 400: Grace's words, no block", async () => {
  const p = project([A]);
  const d = await device(p);
  p.s.quota = "all";
  p.s.body402 = REAL_402.replace("quota.", "quota");   // message only, no terminal punctuation
  const e1 = await d.open(A).then(() => null, (x: Error) => x.message);
  assert.equal(e1, "You cannot sign in right now. Your Supabase plan has used up its data for this month. There is no copy on this device yet. You can sign in once Supabase opens it again.");
  assert.notEqual(d.v.vaultStore.get().status, "unlocked");
  assert.equal(d.page.cap.capStore.get().open, false, "locked: no readings, no account details");
  assert.equal(d.page.cap.capStore.get().rows.length, 0);
  assert.equal(d.page.cap.capMirrorOut(), null);
  p.s.body402 = NOCODE_402;
  d.v.quotaBlock.clear();
  const e2 = await d.open(A).then(() => null, (x: Error) => x.message);
  assert.equal(e2, "You cannot sign in right now. Supabase has limited your project and gave no reason.");
  assert.ok(!/upgrade|plan|quota|usage/i.test(e2!), "no usage or upgrade claim");
  assert.equal(d.v.blockState()?.code, "restricted");
  p.s.quota = null; p.s.auth400 = true; d.v.quotaBlock.clear();
  const e3 = await d.open(A).then(() => null, (x: Error) => x.message);
  assert.equal(e3, "Wrong username or passphrase.", "an unrelated refusal keeps Grace's words");
  assert.equal(d.v.blockState(), null, "and records no block");
  d.kill();
});

await check("402 during a running session: loops pause, the block shows with plan help; over an hour 0 sockets, 0 whatsapp_status, 0 capacity reads, probes only; one probe success resumes and clears the block", async () => {
  const p = project([A]);
  p.s.capacity = "ok";
  const d = await device(p);
  await d.open(A); await d.settle(20);
  await d.advance(30 * SEC);
  assert.equal(count(p, 0, (h) => h.path.endsWith("/rpc/vault_capacity")), 1, "the unlock's one capacity read");
  d.page.cap.capSetPlan("pro");
  p.s.quota = "data";
  const from = p.s.hits.length;
  await d.advance(2 * MIN);
  assert.equal(d.v.blockState()?.code, "exceed_egress_quota", "the block is recorded from an observed answer");
  const sockets = p.s.sockets;
  d.v.sb.channel("fixture-live").subscribe();
  await d.advance(H, (t) => { if (t % (5 * MIN) === 0) void d.page.readWaStatus(); });
  const line = d.page.cap.capStore.get().line;
  assert.equal(line?.kind, "block");
  assert.equal(line.lines[0], "Sync is paused. Your Supabase plan has used up its data for this month.");
  assert.equal(line.lines[1], "At Supabase you see what was used and what more would cost.");
  assert.equal(p.s.sockets - sockets, 0, "no realtime socket while blocked");
  assert.equal(count(p, from, (h) => h.path.endsWith("/rpc/whatsapp_status")), 0, "no whatsapp_status");
  assert.equal(count(p, from, (h) => h.path.endsWith("/rpc/vault_capacity")), 0, "no capacity read");
  const probes = count(p, from, (h) => h.path.endsWith("/rpc/vault_probe"));
  const data = count(p, from, (h) => !h.path.startsWith("/auth/"));
  note(`${p.s.hits.length - from} requests in the hour: ${probes} probes, ${data} data`);
  assert.ok(data <= 8, `only the paused loops' first answer and the spaced probes (${data})`);
  assert.equal(d.page.syncLine({ pendingCount: 0, syncError: "Offline. Changes are saved on this device and will sync." }, line.lines[0]), line.lines[0], "the sync line names the block instead of promising a sync");
  assert.equal(d.page.syncLine({ pendingCount: 1, unsaved: true, syncError: "Offline. Changes are saved on this device and will sync." }, line.lines[0]), "Not saved on this device yet", "Grace's not saved wins");
  p.s.quota = null;
  await d.advance(4 * H);
  assert.equal(d.v.blockState(), null, "one probe success cleared the block");
  assert.equal(d.page.cap.capStore.get().line, null);
  assert.ok(p.s.sockets > sockets, "the socket is allowed again after the resume");
  d.kill();
});

await check("capacity read: ok shows the reading for the primary owner; denied (42501) shows primary owner only; a client never asks; lock clears the scoped cache", async () => {
  const p = project([A, B]);
  p.s.capacity = "ok";
  const d = await device(p);
  await d.open(A); await d.settle(20); await d.advance(30 * SEC);
  const v1 = d.page.cap.capStore.get();
  const db = v1.rows.find((r: any) => r.project === "vault" && r.reading.kind === "dbsize").reading;
  assert.equal(db.used, 279_000_000); assert.equal(db.freshness, "live");
  assert.ok(d.keys().some((k: string) => k.startsWith("ps.cap.cloud:")), "cached for this project and account");
  assert.ok(v1.rows.some((r: any) => r.project === "cincee" && r.reading.state === "notLinked"), "Cincee: not linked (the developer's project only)");
  d.v.lock(); await d.settle(4);
  assert.equal(d.keys().some((k: string) => k.startsWith("ps.cap.cloud:")), false, "lock clears it");
  assert.equal(d.page.cap.capStore.get().open, false);
  p.s.capacity = "denied";
  await d.open(A); await d.settle(20); await d.advance(30 * SEC);
  assert.equal(d.page.cap.capStore.get().rows.find((r: any) => r.project === "vault").reading.state, "primaryOnly");
  d.v.lock(); await d.settle(4);
  p.s.role = "owner";   // an invited owner: never asks
  const before = count(p, 0, (h) => h.path.endsWith("/rpc/vault_capacity"));
  await d.open(B); await d.settle(20); await d.advance(7 * H);
  assert.equal(count(p, 0, (h) => h.path.endsWith("/rpc/vault_capacity")), before, "not the primary owner: no read");
  assert.equal(d.page.cap.capStore.get().rows.find((r: any) => r.project === "vault").reading.state, "primaryOnly");
  assert.ok(!d.page.cap.capStore.get().rows.some((r: any) => r.project === "cincee"), "no Cincee row for another account");
  d.kill();
});

await check("device space: asked through the bridge, the Mac's reply drawn and never written to the vault or local storage", async () => {
  const p = project([A]);
  const d = await device(p);
  await d.open(A); await d.settle(20);
  // Review r1, 5: native drops an ask until it holds the unlocked state (the main page's state message), so none goes first.
  const bridge = readFileSync(root + "src/master.ts", "utf8");
  assert.match(bridge, /masterPost\(\{ type: "state", unlocked, payload: json \}\); \}\s+capNativeState\(unlocked\);/);
  assert.equal(d.asks(), 0, "no ask before native holds the unlocked state");
  d.page.cap.capNativeState(true);
  assert.equal(d.asks(), 1, "asked right after the state");
  await d.advance(60 * SEC);
  assert.equal(d.asks(), 3, "an unanswered ask is sent again at most twice, 5 s apart");
  await d.advance(10 * MIN);
  assert.equal(d.asks(), 3, "then it waits for the 30 minute cadence");
  await d.advance(21 * MIN);
  assert.equal(d.asks(), 6, "the cadence asks again (with its two bounded retries, still unanswered)");
  d.page.cap.deviceCapMessage({ type: "capacity:device:reply", available: 30e9, total: 460e9, asOf: BASE + clock });
  const dev = d.page.cap.capStore.get().rows.find((r: any) => r.project === "device").reading;
  assert.equal(dev.used, 430e9);
  assert.equal(d.page.cap.capStore.get().line.lines[0], "This Mac is nearly full. 30 GB free.");
  // Device local alert state only (its limit, to re-arm on a change): the reading itself is kept in memory, never stored.
  const holding = d.keys().filter((k: string) => /30000000000|460000000000/.test(d.values.get(k) ?? ""));
  assert.deepEqual([...holding], ["ps.cap.alerts"], "only this device's alert state");
  assert.ok(!/30000000000/.test(d.values.get("ps.cap.alerts") ?? ""), "the free space reading is not stored");
  const vaultDocs = [...d.v.vaultStore.get().docs.values()].map((x: any) => JSON.stringify(x.data));
  assert.ok(!vaultDocs.some((t: string) => /460000000000/.test(t)), "never in the vault");
  d.kill();
});

// ---------- review round 1 regression cases ----------
await check("r1 finding 1: a repeated non-402 capacity error quoting the quota words stays bounded (5 min, 30 min backoff) and records no block", async () => {
  const p = project([A]);
  p.s.capacity = "quota500";
  const d = await device(p);
  await d.open(A); await d.settle(20);
  await d.advance(H);
  const n = count(p, 0, (h) => h.path.endsWith("/rpc/vault_capacity"));
  note(`${n} capacity reads in the hour`);
  assert.equal(n, 3, `bounded (${n})`);
  assert.equal(d.v.blockState(), null, "a 500 is never a confirmed block");
  d.kill();
});
await check("r2: isolated capacity 402 suppresses routine reads until a fresh designated probe restores the session", async () => {
  const p = project([A]);
  p.s.capacity = "ok";
  p.s.quotaPaths = ["/rest/v1/rpc/vault_capacity"];
  const d = await device(p);
  await d.open(A); await d.settle(20); await d.advance(2 * MIN);
  d.page.cap.capMeasureNow();
  await d.advance(5 * MIN);
  assert.equal(d.v.blockState()?.code, "exceed_egress_quota");
  assert.equal(d.page.cap.capStore.get().line.lines[0], "Sync is paused. Your Supabase plan has used up its data for this month.");
  assert.equal(count(p, 0, (h) => h.path.endsWith("/rpc/vault_capacity")), 1);
  assert.equal(d.v.blockState()?.op, "capacity");
  assert.ok(!d.keys().some((k) => k.startsWith("ps.vault.loopPause:")), "ordinary loops were never paused");
  const from = p.s.hits.length, sockets = p.s.sockets;
  p.s.quotaPaths = [];
  await d.v.sb.rpc("vault_probe");   // the ordinary pull's RPC is not designated
  await d.advance(7 * MIN, (t) => {
    if (t % MIN === 0) { d.page.cap.capMeasureNow(); void d.page.readWaStatus(); }
  });
  assert.equal(d.v.blockState()?.op, "capacity", "only fourteen minutes have elapsed");
  assert.equal(count(p, from, (h) => /rpc\/(vault_capacity|whatsapp_status)$/.test(h.path)), 0);
  assert.equal(p.s.sockets, sockets);
  await d.advance(2 * MIN);
  assert.equal(d.v.blockState(), null);
  assert.equal(d.page.cap.capStore.get().line, null);
  assert.ok(p.s.sockets > sockets, "reconnected");
  assert.equal(signIns(p, from).length, 0);
  assert.equal(count(p, from, (h) => h.path.endsWith("/rpc/vault_capacity")), 1, "one resumed sample");
  assert.equal(count(p, from, (h) => h.path.endsWith("/rpc/whatsapp_status")), 0);
  d.kill();
});
await check("r2: isolated recovery backs off across immediate capacity refusals", async () => {
  const p = project([A]);
  p.s.quotaPaths = ["/rest/v1/rpc/vault_capacity"];
  const d = await device(p);
  await d.open(A); await d.settle(20);
  await d.advance(55 * MIN);
  const reads = p.s.hits.filter((h) => h.path.endsWith("/rpc/vault_capacity"));
  assert.equal(reads.length, 3, "initial, then recovery after 15 and 30 minutes");
  assert.ok(reads[1].at - reads[0].at >= 15 * MIN && reads[2].at - reads[1].at >= 30 * MIN);
  assert.equal(d.v.blockState()?.op, "capacity");
  assert.equal(count(p, 0, (h) => h.path.endsWith("/rpc/whatsapp_status")), 0);
  d.kill();
});
await check("r1: a 22000 storage budget refusal is a failed refresh, never a quota, zero or live reading", async () => {
  const p = project([A]);
  p.s.capacity = "ok";
  const d = await device(p);
  await d.open(A); await d.settle(20); await d.advance(2 * MIN);
  p.s.capacity = "budget";
  d.page.cap.capMeasureNow(); await d.settle(10);
  const row = d.page.cap.capStore.get().rows.find((r: any) => r.reading.kind === "dbsize").reading;
  assert.equal(row.used, 279_000_000);
  assert.equal(row.freshness, "cached");
  assert.equal(row.refreshFailed, true);
  assert.equal(d.v.blockState(), null);
  await d.advance(4 * MIN);
  assert.equal(count(p, 0, (h) => h.path.endsWith("/rpc/vault_capacity")), 2);
  d.kill();
});
await check("r1 finding 2: the primary owner of a linked project of their own reads totals; Cincee is not listed there", async () => {
  const p = project([A]);
  p.s.capacity = "ok";
  const d = await device(p, CUSTOM_URL);
  await d.open(A); await d.settle(20); await d.advance(30 * SEC);
  assert.equal(d.v.PROJECT.custom, true, "linked through the native project injection");
  assert.equal(d.v.capacityScope().primary, true);
  assert.equal(d.v.vaultStore.get().red, false, "not the developer's project");
  const request = p.s.hits.find((h) => h.path.endsWith("/rpc/vault_capacity"));
  assert.equal(request?.origin, CUSTOM_URL);
  assert.equal(request?.schema, "ps", "uses the linked schema");
  assert.equal(count(p, 0, (h) => h.path.endsWith("/rpc/vault_capacity")), 1, "the primary owner's one read");
  const rows = d.page.cap.capStore.get().rows;
  assert.equal(rows.find((r: any) => r.project === "vault").reading.state, "ok");
  assert.ok(!rows.some((r: any) => r.project === "cincee"), "Cincee stays unlinked and only on the developer's project");
  // ensureSession yields to the SDK. A new refusal in that gap must suppress the send.
  const pending = d.v.readVaultCapacity();
  d.v.quotaBlock.hit({ code: "restricted", quota: null }, BASE + clock);
  assert.equal((await pending).why, "offline");
  assert.equal(count(p, 0, (h) => h.path.endsWith("/rpc/vault_capacity")), 1);
  d.v.quotaBlock.clear();
  const pendingLock = d.v.readVaultCapacity();
  d.v.lock();
  assert.equal((await pendingLock).why, "offline");
  assert.equal(count(p, 0, (h) => h.path.endsWith("/rpc/vault_capacity")), 1);
  await d.settle(5);
  p.s.role = "owner";
  await d.open(A); await d.settle(20); await d.advance(30 * SEC);
  assert.equal(d.v.capacityScope().primary, false, "cached primary status does not grant access");
  assert.equal(count(p, 0, (h) => h.path.endsWith("/rpc/vault_capacity")), 1);
  d.kill();
});
await check("r2: the second SDK token wait cannot dispatch for a new unlock, a foreign or missing bearer, or a new block", async () => {
  const p = project([A, B]);
  p.s.capacity = "ok";
  const d = await device(p);
  await d.open(A); await d.settle(20);
  const auth = d.v.sb.auth;
  const reads = () => count(p, 0, (h) => h.path.endsWith("/rpc/vault_capacity"));
  assert.equal(reads(), 1, "valid dispatch works");
  for (const change of ["foreign", "anonymous", "peer", "reopen", "lock"]) {
    const getSession = auth.getSession.bind(auth);
    let calls = 0, waiting = false;
    let release!: () => void;
    const gate = new Promise<void>((resolve) => { release = resolve; });
    auth.getSession = async () => {
      const second = ++calls === 2;
      const result = await getSession();
      if (!second) return result;
      waiting = true;
      await gate;
      if (change === "anonymous") return { data: { session: null }, error: null };
      if (change === "foreign") {
        // Keep the session's user A but substitute a bearer whose actual subject is B.
        const token = ["e30", Buffer.from(JSON.stringify({ sub: B.user })).toString("base64url"), "c2ln"].join(".");
        return { data: { session: { ...result.data.session, access_token: token } }, error: null };
      }
      return result;
    };
    const pending = d.v.readVaultCapacity();
    await d.settle(10);
    auth.getSession = getSession;
    assert.ok(waiting, "reached the token lookup inside the SDK");
    if (change === "peer") {
      // A new restriction is in storage but the event has not been delivered.
      d.values.set("ps.vault.quotaBlocked:" + RED_PROJECT_URL, JSON.stringify({ code: "restricted", since: BASE + clock }));
    }
    if (change === "lock" || change === "reopen") {
      d.v.lock(); await d.settle(5);
      if (change === "reopen") { await d.open(A); await d.settle(20); }
    }
    const before = reads();
    release();
    assert.equal((await pending).ok, false, change);
    assert.equal(reads(), before, change + " never reached transport, including generic retry");
    if (change === "peer") { assert.ok(d.v.quotaBlocked()); d.v.quotaBlock.clear(); }
  }
  const before = reads();
  await d.v.sb.rpc("vault_capacity");
  assert.equal(reads(), before, "an unmarked SDK call is also refused");
  d.kill();
});
await check("a same-millisecond late SDK 402 cannot overwrite a peer clear in either event order", async () => {
  const p = project([A]);
  const d = await device(p);
  await d.open(A); await d.settle(20);
  const key = "ps.vault.quotaBlocked:" + RED_PROJECT_URL;
  const path = "/rest/v1/rpc/vault_role";
  p.s.quotaPaths = [path];
  await d.v.sb.rpc("vault_role");
  assert.ok(d.v.quotaBlocked());
  for (const eventFirst of [false, true]) {
    clock += SEC;
    let release!: () => void, waiting = false;
    const gate = new Promise<void>((resolve) => { release = resolve; });
    p.s.beforeAnswer = async (url) => {
      if (url.pathname === path) { waiting = true; await gate; }
    };
    const refusal = Promise.resolve(d.v.sb.rpc("vault_role"));
    await d.settle();
    assert.ok(waiting, "the request reached transport before the peer clear");
    const clear = JSON.stringify({ clearedAt: BASE + clock });
    d.values.set(key, clear);
    const deliver = () => d.fire(Object.assign(new Event("storage"), { key }));
    if (eventFirst) deliver();
    release();
    assert.equal((await refusal).status, 402);
    assert.equal(d.values.get(key), clear);
    assert.equal(d.v.blockState(), null, "the peer clear survived the late response");
    if (!eventFirst) deliver();
    p.s.beforeAnswer = null;
    assert.equal((await d.v.sb.rpc("vault_role")).status, 402);
    assert.equal(d.v.blockState()?.op, "role", "a new refusal at the same time still blocks");
  }
  d.kill();
});
await check("a refresh success crossing lock is not recovery", async () => {
  const p = project([A]);
  const d = await device(p);
  await d.open(A); await d.settle(20);
  const { refresh_token } = (await d.v.sb.auth.getSession()).data.session;
  clock += SEC;
  p.s.quotaPaths = ["/auth/v1/token"];
  p.s.body402 = NOCODE_402;
  const first = await d.v.sb.auth.refreshSession({ refresh_token });
  assert.equal(first.error?.status, 402);
  assert.equal(d.v.blockState()?.code, "restricted");
  assert.equal(d.v.blockState()?.op, undefined);
  p.s.quotaPaths = [];
  clock += MIN + SEC;   // The installed SDK caches the failed refresh for 60 seconds.
  let release!: () => void, waiting = false;
  const gate = new Promise<void>((resolve) => { release = resolve; });
  p.s.beforeAnswer = async (url) => {
    if (url.pathname === "/auth/v1/token" && url.searchParams.get("grant_type") === "refresh_token") {
      waiting = true;
      await gate;
    }
  };
  const from = p.s.hits.length;
  const success = (h: Hit) => h.grant === "refresh_token" && h.status === 200;
  const pending = d.v.sb.auth.refreshSession({ refresh_token });
  await d.settle();
  assert.ok(waiting, "the SDK issued a new refresh after cooldown");
  assert.equal(count(p, from, success), 0, "the successful response is held");
  d.v.lock();
  assert.equal(d.v.vaultStore.get().status, "locked");
  release();
  await pending;
  assert.equal(count(p, from, success), 1, "the held 200 reached the SDK after lock");
  assert.equal(d.v.vaultStore.get().status, "locked");
  assert.equal(d.v.blockState()?.code, "restricted", "the raw refresh answer did not clear the restriction");
  d.kill();
});
await check("r1 finding 3 and decision 4: an older named block and a fresh 402 with no reason refuse with this attempt's words; the lock note never joins an unrelated refusal", async () => {
  const p = project([A]);
  const d = await device(p);
  p.s.quota = "all";
  await d.open(A).catch(() => {});
  assert.equal(d.v.blockState()?.code, "exceed_egress_quota", "an older named block is stored");
  p.s.body402 = NOCODE_402;
  const e = await d.open(A).then(() => null, (x: Error) => x.message);
  assert.equal(e, "You cannot sign in right now. Supabase has limited your project and gave no reason.", "this attempt's classification");
  const line = "You cannot sign in right now. Your Supabase plan has used up its data for this month.";
  assert.ok(d.lockNote("").includes(line), "locked and idle: the stored block line");
  assert.equal(d.lockNote(e), "", "no stored advice joins the codeless refusal");
  p.s.quota = null; p.s.auth400 = true;
  const unrelated = await d.open(A).then(() => "", (x: Error) => x.message);
  assert.equal(unrelated, "Wrong username or passphrase.");
  assert.equal(d.lockNote(unrelated), "", "an unrelated refusal shows only its own reason");
  d.kill();
});
await check("r1 finding 6: a block clears only on a successful retry of its own operation, never on another loop read; another page's recovery is heard and reconnects", async () => {
  const p = project([A]);
  const d = await device(p);
  await d.open(A); await d.settle(20); await d.advance(30 * SEC);
  p.s.quotaPaths = ["/rest/v1/rpc/vault_role"];
  await d.v.sb.rpc("vault_role");
  await d.settle(4);
  assert.equal(d.v.blockState()?.op, "role");
  const start = p.s.hits.length;
  await d.v.sync(); await d.advance(2 * MIN);
  await d.v.sb.rpc("vault_probe");
  assert.ok(count(p, start, (h) => h.path === "/rest/v1/rpc/vault_probe" && h.status === 200) > 0, "independent loop read succeeded");
  assert.ok(d.v.blockState(), "another resource answering does not end the block");
  p.s.quotaPaths = [];
  await d.v.sb.rpc("vault_role", { different: true });
  assert.ok(d.v.blockState(), "a different operation at the same path is no proof");
  await d.v.sb.rpc("vault_role");
  await d.settle(4);
  assert.equal(d.v.blockState(), null, "its own retry after the newest refusal ends it");
  p.s.quotaPaths = ["/storage/v1/object/"];
  await d.v.sb.storage.from("private").download("fictional-id");
  assert.equal(d.v.blockState()?.code, "exceed_egress_quota");
  assert.equal(d.v.blockState()?.op, undefined, "no retry key for a dynamic object path");
  assert.ok(![...d.values.values()].some((v) => v.includes("fictional-id")), "no object path persisted");
  // A peer recovers, blocks again and recovers. The second notification of a clear is inert.
  assert.equal(d.v.quotaBlock.prove(d.v.blockState()), true);
  assert.equal(d.page.cap.capStore.get().line, null);
  const key = d.keys().find((k: string) => k.startsWith("ps.vault.quotaBlocked:"))!;
  d.values.set(key, JSON.stringify({ code: "exceed_egress_quota", quota: "egress", since: BASE + clock, at: BASE + clock }));
  d.fire(Object.assign(new Event("storage"), { key }));
  assert.equal(d.page.cap.capStore.get().line?.kind, "block", "the other page's block is shown here at once");
  const sockets = p.s.sockets;
  d.values.set(key, JSON.stringify({ clearedAt: BASE + clock + 1 }));
  d.fire(Object.assign(new Event("storage"), { key }));
  assert.equal(d.page.cap.capStore.get().line, null, "and its recovery");
  const afterClear = d.page.cap.capStore.get();
  d.fire(Object.assign(new Event("storage"), { key }));
  assert.equal(d.page.cap.capStore.get(), afterClear, "no duplicate recovery notification");
  await d.advance(30 * SEC);
  assert.ok(p.s.sockets > sockets, "the live socket opens again");
  d.kill();
});

console.log(`\n${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);   // react-dom/server's scheduler may hold a message port open
