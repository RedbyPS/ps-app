// Master 1.89 syncmerge (the developer, 11 Dec 2026): the newest edit wins per field, a delete wins only over older edits, and the Mac
// and the phone never show two different lists. Two (and three) simulated devices: a Mac (the Master build), a phone (the Master
// GOS build) and, where it says so, a device still on 1.88 (the real 1.88 build from the reference tree), each with its
// own IndexedDB, network and CLOCK, on one fictional project. Real vault, real actions and REAL supabase-js; only the
// endpoints are fictional: a small PostgREST and GoTrue (author only, the server's own time on every write, upsert,
// sign in and refresh) and a small Realtime (join, heartbeat, broadcast relay), all in this process.
// The harness grew out of tests/offline-merge.test.ts (1.88 offline1). The pure rules are in tests/fieldtimes.test.ts.
// FICTIONAL data only. Silent: no audio, no browser, no Mac or phone app, no real server, nothing left running.
// Run: node --experimental-strip-types tests/sync-merge.test.ts
// SYNCMERGE_188=<a 1.88 web tree> names the old build (default: the 1.88 reference tree; skipped with a note
// when there is none). SYNCMERGE_ONLY=<words> runs only the checks whose name has them.
import assert from "node:assert/strict";
import { build } from "esbuild";
import { existsSync, readFileSync } from "node:fs";
import { createRequire } from "node:module";
import vm from "node:vm";
import * as C from "../src/core/crypto.ts";
import { RED_PROJECT_URL } from "../src/core/project.ts";

const here = new URL("..", import.meta.url).pathname;
const home = process.env.HOME ?? "";
const tree188 = [process.env.SYNCMERGE_188, `${home}/Projects/.worktrees/ps188-int/web/`, `${home}/Projects/.worktrees/ps189-syncmerge/base-7c36162e/`]
  .filter((t): t is string => !!t).map((t) => t.replace(/\/?$/, "/")).find((t) => existsSync(t + "src/core/vault.ts") && !existsSync(t + "src/core/fieldtimes.ts")) ?? null;
const KEY = "sb_publishable_fictional_syncmerge_fixture_key";
const BASE = Date.parse("2026-03-02T09:00:00.000Z");
const MIN = 60_000, HOUR = 3_600_000, DAY = 24 * HOUR;

async function bundle(tree: string, mode: "ps" | "gos") {
  const { outputFiles } = await build({ absWorkingDir: tree, nodePaths: [here + "node_modules"], stdin: { resolveDir: tree, contents: `
    export * as vault from "./src/core/vault";
    export { addTodo, updateTodo, setTodoDone, deleteTodo, restoreTodo, subtaskOp, saveSettings, resetTodos, newNote, saveNote } from "./src/core/actions";
    export { settings } from "./src/core/select";
    export { cleanPages } from "./src/core/lists";
  ` }, bundle: true, format: "cjs", platform: "browser", write: false, logLevel: "silent", jsx: "automatic",
    loader: { ".css": "empty", ".png": "empty", ".svg": "empty", ".webp": "empty", ".mp3": "empty", ".wav": "empty" },
    define: { "process.env.NODE_ENV": '"production"', "import.meta.env": JSON.stringify({ MODE: mode, DEV: false, BASE_URL: "/client/", VITE_SUPABASE_URL: RED_PROJECT_URL, VITE_SUPABASE_KEY: KEY }),
      __MASTER_VERSION__: JSON.stringify({ name: "V1.89", build: "fixture" }),
      __MASTER_BUILD__: JSON.stringify({ flavour: null, core: null, profile: null, features: JSON.parse(readFileSync(tree + (existsSync(tree + "core-root/features.json") ? "core-root/features.json" : "../features.json"), "utf8")).features, own: null }),
      __MASTER_WHATSNEW__: '""', __WEB_SRC__: '""', __WEB_BUILT__: '""' },
  });
  return new vm.Script(outputFiles[0].text, { filename: `syncmerge-${mode}.cjs` });
}
const codes = new Map<string, vm.Script>();
async function code(tree: string, mode: "ps" | "gos") {
  const k = tree + mode;
  if (!codes.has(k)) codes.set(k, await bundle(tree, mode));
  return codes.get(k)!;
}

/** One device's IndexedDB, in memory. slow: keys whose read answers only after that many ms (a cold phone). */
function database() {
  const stores = new Map<string, Map<string, unknown>>();
  const slow = new Map<string, number>();
  const map = (name: string) => { if (!stores.has(name)) stores.set(name, new Map()); return stores.get(name)!; };
  return { map, slow, open(name: string) {
    const m = map(name);
    const request = { onsuccess: () => {}, onupgradeneeded: null, result: { close() {}, objectStoreNames: { contains: () => true }, createObjectStore() {}, transaction() {
      const tx = { oncomplete: () => {}, onerror: () => {}, objectStore: () => ({
        get(key: string) { const q = { onsuccess: () => {}, onerror: () => {}, result: structuredClone(m.get(key)) }; const ms = slow.get(key); if (ms) setTimeout(() => q.onsuccess(), ms); else queueMicrotask(() => q.onsuccess()); return q; },
        put(value: unknown, key: string) { m.set(key, structuredClone(value)); return {}; },
        delete(key: string) { m.delete(key); },
      }) };
      queueMicrotask(() => tx.oncomplete());
      return tx;
    } } };
    queueMicrotask(() => request.onsuccess());
    return request;
  } };
}

type Account = { user: string; email: string; authPassword: string; raw: string; keys: Record<string, unknown>; vk: CryptoKey };
async function account(user: string): Promise<Account> {
  const pass = "fixture only, opens no account " + user.slice(0, 4);
  const email = await C.loginEmail(user);
  const { authPassword, kek } = await C.deriveFromPassphrase(pass, user, undefined, true);
  const raw = C.b64url(new Uint8Array(await crypto.subtle.exportKey("raw", kek)));
  const vk = await C.newAesKey();
  const kp = await C.newInboxKeypair();
  const keys = { user_id: user, wrapped_vk: await C.wrapKey(kek, vk, C.aad.vk), wrapped_vk_prev: null, public_key: kp.publicKey, wrapped_private_key: await C.encryptBytes(vk, kp.privatePkcs8, C.aad.priv) };
  return { user, email, authPassword, raw, keys, vk };
}

let clock = 0;   // true time since BASE: the server's clock, and every device's clock before its own error is added
const step = (ms = MIN) => { clock += ms; };
const wait = (ms = 0) => new Promise<void>((done) => setTimeout(done, ms));

type Rec = { id: string; workspace_id: null; author_id: string; ct: string; deleted: boolean; updated_at: string };
type Sock = { deliver(frame: string): void; topics: Map<string, { self: boolean }>; open: boolean };
/** The fictional project: sign in and refresh, records (author only, the server's time on every write), the probe, and
 *  a Realtime hub that relays broadcasts between the sockets joined to a topic. */
function project(accounts: Account[]) {
  const s = { records: new Map<string, Rec>(), tokens: new Map<string, string>(), refresh: new Map<string, string>(), tick: 0,
    /** Ids whose next upload lands on the server while its answer never reaches the device. */
    lose: new Set<string>(),
    /** While set, every write to records waits here until the test lets it through (two sends at the same moment). */
    gate: null as null | { net: object; ids: string[]; go: () => void }[],
    log: [] as { path: string; method: string; user: string | null; status: number; ids?: string[]; body: string; url: string; bytes: number; prefer?: string; net?: object }[],
    socks: new Set<Sock>(), relayed: [] as { topic: string; event: string }[] };
  const json = (status: number, body: unknown) => new Response(status === 204 ? null : JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
  const b64u = (o: unknown) => Buffer.from(JSON.stringify(o)).toString("base64url");
  const now = () => BASE + clock + ++s.tick;   // one millisecond a write keeps the order of writes made in one moment
  const stamp = () => new Date(now()).toISOString();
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
      const method = (init.method || "GET").toUpperCase();
      const h = new Headers(init.headers);
      const user = s.tokens.get((h.get("Authorization") || "").replace(/^Bearer /, "")) ?? null;
      const path = url.pathname, body = typeof init.body === "string" ? init.body : "";
      const done = async (r: Response, ids?: string[]) => { s.log.push({ path, method, user, status: r.status, ids, body, url: url.href, bytes: (await r.clone().text()).length, prefer: h.get("Prefer") ?? "", net }); return r; };
      if (path === "/auth/v1/token") {
        const b = JSON.parse(body || "{}");
        const a = url.searchParams.get("grant_type") === "refresh_token" ? accounts.find((x) => x.user === s.refresh.get(b.refresh_token))
          : accounts.find((x) => x.email === b.email && x.authPassword === b.password);
        if (!a) return done(json(400, { code: "invalid_credentials", error_code: "invalid_credentials", msg: "Invalid login credentials" }));
        return done(json(200, session(a)));
      }
      if (path.startsWith("/auth/v1/")) return done(json(204, null));
      if (path.startsWith("/functions/v1/")) return done(json(200, { ok: true }));
      if (!path.startsWith("/rest/v1/")) return done(json(404, {}));
      const table = path.slice("/rest/v1/".length);
      if (!user) return done(json(401, { code: "42501", details: null, hint: null, message: `permission denied for table ${table}` }));
      const single = (h.get("Accept") || "").includes("vnd.pgrst.object");
      const out = (rows: unknown[], ids?: string[]) => done(single ? (rows.length ? json(200, rows[0]) : json(406, { code: "PGRST116", message: "no rows" })) : json(200, rows), ids);
      const inIds = () => (url.searchParams.get("id") || "").replace(/^in\.\(|\)$/g, "").split(",").map((x) => x.replace(/^"|"$/g, "")).filter(Boolean);
      const mine = () => [...s.records.values()].filter((r) => r.author_id === user).sort((a, b) => a.updated_at.localeCompare(b.updated_at) || a.id.localeCompare(b.id));
      if (table === "rpc/vault_probe") { const l = mine(); const r = l.length ? l[l.length - 1].updated_at : null; return done(json(200, { r, rfp: `${l.length}:${l.map((x) => x.updated_at).join("").length}:${r}:${l.filter((x) => x.deleted).length}`, i: "0", k: "0" })); }
      if (table === "rpc/vault_role") return done(json(200, "owner"));
      if (table.startsWith("rpc/")) return done(json(200, null));
      if (table === "user_keys") { const k = accounts.find((a) => a.user === user)!.keys; return out(method === "GET" ? [k] : []); }
      if (table !== "records") return out([]);
      if (s.gate && (method === "POST" || method === "PATCH") && table === "records") {
        const ids = method === "POST" ? (JSON.parse(body) as { id: string }[]).map((r) => r.id) : [(url.searchParams.get("id") || "").replace(/^eq\./, "")];
        await new Promise<void>((go) => s.gate!.push({ net, ids, go }));
      }
      // PostgREST: an update with filters (the conditional replace of a copy, core/vault.ts flush): only rows that match
      // every filter change; the answer lists them (none: the copy moved on, or the rules refused it).
      if (method === "PATCH" && table === "records") {
        const id = (url.searchParams.get("id") || "").replace(/^eq\./, ""), at = url.searchParams.get("updated_at");
        const b = JSON.parse(body) as { ct: string; deleted: boolean };
        const old = s.records.get(id);
        const back: Rec[] = [];
        if (old && old.author_id === user && (at === null || old.updated_at === at.replace(/^eq\./, ""))) {
          const row: Rec = { ...old, ct: b.ct, deleted: b.deleted, updated_at: stamp() };
          s.records.set(id, row); back.push(row);
        }
        if (s.lose.has(id)) { s.lose.delete(id); throw new TypeError("Load failed"); }
        return out(back.map(({ ct: _ct, ...r }) => r), [id]);
      }
      if (method === "POST") {
        const list = JSON.parse(body) as { id: string; ct: string; deleted: boolean }[];
        const ignore = (h.get("Prefer") || "").includes("ignore-duplicates");
        for (const r of list) { const old = s.records.get(r.id); if (old && old.author_id !== user) return done(json(403, { code: "42501", details: null, hint: null, message: 'new row violates row-level security policy for table "records"' }), list.map((x) => x.id)); }
        const back: Rec[] = [];
        for (const r of list) {
          if (ignore && s.records.has(r.id)) continue;
          const row: Rec = { id: r.id, workspace_id: null, author_id: user, ct: r.ct, deleted: r.deleted, updated_at: stamp() };
          s.records.set(r.id, row); back.push(row);
        }
        if (list.some((r) => s.lose.has(r.id))) { for (const r of list) s.lose.delete(r.id); throw new TypeError("Load failed"); }
        return out(back.map(({ ct: _ct, ...r }) => r), list.map((x) => x.id));
      }
      if (url.searchParams.get("id")) { const want = inIds(); return out(mine().filter((r) => want.includes(r.id))); }
      const gt = (url.searchParams.get("updated_at") || "").replace(/^gt\./, "");
      const offset = Number(url.searchParams.get("offset") || 0), limit = Number(url.searchParams.get("limit") || 1000);
      return out(mine().filter((r) => !gt || r.updated_at > gt).slice(offset, offset + limit).map(({ id, updated_at, deleted }) => ({ id, updated_at, deleted })));
    };
  }
  /** Realtime, protocol 2.0.0: text frames are [join_ref, ref, topic, event, payload]; a client's broadcast is a binary
   *  frame (kind 3: lengths, then join ref, ref, topic, event, metadata, then the JSON payload). */
  function socketFor(net: { onLine: boolean }) {
    return class FakeSocket {
      static CONNECTING = 0; static OPEN = 1; static CLOSING = 2; static CLOSED = 3;
      readyState = 0; binaryType = "arraybuffer"; url: string;
      onopen: ((e: unknown) => void) | null = null; onclose: ((e: unknown) => void) | null = null; onerror: ((e: unknown) => void) | null = null; onmessage: ((e: { data: string }) => void) | null = null;
      me: Sock = { deliver: (frame) => { if (this.readyState === 1) this.onmessage?.({ data: frame }); }, topics: new Map(), open: false };
      constructor(url: string) {
        this.url = String(url);
        setTimeout(() => {
          if (this.readyState !== 0) return;
          if (!net.onLine) { this.readyState = 3; this.onerror?.({}); this.onclose?.({ code: 1006, reason: "offline", wasClean: false }); return; }
          this.readyState = 1; this.me.open = true; s.socks.add(this.me); this.onopen?.({});
        }, 0).unref();
      }
      send(data: string | ArrayBuffer) {
        if (this.readyState !== 1 || !net.onLine) return;
        if (typeof data === "string") {
          const [join_ref, ref, topic, event, payload] = JSON.parse(data) as [string | null, string | null, string, string, { config?: { broadcast?: { self?: boolean } } }];
          const reply = (response: unknown) => setTimeout(() => this.me.deliver(JSON.stringify([join_ref, ref, topic, "phx_reply", { status: "ok", response }])), 0).unref();
          if (event === "phx_join") { this.me.topics.set(topic, { self: payload?.config?.broadcast?.self === true }); reply({ postgres_changes: [] }); }
          else if (event === "phx_leave") { this.me.topics.delete(topic); reply({}); }
          else if (event === "heartbeat") reply({});
          return;
        }
        const v = new DataView(data), dec = new TextDecoder();
        if (v.getUint8(0) !== 3) return;
        const lens = [1, 2, 3, 4, 5].map((i) => v.getUint8(i));
        let o = 7;
        const part = (n: number) => { const t = dec.decode(data.slice(o, o + n)); o += n; return t; };
        const [, , topic, event] = [part(lens[0]), part(lens[1]), part(lens[2]), part(lens[3]), part(lens[4])];
        const payload = v.getUint8(6) === 1 ? JSON.parse(dec.decode(data.slice(o)) || "{}") : {};
        s.relayed.push({ topic, event });
        for (const other of s.socks) {
          const joined = other.topics.get(topic);
          if (!joined || !other.open || (other === this.me && !joined.self)) continue;
          setTimeout(() => other.deliver(JSON.stringify([null, null, topic, "broadcast", { type: "broadcast", event, payload }])), 0).unref();
        }
      }
      close() { if (this.readyState === 3) return; this.readyState = 3; this.me.open = false; s.socks.delete(this.me); this.onclose?.({ code: 1000, reason: "", wasClean: true }); }
      addEventListener() {} removeEventListener() {}
    };
  }
  return { s, fetchFor, socketFor };
}
/** What the server holds for a record, opened with the account's own key (the test's way to look inside). */
async function stored(p: ReturnType<typeof project>, a: Account, id: string): Promise<{ row: Rec; kind: string; data: any; at?: number; d?: string; sys?: boolean }> {
  const row = p.s.records.get(id)!;
  return { row, ...(await C.decryptJson<{ kind: string; data: any }>(a.vk, row.ct, C.aad.record(id, null))) };
}

type Device = Awaited<ReturnType<typeof device>>;
/** One device. idb: its disk, kept across a restart; tree: the build it runs; skew: how far its clock is off (ms). */
async function device(name: string, mode: "ps" | "gos", p: ReturnType<typeof project>, o: { idb?: ReturnType<typeof database>; tree?: string; skew?: number } = {}) {
  const idb = o.idb ?? database(), tree = o.tree ?? here;
  const net = { onLine: true, userAgent: mode === "gos" ? "Android" : "Macintosh", language: "en-GB" };
  const dev = { skew: o.skew ?? 0, holdNext: null as null | Promise<void> };
  // The device's WebCrypto; `holdNext` keeps the next encryption waiting until it settles (a save still encrypting).
  const subtle = new Proxy(crypto.subtle, { get(t, k) {
    const v = Reflect.get(t, k);
    if (k === "encrypt") return async (...a: Parameters<SubtleCrypto["encrypt"]>) => { const h = dev.holdNext; dev.holdNext = null; if (h) await h; return t.encrypt(...a); };
    return typeof v === "function" ? v.bind(t) : v;
  } });
  const devCrypto = { getRandomValues: crypto.getRandomValues.bind(crypto), randomUUID: crypto.randomUUID.bind(crypto), subtle };
  class DeviceDate extends Date {
    constructor(...a: unknown[]) { if (a.length === 0) super(BASE + clock + dev.skew); else super(...(a as [string])); }
    static now() { return BASE + clock + dev.skew; }
  }
  const values = new Map<string, string>();
  const storage = { getItem: (k: string) => values.get(k) ?? null, setItem: (k: string, v: string) => values.set(k, v), removeItem: (k: string) => values.delete(k), key: () => null, length: 0, clear: () => values.clear() };
  const ev = new EventTarget();
  const el = () => ({ style: {}, classList: { add() {}, remove() {}, contains: () => false, toggle() {} }, dataset: {}, setAttribute() {}, appendChild() {}, remove() {}, addEventListener() {} });
  const doc = Object.assign(new EventTarget(), { visibilityState: "visible", hidden: false, querySelector: () => null, querySelectorAll: () => [], createElement: el, head: el(), body: el(), documentElement: el() });
  const module = { exports: {} as Record<string, any> };
  const timers = new Set<ReturnType<typeof setTimeout>>();
  let alive = true;
  const warns: string[] = [];
  const quiet = { ...console, log() {}, info() {}, warn: (...a: unknown[]) => { warns.push(a.map(String).join(" ")); }, error() {} };
  const serverFetch = p.fetchFor(net);
  const context = vm.createContext({ module, exports: module.exports, require: createRequire(import.meta.url), console: quiet,
    URL, URLSearchParams, TextEncoder, TextDecoder, ArrayBuffer, Uint8Array, DataView, Event, EventTarget, structuredClone, crypto: devCrypto, atob, btoa, performance, Date: DeviceDate,
    Headers, Request, Response, AbortController, AbortSignal, Blob, FormData, ReadableStream, WebSocket: p.socketFor(net), queueMicrotask,
    navigator: net, indexedDB: idb, localStorage: storage, sessionStorage: storage, location: new URL("ps://app/client/"), document: doc,
    webkit: { messageHandlers: {} },
    setTimeout: (f: () => void, ms: number) => { const t = setTimeout(() => { timers.delete(t); if (alive) f(); }, ms); timers.add(t); return t.unref(); }, clearTimeout,
    setInterval: () => 0, clearInterval: () => {}, requestAnimationFrame: () => 0, cancelAnimationFrame: () => {},
    addEventListener: ev.addEventListener.bind(ev), removeEventListener: ev.removeEventListener.bind(ev), dispatchEvent: ev.dispatchEvent.bind(ev),
    matchMedia: () => ({ matches: false, addEventListener() {}, removeEventListener() {} }),
    fetch: (i: string | URL, init?: RequestInit) => alive ? serverFetch(i, init) : new Promise<Response>(() => {}),
  });
  context.window = context; context.globalThis = context; context.self = context;
  (await code(tree, mode)).runInContext(context);
  const page = module.exports, v = page.vault;
  const docs = (kind: string) => [...v.vaultStore.get().docs.values()].filter((d: any) => d.kind === kind);
  return { name, page, v, net, idb, warns, dev,
    todo: (id: string) => v.vaultStore.get().docs.get(id)?.data as any,
    has: (id: string) => v.vaultStore.get().docs.has(id),
    /** Every task as this device shows it: the whole record, so "the same list" means the same in every field. */
    list: () => JSON.stringify(docs("todo").map((d: any) => [d.id, sorted(d.data)]).sort()),
    pending: () => v.vaultStore.get().pendingCount as number,
    id: () => (idb.map("cincee-vault").get("fieldtimes") as { dev?: string } | undefined)?.dev ?? "",
    open: (a: Account) => v.unlockRemembered(a.user, a.authPassword, a.raw),
    offline() { net.onLine = false; ev.dispatchEvent(new Event("offline")); },
    async online() { net.onLine = true; ev.dispatchEvent(new Event("online")); await settle(this); },
    kill() { alive = false; timers.forEach(clearTimeout); timers.clear(); } };
}
const sorted = (v: any): any => (Array.isArray(v) ? v.map(sorted) : v && typeof v === "object" ? Object.fromEntries(Object.keys(v).sort().map((k) => [k, sorted(v[k])])) : v);
/** Until this device's sync, send queue and downloads are quiet (the fictional endpoints answer at once). */
async function settle(d: Device, rounds = 2) {
  for (let r = 0; r < rounds; r++) {
    for (let i = 0; i < 200 && d.v.vaultStore.get().syncing; i++) await wait(5);
    await wait(200);   // sync sends what is waiting itself; the 400 ms send debounce fires later and finds nothing
    await d.v.sync();
  }
  await wait(40);
}
/** Every device has sent what it had and taken what the others sent. */
async function all(...ds: Device[]) { for (let r = 0; r < 2; r++) for (const d of ds) await settle(d, 1); for (const d of ds) await settle(d, 1); }
const same = (...ds: Device[]) => { for (const d of ds.slice(1)) assert.equal(d.list(), ds[0].list(), `${ds[0].name} and ${d.name} show the same list`); for (const d of ds) assert.equal(d.pending(), 0, `${d.name} has nothing left to send`); };

let passed = 0, failed = 0, skipped = 0;
const only = (process.env.SYNCMERGE_ONLY ?? "").toLowerCase();
const check = async (name: string, f: () => Promise<void>) => {
  if (only && !name.toLowerCase().includes(only)) return;
  clock = 0;
  try { await f(); passed++; console.log(`ok - ${name}`); }
  catch (e) { failed++; console.log(`not ok - ${name}\n    ${String((e as Error).stack || e).split("\n").slice(0, 12).join("\n    ")}`); }
};
const note = (text: string) => console.log(`    (${text})`);

const A = await account("11111111-2222-4333-8444-555555555555");

/** A Mac and a phone on one account, both synced, with two shared tasks; each has uploaded once (as a real device does
 *  when it opens: its own device record), so each knows the server's time. */
async function pair(o: { macSkew?: number; phoneSkew?: number; phoneTree?: string; phoneUploads?: boolean } = {}) {
  const p = project([A]);
  const mac = await device("Mac", "ps", p, { skew: o.macSkew }), phone = await device("phone", "gos", p, { skew: o.phoneSkew, tree: o.phoneTree });
  await mac.open(A); await settle(mac);
  const s1 = await mac.page.addTodo({ title: "Fictional shared one", type: "once", due: null }); step();
  const s2 = await mac.page.addTodo({ title: "Fictional shared two", type: "once", due: null }); step();
  await settle(mac);
  await phone.open(A); await settle(phone);
  if (o.phoneUploads !== false) { await phone.page.addTodo({ title: "Fictional made on the phone", type: "once", due: null }); step(); }
  await all(mac, phone);
  assert.ok(phone.has(s1) && phone.has(s2), "the phone has the shared tasks");
  return { p, mac, phone, s1, s2, stop: () => { mac.kill(); phone.kill(); } };
}
type Order = "mac first" | "phone first";
/** Both come back online, in the given upload order, and settle. */
async function back(mac: Device, phone: Device, order: Order) {
  if (order === "mac first") { await mac.online(); await phone.online(); } else { await phone.online(); await mac.online(); }
  await all(mac, phone);
}
const ORDERS: Order[] = ["mac first", "phone first"];

// ---------- the same field, different fields ----------
await check("the same field changed on both devices: the newer change wins whichever uploads first, and both show the same", async () => {
  for (const order of ORDERS) {
    const { p, mac, phone, s1, stop } = await pair();
    mac.offline(); phone.offline();
    await phone.page.updateTodo(s1, { title: "Fictional, the phone's older title", notes: "Fictional note, older" }); step(30 * MIN);
    await mac.page.updateTodo(s1, { title: "Fictional, the Mac's newer title" }); step();
    await back(mac, phone, order);
    for (const d of [mac, phone]) assert.equal(d.todo(s1).title, "Fictional, the Mac's newer title", `${d.name} (${order})`);
    for (const d of [mac, phone]) assert.equal(d.todo(s1).notes, "Fictional note, older", `${d.name}: what only the phone changed is kept (${order})`);
    same(mac, phone);
    assert.equal((await stored(p, A, s1)).data.title, "Fictional, the Mac's newer title");
    stop();
  }
});

await check("the older offline edit uploaded last loses (1.88 kept whichever uploaded last)", async () => {
  const { mac, phone, s1, stop } = await pair();
  phone.offline();
  await phone.page.updateTodo(s1, { title: "Fictional, typed offline on the phone at 10:00" }); step(30 * MIN);
  await mac.page.updateTodo(s1, { title: "Fictional, typed online on the Mac at 10:30" }); step(30 * MIN);
  await settle(mac);
  await phone.online(); await all(mac, phone);   // the phone uploads at 11:00
  for (const d of [mac, phone]) assert.equal(d.todo(s1).title, "Fictional, typed online on the Mac at 10:30", d.name);
  same(mac, phone);
  stop();
});

await check("the same moment on both devices: both work out the same winner, whichever uploads first", async () => {
  const winners: string[] = [];
  for (const order of ORDERS) {
    const { mac, phone, s1, stop } = await pair();
    mac.offline(); phone.offline();
    await mac.page.updateTodo(s1, { title: "Fictional, from the Mac" });
    await phone.page.updateTodo(s1, { title: "Fictional, from the phone" });   // no step: the very same time
    step();
    const expected = mac.id() > phone.id() ? "Fictional, from the Mac" : "Fictional, from the phone";
    assert.ok(mac.id() && phone.id() && mac.id() !== phone.id(), "each device has its own id, kept on its disk");
    await back(mac, phone, order);
    for (const d of [mac, phone]) assert.equal(d.todo(s1).title, expected, `${d.name}: the higher device id (${order})`);
    same(mac, phone);
    winners.push(mac.todo(s1).title);
    stop();
  }
  assert.equal(winners.length, 2);
});

await check("different fields changed on both devices: both are kept", async () => {
  for (const order of ORDERS) {
    const { mac, phone, s1, s2, stop } = await pair();
    mac.offline(); phone.offline();
    await mac.page.updateTodo(s1, { title: "Fictional, renamed on the Mac" }); step();
    await phone.page.updateTodo(s1, { due: "2026-03-09", est: 25 }); step();
    await phone.page.setTodoDone(s2, true); step();
    await mac.page.updateTodo(s2, { notes: "Fictional note from the Mac" }); step();
    await back(mac, phone, order);
    for (const d of [mac, phone]) {
      assert.deepEqual([d.todo(s1).title, d.todo(s1).due, d.todo(s1).est], ["Fictional, renamed on the Mac", "2026-03-09", 25], `${d.name} (${order})`);
      assert.deepEqual([d.todo(s2).done, d.todo(s2).notes], [true, "Fictional note from the Mac"], `${d.name}: a tick and an edit (${order})`);
    }
    same(mac, phone);
    stop();
  }
});

await check("mini tasks: the same step renamed on both goes to the newer one, steps added on both stay, a tick stays", async () => {
  for (const order of ORDERS) {
    const { mac, phone, s1, stop } = await pair();
    await mac.page.subtaskOp(s1, { op: "add", id: "sa1", title: "Fictional step one" }); step();
    await mac.page.subtaskOp(s1, { op: "add", id: "sa2", title: "Fictional step two" }); step();
    await all(mac, phone);
    mac.offline(); phone.offline();
    await mac.page.subtaskOp(s1, { op: "rename", id: "sa1", title: "Fictional step one, the Mac's older name" }); step(10 * MIN);
    await phone.page.subtaskOp(s1, { op: "rename", id: "sa1", title: "Fictional step one, the phone's newer name" }); step();
    await phone.page.subtaskOp(s1, { op: "tick", id: "sa2" }); step();
    await phone.page.subtaskOp(s1, { op: "add", id: "sp3", title: "Fictional step from the phone" }); step();
    await mac.page.subtaskOp(s1, { op: "add", id: "sm4", title: "Fictional step from the Mac" }); step();
    await back(mac, phone, order);
    for (const d of [mac, phone]) {
      const subs = d.todo(s1).subtasks as { id: string; title: string; done: boolean }[];
      assert.equal(subs.find((x) => x.id === "sa1")!.title, "Fictional step one, the phone's newer name", `${d.name} (${order})`);
      assert.equal(subs.find((x) => x.id === "sa2")!.done, true, `${d.name}: the tick (${order})`);
      assert.deepEqual(Array.from(subs, (x) => x.id).sort(), ["sa1", "sa2", "sm4", "sp3"], `${d.name}: both new steps (${order})`);   // Array.from: the list lives in the device's own realm
      assert.ok(subs.every((x) => !("_t" in x)), "the app never sees a time inside a step");
    }
    same(mac, phone);
    stop();
  }
});

// ---------- review M1 (the early review of 11 Dec 2026): a value set back with no Reset is no change ----------
type Way = "mac online" | Order;
const WAYS: Way[] = ["mac online", ...ORDERS];
/** The phone is offline; the Mac is online and sends as it goes ("mac online"), or offline too and both come back in that order. */
async function apart(mac: Device, phone: Device, way: Way) { phone.offline(); if (way !== "mac online") mac.offline(); }
async function together(mac: Device, phone: Device, way: Way) {
  if (way === "mac online") { await settle(mac); await phone.online(); await all(mac, phone); } else await back(mac, phone, way);
}

await check("review M1: a letter typed and taken back on the Mac never beats the phone's earlier rename (as in 1.88)", async () => {
  for (const way of WAYS) {
    const { mac, phone, s1, stop } = await pair();
    const was = mac.todo(s1).title;
    await apart(mac, phone, way);
    await phone.page.updateTodo(s1, { title: "Fictional, renamed on the phone at 10:00" }); step(5 * MIN);
    await mac.page.updateTodo(s1, { title: was + "x" }); step(MIN);
    if (way === "mac online") await settle(mac);
    await mac.page.updateTodo(s1, { title: was }); step();
    await together(mac, phone, way);
    for (const d of [mac, phone]) assert.equal(d.todo(s1).title, "Fictional, renamed on the phone at 10:00", `${d.name} (${way})`);
    same(mac, phone);
    stop();
  }
});

await check("review M1: a tick and an untick (a slip) on the Mac never take back the phone's earlier tick (as in 1.88)", async () => {
  for (const way of WAYS) {
    const { mac, phone, s1, stop } = await pair();
    await apart(mac, phone, way);
    await phone.page.setTodoDone(s1, true); step(5 * MIN);
    const tickedAt = phone.todo(s1).doneAt;
    await mac.page.setTodoDone(s1, true); step(MIN);
    if (way === "mac online") await settle(mac);
    await mac.page.setTodoDone(s1, false); step();
    await together(mac, phone, way);
    for (const d of [mac, phone]) assert.deepEqual([d.todo(s1).done, d.todo(s1).doneAt], [true, tickedAt], `${d.name}: a tick done on any device is kept (${way})`);
    same(mac, phone);
    stop();
  }
});

// ---------- delete against edit ----------
await check("a delete against an older edit: the delete stands, in both upload orders", async () => {
  for (const order of ORDERS) {
    const { p, mac, phone, s1, s2, stop } = await pair();
    mac.offline(); phone.offline();
    await phone.page.updateTodo(s1, { title: "Fictional edit made before the delete" }); step(10 * MIN);
    await mac.page.deleteTodo(s1); step();
    await back(mac, phone, order);
    for (const d of [mac, phone]) { assert.equal(d.has(s1), false, `${d.name}: gone (${order})`); assert.ok(d.has(s2), `${d.name}: the rest stays`); }
    same(mac, phone);
    assert.equal(p.s.records.get(s1)!.deleted, true, "deleted on the server");
    stop();
  }
});

await check("a delete against a newer edit: the task comes back everywhere with that edit, in both upload orders", async () => {
  for (const order of ORDERS) {
    const { p, mac, phone, s1, stop } = await pair();
    mac.offline(); phone.offline();
    await mac.page.deleteTodo(s1); step(10 * MIN);
    await phone.page.updateTodo(s1, { title: "Fictional edit made after the delete" }); step();
    await back(mac, phone, order);
    for (const d of [mac, phone]) assert.equal(d.todo(s1)?.title, "Fictional edit made after the delete", `${d.name}: back with the edit (${order})`);
    same(mac, phone);
    assert.equal(p.s.records.get(s1)!.deleted, false, "live on the server");
    stop();
  }
});

await check("a tick made after a delete brings the task back ticked; one made before it does not", async () => {
  const { mac, phone, s1, s2, stop } = await pair();
  mac.offline(); phone.offline();
  await mac.page.deleteTodo(s1); step(5 * MIN);
  await phone.page.setTodoDone(s1, true); step();
  await phone.page.setTodoDone(s2, true); step(5 * MIN);
  await mac.page.deleteTodo(s2); step();
  await back(mac, phone, "mac first");
  for (const d of [mac, phone]) { assert.equal(d.todo(s1)?.done, true, `${d.name}: ticked after the delete, so back and ticked`); assert.equal(d.has(s2), false, `${d.name}: ticked before the delete, so gone`); }
  same(mac, phone);
  stop();
});

await check("a delete Master makes by itself always wins, even over a newer edit (as every delete did in 1.88)", async () => {
  for (const order of ORDERS) {
    const { p, mac, phone, s1, stop } = await pair();
    mac.offline(); phone.offline();
    await mac.page.deleteTodo(s1, { moved: true }); step(10 * MIN);   // a move to Dimension X: Master's own delete
    await phone.page.updateTodo(s1, { title: "Fictional edit made after Master's own delete" }); step();
    await back(mac, phone, order);
    for (const d of [mac, phone]) assert.equal(d.has(s1), false, `${d.name}: gone (${order})`);
    same(mac, phone);
    const t = await stored(p, A, s1);
    assert.deepEqual([t.kind, t.sys, t.at], ["_deleted", true, undefined], "marked as Master's own, with no time");
    stop();
  }
});

await check("a task deleted on one device and put back (Undo) is not deleted again by the other device's older delete", async () => {
  const { mac, phone, s1, stop } = await pair();
  phone.offline();
  await phone.page.deleteTodo(s1); step(5 * MIN);              // the phone deletes it offline at 10:00
  const kept = structuredClone(mac.todo(s1));
  await mac.page.deleteTodo(s1); step(); await settle(mac);     // the Mac deletes it at 10:05 ...
  await mac.page.restoreTodo(s1, kept); step(); await settle(mac);   // ... and puts it back at 10:06 (Undo)
  await phone.online(); await all(mac, phone);
  for (const d of [mac, phone]) assert.equal(d.todo(s1)?.title, "Fictional shared one", `${d.name}: the Undo is the newer word`);
  same(mac, phone);
  stop();
});

await check("review M2: renamed, deleted and put back (Undo) on the Mac after the phone's delete: the task stays, renamed", async () => {
  for (const way of WAYS) {
    const { mac, phone, s1, stop } = await pair();
    await apart(mac, phone, way);
    await phone.page.deleteTodo(s1); step(5 * MIN);   // 10:00, the phone offline
    await mac.page.updateTodo(s1, { title: "Fictional, renamed on the Mac at 10:05" }); step(MIN);
    if (way === "mac online") await settle(mac);
    const kept = structuredClone(mac.todo(s1));
    await mac.page.deleteTodo(s1); step(MIN);   // 10:06
    if (way === "mac online") await settle(mac);
    await mac.page.restoreTodo(s1, kept); step();   // 10:07, Undo
    await together(mac, phone, way);
    for (const d of [mac, phone]) assert.equal(d.todo(s1)?.title, "Fictional, renamed on the Mac at 10:05", `${d.name}: put back after the phone's delete (${way})`);
    same(mac, phone);
    stop();
  }
});

// ---------- the durable outbox ----------
await check("offline edits replayed from the outbox after a restart merge by the time they were made, not the time they went up", async () => {
  const { p, mac, phone, s1, s2, stop } = await pair();
  phone.offline();
  await phone.page.updateTodo(s1, { title: "Fictional, typed on the phone before it died" }); step(5 * MIN);
  await phone.page.updateTodo(s2, { title: "Fictional, the phone's edit that is still the newest" }); step();
  await wait(500);
  assert.ok(phone.pending() >= 2, "the phone's queue holds its changes");
  phone.kill();   // battery dead, with the queue on its disk
  step(HOUR);
  await mac.page.addTodo({ title: "Fictional made on the Mac meanwhile", type: "once", due: null }); step();
  await settle(mac);
  step(3 * HOUR);
  const again = await device("phone after restart", "gos", p, { idb: phone.idb });
  await again.open(A); await all(mac, again);
  assert.equal(again.pending(), 0, "the whole queue went up");
  for (const d of [mac, again]) assert.deepEqual([d.todo(s1).title, d.todo(s2).title], ["Fictional, typed on the phone before it died", "Fictional, the phone's edit that is still the newest"], `${d.name}: offline edits nobody else touched are kept`);
  same(mac, again);
  again.kill(); stop();
});

await check("an edit queued before a restart loses to a newer edit made while the device was off, even though it uploads last", async () => {
  const { p, mac, phone, s1, stop } = await pair();
  phone.offline();
  await phone.page.updateTodo(s1, { title: "Fictional, queued on the phone at 10:00", notes: "Fictional note queued on the phone" }); step();
  await wait(500);
  phone.kill();
  step(HOUR);
  await mac.page.updateTodo(s1, { title: "Fictional, typed on the Mac at 11:00" }); step();
  await settle(mac);
  step(5 * HOUR);
  const again = await device("phone after restart", "gos", p, { idb: phone.idb });
  assert.equal(again.id(), phone.id(), "the same device id after the restart");
  await again.open(A); await all(mac, again);
  for (const d of [mac, again]) assert.deepEqual([d.todo(s1).title, d.todo(s1).notes], ["Fictional, typed on the Mac at 11:00", "Fictional note queued on the phone"], d.name);
  same(mac, again);
  again.kill(); stop();
});

await check("an upload whose answer was lost: what the device changed after it is kept, even if its clock was set back meanwhile", async () => {
  const { p, mac, phone, s1, stop } = await pair();
  p.s.lose.add(s1);
  // 1.89 merge (with link): a device that is still online sends a lost upload again at once (core/linkwatch.ts mends a
  // failed sync by itself; the next check). A send stays in doubt only when the network went with its answer, so that
  // is the case here: the phone is offline from the moment its answer is lost, and back after its next edit.
  const taken = p.s.lose.delete.bind(p.s.lose);
  p.s.lose.delete = (id: string) => { phone.offline(); return taken(id); };
  await phone.page.updateTodo(s1, { title: "Fictional B, sent but its answer was lost" }); step();
  await wait(700);   // the send goes out, lands on the server, and its answer never arrives
  assert.equal((await stored(p, A, s1)).data.title, "Fictional B, sent but its answer was lost", "it landed");
  assert.ok(phone.pending() >= 1, "the phone still holds it as unsent");
  await settle(mac);
  await mac.page.updateTodo(s1, { notes: "Fictional note from the Mac" }); step(); await settle(mac);
  phone.dev.skew = -10 * MIN;   // the phone's clock is set back ten minutes
  await phone.page.updateTodo(s1, { title: "Fictional C, typed after it" }); step();
  await phone.online();
  await all(phone, mac);
  for (const d of [mac, phone]) assert.deepEqual([d.todo(s1).title, d.todo(s1).notes], ["Fictional C, typed after it", "Fictional note from the Mac"], d.name);
  same(mac, phone);
  stop();
});

await check("an upload whose answer was lost while the network stays up: sent again or still waiting, what the device changed after it is kept", async () => {
  // The same story with the phone online throughout. With link in the build the lost upload is sent again within the
  // 700 ms; without it the phone holds it until its next sync. Either way nothing is lost and the newest edit wins.
  const { p, mac, phone, s1, stop } = await pair();
  p.s.lose.add(s1);
  await phone.page.updateTodo(s1, { title: "Fictional B, sent but its answer was lost" }); step();
  await wait(700);
  assert.equal((await stored(p, A, s1)).data.title, "Fictional B, sent but its answer was lost", "it landed");
  assert.equal(p.s.lose.has(s1), false, "its answer was lost once");
  await settle(mac);
  await mac.page.updateTodo(s1, { notes: "Fictional note from the Mac" }); step(); await settle(mac);
  phone.dev.skew = -10 * MIN;
  await phone.page.updateTodo(s1, { title: "Fictional C, typed after it" }); step();
  await all(phone, mac);
  for (const d of [mac, phone]) assert.deepEqual([d.todo(s1).title, d.todo(s1).notes], ["Fictional C, typed after it", "Fictional note from the Mac"], d.name);
  same(mac, phone);
  stop();
});

// ---------- wrong clocks ----------
for (const [label, skew] of [["an hour ahead", HOUR], ["five hours ahead", 5 * HOUR], ["a year ahead", 365 * DAY], ["a day behind", -DAY], ["three hours behind", -3 * HOUR]] as const) {
  await check(`a phone whose clock is ${label}: the edit made later in real time still wins, in both upload orders`, async () => {
    for (const order of ORDERS) {
      const { mac, phone, s1, s2, stop } = await pair({ phoneSkew: skew });
      mac.offline(); phone.offline();
      // s1: the phone first, then the Mac ten minutes later. s2: the Mac first, then the phone ten minutes later.
      await phone.page.updateTodo(s1, { title: "Fictional, the phone's older title" }); step(10 * MIN);
      await mac.page.updateTodo(s1, { title: "Fictional, the Mac's newer title" }); step();
      await mac.page.updateTodo(s2, { title: "Fictional, the Mac's older title" }); step(10 * MIN);
      await phone.page.updateTodo(s2, { title: "Fictional, the phone's newer title" }); step();
      await back(mac, phone, order);
      for (const d of [mac, phone]) {
        assert.equal(d.todo(s1).title, "Fictional, the Mac's newer title", `${d.name}: s1 (${order})`);
        assert.equal(d.todo(s2).title, "Fictional, the phone's newer title", `${d.name}: s2 (${order})`);
      }
      same(mac, phone);
      stop();
    }
  });
}

await check("a delete against an edit with a clock five hours ahead or a day behind: still by real time", async () => {
  for (const skew of [5 * HOUR, -DAY]) {
    const { mac, phone, s1, s2, stop } = await pair({ phoneSkew: skew });
    mac.offline(); phone.offline();
    await phone.page.updateTodo(s1, { title: "Fictional edit before the delete" }); step(10 * MIN);
    await mac.page.deleteTodo(s1); step();
    await mac.page.deleteTodo(s2); step(10 * MIN);
    await phone.page.updateTodo(s2, { title: "Fictional edit after the delete" }); step();
    await back(mac, phone, "phone first");
    for (const d of [mac, phone]) { assert.equal(d.has(s1), false, `${d.name}: edited before the delete (clock off by ${skew / HOUR} h)`); assert.equal(d.todo(s2)?.title, "Fictional edit after the delete", `${d.name}: edited after it`); }
    same(mac, phone);
    stop();
  }
});

await check("a phone a year ahead that never uploaded before: its time counts as its upload, so a later edit on the Mac wins", async () => {
  const { p, mac, phone, s1, s2, stop } = await pair({ phoneSkew: 365 * DAY, phoneUploads: false });
  mac.offline();
  await phone.page.updateTodo(s1, { title: "Fictional, from the phone a year ahead" }); step();
  await phone.page.updateTodo(s2, { title: "Fictional, from the phone a year ahead, second" }); step();
  await settle(phone);
  const up = (await stored(p, A, s1));
  assert.ok(up.data._t.title > BASE + 300 * DAY, "the phone wrote a time a year ahead (it had nothing to hold its clock to yet)");
  step(10 * MIN);
  await mac.page.updateTodo(s1, { title: "Fictional, typed on the Mac ten minutes after that upload" }); step();
  await mac.online(); await all(mac, phone);
  for (const d of [mac, phone]) assert.equal(d.todo(s1).title, "Fictional, typed on the Mac ten minutes after that upload", `${d.name}: the year ahead does not win forever`);
  // Now the phone has uploaded: the server's answer holds its clock, and what it writes next is timed right.
  mac.offline(); phone.offline();
  await phone.page.updateTodo(s2, { title: "Fictional, the phone's older edit, timed right now" }); step(10 * MIN);
  await mac.page.updateTodo(s2, { title: "Fictional, the Mac's newer edit" }); step();
  await back(mac, phone, "mac first");
  for (const d of [mac, phone]) assert.equal(d.todo(s2).title, "Fictional, the Mac's newer edit", d.name);
  same(mac, phone);
  stop();
});

// ---------- End day ----------
await check("End day against a tick: a tick made after the reset stays whole, one made before it goes", async () => {
  for (const when of ["after", "before"] as const) {
    const { mac, phone, stop } = await pair();
    const d1 = await mac.page.addTodo({ title: "Fictional every day task", type: "daily", due: null }); step();
    await mac.page.setTodoDone(d1, true); step();
    await all(mac, phone);
    assert.equal(phone.todo(d1).done, true, "done on both before the day ends");
    mac.offline(); phone.offline();
    if (when === "before") { await phone.page.setTodoDone(d1, false); step(); await phone.page.setTodoDone(d1, true); step(30 * MIN); }
    assert.ok(await mac.page.resetTodos({}), "the Mac ends the day"); step(HOUR);
    assert.equal(mac.todo(d1).done, false, "unticked for the new day on the Mac");
    if (when === "after") { assert.ok(await phone.page.resetTodos({}), "the phone, offline, ends its own day"); step(HOUR); await phone.page.setTodoDone(d1, true); step(); }
    const tickedAt = phone.todo(d1).doneAt;
    await back(mac, phone, "mac first");
    for (const d of [mac, phone]) {
      const t = d.todo(d1);
      if (when === "after") assert.deepEqual([t.done, t.doneAt, !!t.streakTicked], [true, tickedAt, true], `${d.name}: the morning tick is kept, with its time and its streak mark`);
      else assert.deepEqual([t.done, t.doneAt ?? null, !!t.streakTicked], [false, null, false], `${d.name}: the reset is the newer word`);
    }
    same(mac, phone);
    stop();
  }
});

await check("review L4: a late automatic Reset on the offline phone never unticks a tick made on the Mac after the day began", async () => {
  const at = (iso: string) => { clock = Date.parse(iso) - BASE; };
  const { mac, phone, stop } = await pair();
  await mac.page.saveSettings({ autoReset: "midnight", autoResetAt: "04:00", tmHomeTz: "UTC", lastResetDay: "2026-03-02" }); step();
  const d1 = await mac.page.addTodo({ title: "Fictional every day task", type: "daily", due: null }); step();
  await mac.page.setTodoDone(d1, true); step();
  await all(mac, phone);
  assert.equal(phone.todo(d1).done, true, "ticked on both yesterday");
  phone.offline();
  at("2026-03-03T04:00:30.000Z");
  assert.ok(await mac.page.resetTodos({ auto: true }), "the Mac's automatic Reset at 04:00"); step();
  await settle(mac);
  assert.equal(mac.todo(d1).done, false);
  at("2026-03-03T07:00:00.000Z");
  await mac.page.setTodoDone(d1, true); step();
  await settle(mac);
  const tickedAt = mac.todo(d1).doneAt;
  at("2026-03-03T08:00:00.000Z");
  assert.ok(await phone.page.resetTodos({ auto: true }), "the phone, offline since yesterday, runs the same Reset at 08:00"); step();
  assert.equal(phone.todo(d1).done, false, "unticked on the phone's copy from yesterday");
  await phone.online(); await all(mac, phone);
  for (const d of [mac, phone]) {
    const t = d.todo(d1);
    assert.deepEqual([t.done, t.doneAt, !!t.streakTicked], [true, tickedAt, true], `${d.name}: the 07:00 tick is kept, the Reset belongs to 04:00`);
  }
  same(mac, phone);
  stop();
});

await check("review L3: a slow first read of the device's own store never replaces its id or its clock", async () => {
  const p = project([A]);
  const idb = database();
  const first = await device("phone", "gos", p, { idb });
  await first.open(A); await settle(first);
  await first.page.addTodo({ title: "Fictional, the phone's first upload", type: "once", due: null }); step(2 * MIN);
  await settle(first);
  await first.page.addTodo({ title: "Fictional, a minute later (the clock is saved)", type: "once", due: null }); step();
  await settle(first);
  const saved = structuredClone(idb.map("cincee-vault").get("fieldtimes")) as { dev: string; clock: unknown };
  assert.ok(saved?.dev && saved.clock, "the phone's id and clock are on its disk");
  first.kill();
  idb.slow.set("fieldtimes", 2500);   // a cold start: the store answers after 2.5 s, past the 1.5 s wait
  const again = await device("phone after a restart", "gos", p, { idb });
  await again.open(A); await settle(again);
  await again.page.addTodo({ title: "Fictional, made while the store was slow", type: "once", due: null }); step();
  await settle(again);
  assert.deepEqual(idb.map("cincee-vault").get("fieldtimes"), saved, "nothing was written over them while the store was slow");
  await wait(2600);
  idb.slow.delete("fieldtimes");
  const s3 = await again.page.addTodo({ title: "Fictional, made after the store answered", type: "once", due: null }); step();
  await again.page.updateTodo(s3, { notes: "Fictional note" }); step();
  await settle(again);
  assert.equal((await stored(p, A, s3)).data._d, saved.dev, "the stored id is the one in use once the store answered");
  assert.equal((idb.map("cincee-vault").get("fieldtimes") as { dev: string }).dev, saved.dev);
  again.kill();
});

// ---------- the second review (12 Dec 2026): sends at the same moment, a deletion during a save ----------
/** Until `n` writes wait at the server's gate (each device has read the server's copy and sent its change). */
async function held(p: ReturnType<typeof project>, n: number) {
  for (let i = 0; i < 400 && (p.s.gate?.length ?? 0) < n; i++) await wait(10);
  assert.equal(p.s.gate?.length, n, `${n} sends wait at the server`);
}
await check("review 2 High 1: two sends of one task at the same moment: the later one never replaces the earlier one's accepted change", async () => {
  for (const first of ["Mac", "phone"] as const) {
    const { p, mac, phone, s1, stop } = await pair();
    const startAt = p.s.records.get(s1)!.updated_at;
    p.s.gate = [];
    await phone.page.updateTodo(s1, { title: "Fictional, the phone's older title", due: "2026-03-09" }); step(5 * MIN);
    await mac.page.updateTodo(s1, { title: "Fictional, the Mac's newer title", notes: "Fictional note from the Mac" }); step();
    await held(p, 2);
    assert.equal(p.s.records.get(s1)!.updated_at, startAt, "both were made on the same server copy, and neither has landed");
    const order = first === "Mac" ? [mac, phone] : [phone, mac];
    for (const d of order) { p.s.gate.find((g) => g.net === d.net)!.go(); await wait(300); }
    p.s.gate = null;
    await all(mac, phone);
    for (const d of [mac, phone]) {
      const t = d.todo(s1);
      assert.deepEqual([t.title, t.notes, t.due], ["Fictional, the Mac's newer title", "Fictional note from the Mac", "2026-03-09"], `${d.name}: the newer title, the Mac's note and the phone's date (${first} lands first)`);
    }
    const kept = (await stored(p, A, s1)).data;
    assert.deepEqual([kept.title, kept.notes, kept.due], ["Fictional, the Mac's newer title", "Fictional note from the Mac", "2026-03-09"], `the server (${first} first)`);
    same(mac, phone);
    // A record the server has is only ever replaced conditionally; a plain upsert goes up only as insert only.
    for (const l of p.s.log.filter((x) => x.path === "/rest/v1/records" && x.method === "POST")) assert.match(l.prefer ?? "", /ignore-duplicates/, "every upsert is insert only");
    stop();
  }
});

await check("review 2 High 2: a deletion downloaded while an edit is still encrypting is judged against that edit, newer or older (an ordinary and an imported task)", async () => {
  for (const what of ["ordinary", "imported"] as const) for (const newer of ["deletion", "edit"] as const) {
    const { p, mac, phone, s1, stop } = await pair();
    let id = s1;
    if (what === "imported") {
      id = "7a1c2e3f-4b5d-4e6f-8a9b-0c1d2e3f4a5b";
      assert.equal(await mac.v.addFromBackup("todo", { title: "Fictional task from a backup", type: "once", due: null, done: false }, id, () => true), true);
      step(); await all(mac, phone);
      assert.equal(phone.has(id), true, "the imported task went up and reached the phone");
    }
    mac.offline();
    let go!: () => void;
    const release = () => { mac.dev.holdNext = new Promise<void>((r) => { go = r; }); };
    if (newer === "edit") { await phone.page.deleteTodo(id); step(); await settle(phone); step(MIN); }
    release();
    const edit = mac.page.updateTodo(id, { title: `Fictional, the Mac's edit (${newer} newer)` });   // its encryption waits
    await wait(50);
    step(MIN);
    if (newer === "deletion") { await phone.page.deleteTodo(id); step(); await settle(phone); }
    assert.equal(p.s.records.get(id)!.deleted, true, "the deletion is on the server");
    const before = p.s.log.length;
    const back = mac.online();   // the Mac downloads the deletion while its edit still encrypts
    for (let i = 0; i < 300 && !p.s.log.slice(before).some((l) => l.net === mac.net && l.method === "GET" && l.url.includes(id)); i++) await wait(10);
    await wait(150);
    go();
    await edit; await back;
    await all(mac, phone);
    for (const d of [mac, phone]) {
      if (newer === "deletion") assert.equal(d.has(id), false, `${d.name}: the newer deletion stands (${what})`);
      else assert.equal(d.todo(id)?.title, "Fictional, the Mac's edit (edit newer)", `${d.name}: the newer edit brings the task back (${what})`);
    }
    assert.equal(p.s.records.get(id)!.deleted, newer === "deletion", `the server (${what}, ${newer} newer)`);
    same(mac, phone);
    stop();
  }
});

// ---------- an older build in the mix ----------
const old = async (f: (tree: string) => Promise<void>) => { if (!tree188) { skipped++; note("skipped: no 1.88 tree; set SYNCMERGE_188"); return; } await f(tree188); };

await check("before both devices carry times: a 1.88 phone and a 1.89 Mac merge exactly as two 1.88 devices did, nothing lost", async () => {
  await old(async (tree) => {
    for (const order of ORDERS) {
      const { p, mac, phone, s1, s2, stop } = await pair({ phoneTree: tree });
      mac.offline(); phone.offline();
      await phone.page.updateTodo(s1, { title: "Fictional, from the 1.88 phone", due: "2026-03-07" }); step(10 * MIN);
      await mac.page.updateTodo(s1, { title: "Fictional, from the 1.89 Mac", notes: "Fictional note from the Mac" }); step();
      await phone.page.setTodoDone(s2, true); step();
      await back(mac, phone, order);
      const last = order === "mac first" ? "Fictional, from the 1.88 phone" : "Fictional, from the 1.89 Mac";
      for (const d of [mac, phone]) {
        assert.equal(d.todo(s1).title, last, `${d.name}: the 1.88 rule, whichever uploaded last (${order})`);
        assert.deepEqual([d.todo(s1).due, d.todo(s1).notes, d.todo(s2).done], ["2026-03-07", "Fictional note from the Mac", true], `${d.name}: every other change is kept (${order})`);
      }
      assert.equal(mac.todo(s1).title, phone.todo(s1).title, "one list");
      for (const d of [mac, phone]) assert.equal(d.pending(), 0);
      const before = p.s.records.get(s1)!.updated_at;
      await all(mac, phone); await all(mac, phone);
      assert.equal(p.s.records.get(s1)!.updated_at, before, "no ping pong: nobody writes it again");
      stop();
    }
  });
});

await check("a 1.88 device saving in between keeps the newer devices' times and its own change is kept (keep unknown)", async () => {
  await old(async (tree) => {
    const { p, mac, phone, s1, stop } = await pair();
    const oldMac = await device("Mac on 1.88", "ps", p, { tree });
    await oldMac.open(A); await settle(oldMac);
    await mac.page.updateTodo(s1, { title: "Fictional, timed on the 1.89 Mac" }); step();
    await mac.page.subtaskOp(s1, { op: "add", id: "sk1", title: "Fictional step" }); step();
    await mac.page.subtaskOp(s1, { op: "tick", id: "sk1" }); step();
    await all(mac, phone, oldMac);
    const before = await stored(p, A, s1);
    assert.ok(before.data._t.title && before.data._d && before.data._h, "the 1.89 copy carries times, a device id and a check value");
    assert.ok(before.data.subtasks[0]._t.done, "and the step its own");
    assert.equal("_t" in oldMac.todo(s1), true, "to the 1.88 build they are ordinary fields of the record");
    await oldMac.page.updateTodo(s1, { due: "2026-03-11" }); step();
    await all(oldMac, mac, phone);
    const after = await stored(p, A, s1);
    assert.deepEqual(after.data._t, before.data._t, "the 1.88 save wiped no time");
    assert.deepEqual([after.data._d, after.data._h], [before.data._d, before.data._h]);
    assert.deepEqual(after.data.subtasks[0]._t, before.data.subtasks[0]._t);
    for (const d of [mac, phone, oldMac]) assert.deepEqual([d.todo(s1).title, d.todo(s1).due], ["Fictional, timed on the 1.89 Mac", "2026-03-11"], `${d.name}: its change is kept`);
    assert.equal("_t" in mac.todo(s1), false, "and the 1.89 app still never sees them");
    oldMac.kill(); stop();
  });
});

await check("after both devices carry times, a 1.88 device changes the same field: the 1.88 rule for that change, nothing lost, one list", async () => {
  await old(async (tree) => {
    const { p, mac, phone, s1, s2, stop } = await pair();
    const oldMac = await device("Mac on 1.88", "ps", p, { tree });
    await oldMac.open(A); await settle(oldMac);
    // The two 1.89 devices already merge by time.
    mac.offline(); phone.offline();
    await phone.page.updateTodo(s2, { title: "Fictional s2, the phone's older title" }); step(10 * MIN);
    await mac.page.updateTodo(s2, { title: "Fictional s2, the Mac's newer title" }); step();
    await back(mac, phone, "mac first");
    await settle(oldMac);
    for (const d of [mac, phone, oldMac]) assert.equal(d.todo(s2).title, "Fictional s2, the Mac's newer title", `${d.name}: by time between the two 1.89 devices`);
    // Now the 1.88 Mac changes s1's title while the 1.89 phone, offline, had changed it later in real time.
    phone.offline();
    await oldMac.page.updateTodo(s1, { title: "Fictional s1, typed on the 1.88 Mac", est: 15 }); step(); await settle(oldMac);
    step(10 * MIN);
    await phone.page.updateTodo(s1, { title: "Fictional s1, typed later on the 1.89 phone", notes: "Fictional note from the phone" }); step();
    await phone.online(); await all(phone, mac, oldMac);
    for (const d of [mac, phone, oldMac]) {
      assert.equal(d.todo(s1).title, "Fictional s1, typed later on the 1.89 phone", `${d.name}: the 1.88 rule (the unsent change stays)`);
      assert.deepEqual([d.todo(s1).est, d.todo(s1).notes], [15, "Fictional note from the phone"], `${d.name}: nothing lost`);
    }
    // The other way round: the 1.89 phone's change is the OLDER one and still uploads last. With a time on both it would
    // lose; the 1.88 device's change carries none, so the 1.88 rule keeps the one uploaded last. Never worse than 1.88.
    phone.offline();
    await phone.page.updateTodo(s1, { title: "Fictional s1, the 1.89 phone's older change" }); step(10 * MIN);
    await oldMac.page.updateTodo(s1, { title: "Fictional s1, the 1.88 Mac's newer change" }); step(); await settle(oldMac);
    await phone.online(); await all(phone, mac, oldMac);
    for (const d of [mac, phone, oldMac]) assert.equal(d.todo(s1).title, "Fictional s1, the 1.89 phone's older change", `${d.name}: as 1.88 would`);
    const settledAt = p.s.records.get(s1)!.updated_at;
    await all(phone, mac, oldMac); await all(phone, mac, oldMac);
    assert.equal(p.s.records.get(s1)!.updated_at, settledAt, "no ping pong between the three devices");
    assert.equal(mac.todo(s1).title, oldMac.todo(s1).title);
    oldMac.kill(); stop();
  });
});

await check("a 1.88 device never brings a deleted task back, and its own delete still wins", async () => {
  await old(async (tree) => {
    const { p, mac, phone, s1, s2, stop } = await pair({ phoneTree: tree });
    // The 1.89 Mac deletes s1 by hand; the 1.88 phone, offline, edits it LATER. On 1.88 the delete wins, so it does here.
    mac.offline(); phone.offline();
    await mac.page.deleteTodo(s1); step(10 * MIN);
    await phone.page.updateTodo(s1, { title: "Fictional edit on the 1.88 phone after the delete" }); step();
    // The 1.88 phone deletes s2; the 1.89 Mac, offline, edits it later. A 1.88 delete carries no time: it wins.
    await phone.page.deleteTodo(s2); step(10 * MIN);
    await mac.page.updateTodo(s2, { title: "Fictional edit on the 1.89 Mac after the 1.88 delete" }); step();
    await back(mac, phone, "phone first");
    for (const d of [mac, phone]) { assert.equal(d.has(s1), false, `${d.name}: s1 stays deleted`); assert.equal(d.has(s2), false, `${d.name}: s2 stays deleted`); }
    assert.ok(p.s.records.get(s1)!.deleted && p.s.records.get(s2)!.deleted);
    for (const d of [mac, phone]) assert.equal(d.pending(), 0);
    stop();
  });
});

await check("a 1.88 device's unsent delete against a newer 1.89 edit, and a 1.89 delete against a 1.88 edit: the delete wins, as in 1.88", async () => {
  await old(async (tree) => {
    const { mac, phone, s1, s2, stop } = await pair({ phoneTree: tree });
    mac.offline(); phone.offline();
    await phone.page.updateTodo(s1, { title: "Fictional edit on the 1.88 phone" }); step(10 * MIN);
    await mac.page.deleteTodo(s1); step();   // newer than the edit anyway
    await mac.page.updateTodo(s2, { title: "Fictional edit on the 1.89 Mac" }); step(10 * MIN);
    await phone.page.deleteTodo(s2); step();
    await back(mac, phone, "mac first");
    for (const d of [mac, phone]) { assert.equal(d.has(s1), false, d.name); assert.equal(d.has(s2), false, d.name); }
    stop();
  });
});

// ---------- settings, other kinds, untouched records, zero knowledge, Realtime ----------
await check("settings keep their own merger: lists with ids this build cannot read survive a save on each device and a merge", async () => {
  const p = project([A]);
  // A settings record a newer build wrote: a page and fields this build does not know.
  const sid = "0a0a0a0a-1111-4222-8333-444444444444";
  const future = { ownerName: "Fictional owner", autoLockMin: 15, tmScale: 100,
    tmPages: [{ id: "abcd1234", name: "Fictional page", secs: [], sparkle: 3 }, { id: "Future-Page_9", name: "Fictional page of a newer build", secs: ["x:future"], glow: true }],
    tmPageOrder: ["main", "abcd1234", "Future-Page_9"], tmGroups: [{ id: "grp12345", name: "Fictional group", tint: "sea" }], futureThing: { a: 1 } };
  p.s.records.set(sid, { id: sid, workspace_id: null, author_id: A.user, ct: await C.encryptJson(A.vk, { kind: "settings", data: future }, C.aad.record(sid, null)), deleted: false, updated_at: new Date(BASE - HOUR).toISOString() });
  const mac = await device("Mac", "ps", p), phone = await device("phone", "gos", p);
  await mac.open(A); await settle(mac); await phone.open(A); await settle(phone);
  assert.equal(mac.page.settings(mac.v.vaultStore.get())?.id, sid, "the Mac has the settings record");
  mac.offline(); phone.offline();
  await mac.page.saveSettings((cur: any) => ({ tmPages: mac.page.cleanPages(cur.tmPages).map((x: any) => (x.id === "abcd1234" ? { ...x, name: "Fictional page, renamed on the Mac" } : x)) })); step();
  await phone.page.saveSettings({ tmScale: 110 }); step();
  await mac.online(); await phone.online(); await all(mac, phone);
  const st = (await stored(p, A, sid)).data;
  assert.deepEqual(st.tmPages.map((x: any) => x.id), ["abcd1234", "Future-Page_9"], "the page this build cannot read is still there");
  assert.deepEqual([st.tmPages[0].name, st.tmPages[0].sparkle, st.tmPages[1].glow, st.tmPages[1].secs], ["Fictional page, renamed on the Mac", 3, true, ["x:future"]], "with every field it had");
  assert.deepEqual([st.tmPageOrder, st.tmGroups[0].tint, st.futureThing, st.tmScale], [["main", "abcd1234", "Future-Page_9"], "sea", { a: 1 }, 110], "unknown fields kept, both changes in");
  assert.deepEqual(["_t", "_d", "_h"].filter((k) => k in st), [], "settings carry no field times this release");
  assert.equal(JSON.stringify(sorted(mac.page.settings(mac.v.vaultStore.get()).data)), JSON.stringify(sorted(phone.page.settings(phone.v.vaultStore.get()).data)), "the same settings on both");
  mac.kill(); phone.kill();
});

await check("a note edited on both devices: the newer text wins and the pin made on the other device stays", async () => {
  const { mac, phone, stop } = await pair();
  const n = await mac.page.newNote(); step();
  await mac.page.saveNote(n, { title: "Fictional note", html: "<p>Fictional first words</p>" }); step();
  await all(mac, phone);
  mac.offline(); phone.offline();
  await phone.page.saveNote(n, { html: "<p>Fictional words typed on the phone, older</p>" }); step(10 * MIN);
  await mac.page.saveNote(n, { html: "<p>Fictional words typed on the Mac, newer</p>" }); step();
  await phone.page.saveNote(n, { pinned: true }); step();
  await back(mac, phone, "mac first");
  for (const d of [mac, phone]) { const x = d.v.vaultStore.get().docs.get(n).data; assert.deepEqual([x.html, x.pinned], ["<p>Fictional words typed on the Mac, newer</p>", true], d.name); }
  stop();
});

await check("a record nobody touches is never written again and never gains a time; the server only ever sees sealed records", async () => {
  await old(async (tree) => {
    // A task made by a 1.88 device (no times), then two 1.89 devices sync and edit OTHER tasks.
    const p = project([A]);
    const oldMac = await device("Mac on 1.88", "ps", p, { tree });
    await oldMac.open(A); await settle(oldMac);
    const legacy = await oldMac.page.addTodo({ title: "Fictional task from before the update", type: "once", due: null }); step();
    await settle(oldMac);
    const first = p.s.records.get(legacy)!;
    const mac = await device("Mac", "ps", p), phone = await device("phone", "gos", p);
    await mac.open(A); await settle(mac); await phone.open(A); await settle(phone);
    const other = await mac.page.addTodo({ title: "Fictional other task", type: "once", due: null }); step();
    await all(mac, phone);
    await phone.page.updateTodo(other, { title: "Fictional other task, renamed" }); step();
    await all(mac, phone, oldMac); await all(mac, phone, oldMac);
    const now = p.s.records.get(legacy)!;
    assert.deepEqual([now.ct, now.updated_at], [first.ct, first.updated_at], "the untouched record was never sent again");
    assert.deepEqual(Object.keys((await stored(p, A, legacy)).data).filter((k) => k.startsWith("_")), [], "and holds no times");
    assert.equal(p.s.log.filter((r) => (r.method === "POST" || r.method === "PATCH") && r.ids?.includes(legacy)).length, 1, "one upload of it, ever");
    // Zero knowledge: every new record goes up as {id, workspace_id, ct, deleted} and every change as {ct, deleted} on its id
    // (review 2 High 1: conditional on the copy's time, which is the server's own); no request shows a word of a task or a time.
    const posts = p.s.log.filter((r) => r.method === "POST" && r.path === "/rest/v1/records"), patches = p.s.log.filter((r) => r.method === "PATCH" && r.path === "/rest/v1/records");
    assert.ok(posts.length >= 2 && patches.length >= 1);
    for (const r of posts) for (const row of JSON.parse(r.body)) assert.deepEqual(Object.keys(row).sort(), ["ct", "deleted", "id", "workspace_id"]);
    for (const r of patches) assert.deepEqual(Object.keys(JSON.parse(r.body)).sort(), ["ct", "deleted"]);
    for (const r of p.s.log) assert.ok(!/Fictional|"_t"|"_d"|"_h"|"at":/.test(r.body + r.url), "nothing readable left the device");
    oldMac.kill(); mac.kill(); phone.kill();
  });
});

await check("what the times cost: a few dozen bytes in the sealed record, and one upload fewer when an edit loses", async () => {
  await old(async (tree) => {
    const size = async (t?: string) => {
      const p = project([A]);
      const d = await device("Mac", "ps", p, { tree: t });
      await d.open(A); await settle(d);
      const id = await d.page.addTodo({ title: "Fictional task for the size check", type: "once", due: null }); step();
      await settle(d);
      const made = p.s.records.get(id)!.ct.length;
      await d.page.updateTodo(id, { title: "Fictional task for the size check, renamed", notes: "Fictional note", due: "2026-03-09" }); step();
      await d.page.setTodoDone(id, true); step();
      await settle(d);
      d.kill();
      return { made, edited: p.s.records.get(id)!.ct.length };
    };
    const a = await size(tree), b = await size();
    note(`a new task: ${a.made} bytes sealed on 1.88, ${b.made} on 1.89 (+${b.made - a.made}); after 3 fields edited and a tick: ${a.edited} on 1.88, ${b.edited} on 1.89 (+${b.edited - a.edited})`);
    assert.ok(b.made - a.made < 120, "a new record grows by well under 120 bytes");
    assert.ok(b.edited - a.edited < 260, "an edited one by a number per edited field");
    // An edit that loses every field to a newer one is not uploaded at all (1.88 sent its merged copy up again).
    const { p, mac, phone, s1, stop } = await pair();
    phone.offline();
    await phone.page.updateTodo(s1, { title: "Fictional, the phone's older title" }); step(10 * MIN);
    await mac.page.updateTodo(s1, { title: "Fictional, the Mac's newer title" }); step(); await settle(mac);
    const uploads = () => p.s.log.filter((r) => r.method === "POST" && r.ids?.includes(s1) && r.status === 200).length;
    const before = uploads();
    await phone.online(); await all(mac, phone);
    assert.equal(uploads(), before, "the losing edit cost no upload and no download on the other device");
    assert.equal(phone.todo(s1).title, "Fictional, the Mac's newer title");
    same(mac, phone);
    stop();
  });
});

await check("Realtime: a change poked over the socket reaches the other device without it asking, and merges by time there too", async () => {
  const { p, mac, phone, s1, stop } = await pair();
  assert.ok([...p.s.socks].filter((x) => [...x.topics.keys()].some((t) => t.includes(`second:${A.user}`))).length >= 2, "both devices joined their own private topic on the fictional Realtime");
  phone.offline();
  await phone.page.updateTodo(s1, { title: "Fictional, the phone's unsent older title", est: 40 }); step(10 * MIN);
  phone.net.onLine = true;   // back in range, but nothing tells its vault yet: only the poke will
  mac.v.pokeCardsAfterSave();
  const before = p.s.relayed.length;
  await mac.page.updateTodo(s1, { title: "Fictional, the Mac's newer title, poked" }); step();
  for (let i = 0; i < 400 && phone.todo(s1).title !== "Fictional, the Mac's newer title, poked"; i++) await wait(10);
  // 1.89 merge (with link): link's own "look now" (the event "link", core/linkwatch.ts) leaves 150 ms after a save, the
  // poke 600 ms after it, so with link in the build its signal is the one that gets there first. Either came over the
  // socket, and nothing else told the phone to look.
  const since = () => p.s.relayed.slice(before).map((r) => r.event);
  assert.ok(since().some((e) => e === "poke" || e === "link"), "a signal for that save went through the fictional Realtime");
  assert.equal(phone.todo(s1).title, "Fictional, the Mac's newer title, poked", "the phone took it within seconds of the poke, and its older title lost");
  // And the poke itself still goes out (the 1.59 card poke is not replaced by link's signal).
  for (let i = 0; i < 200 && !since().includes("poke"); i++) await wait(10);
  assert.ok(since().includes("poke"), "the poke went through the fictional Realtime");
  await all(mac, phone);
  for (const d of [mac, phone]) assert.deepEqual([d.todo(s1).title, d.todo(s1).est], ["Fictional, the Mac's newer title, poked", 40], d.name);
  same(mac, phone);
  stop();
});

console.log(`sync-merge: ${passed} passed, ${failed} failed${skipped ? `, ${skipped} skipped (no 1.88 tree)` : ""}${tree188 ? "" : " (no 1.88 tree found)"}`);
process.exit(failed ? 1 : 0);
