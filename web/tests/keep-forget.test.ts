// Master 1.89 keep189 (the developer: Sign out and forget never loses a change): every change not yet on the server when the person
// chooses Sign out and forget is kept on this device, sealed, for that account only, and goes up at that same account's
// next sign in, merged through the per field change times. Gate 2 review (1.88, Astra r5 finding 2) found two ways the
// 1.88 attempt still lost one: a second open page of the same account sharing the device database (its saved change was
// erased with the copy), and a save admitted after the kept copy was taken (written while that copy waited on the disk).
// These checks run those scenarios and the account isolation around them.
// Two simulated devices, a Mac (the Master build, one or two pages on ONE device database) and a phone (the Master GOS build),
// one fictional project. Real vault, real actions and REAL supabase-js; only fetch is fictional (a small PostgREST and
// GoTrue with the records rules), and IndexedDB is a small in memory store WITH real transaction rules (one at a time in
// order, a callback's requests join its transaction, the commit comes after the last callback, a held commit holds the
// ones behind it), which the reviewer's scenarios need.
// FICTIONAL data only. Silent: no audio, no browser, no Mac or phone app, nothing left running.
// Run: node --experimental-strip-types tests/keep-forget.test.ts
// KEEP_ROOT=<another web tree> runs the same checks on that tree (the base and the reverted 1.88 attempt fail).
import assert from "node:assert/strict";
import { build } from "esbuild";
import { existsSync, readFileSync } from "node:fs";
import { createRequire } from "node:module";
import vm from "node:vm";
import * as C from "../src/core/crypto.ts";
import { RED_PROJECT_URL } from "../src/core/project.ts";
import { addKept, distinctCopies, olderBase, readKept, takeKept } from "../src/core/keptout.ts";
import { joinTimes, splitTimes, stampEdit } from "../src/core/fieldtimes.ts";
import * as TE from "../src/core/timeest.ts";

const here = new URL("..", import.meta.url).pathname;
const root = process.env.KEEP_ROOT ? process.env.KEEP_ROOT.replace(/\/?$/, "/") : here;
const KEY = "sb_publishable_fictional_keep_fixture_key";
const BASE = Date.parse("2026-03-02T09:00:00.000Z");

async function bundle(tree: string, mode: "ps" | "gos") {
  const { outputFiles } = await build({ absWorkingDir: tree, nodePaths: [here + "node_modules"], stdin: { resolveDir: tree, contents: `
    export * as vault from "./src/core/vault";
    export { addTodo, updateTodo, setTodoDone, deleteTodo } from "./src/core/actions";
    export { recoverTime, timeIdle } from "./src/core/timesave";
    export { setFeatureContext } from "./src/core/features";
    ${existsSync(tree + "src/core/widgetenv.ts") ? 'export * as widget from "./src/core/widgetenv";' : ""}
  ` }, bundle: true, format: "cjs", platform: "browser", write: false, logLevel: "silent", jsx: "automatic",
    loader: { ".css": "empty", ".png": "empty", ".svg": "empty", ".webp": "empty", ".mp3": "empty", ".wav": "empty" },
    define: { "process.env.NODE_ENV": '"production"', "import.meta.env": JSON.stringify({ MODE: mode, DEV: false, BASE_URL: "/client/", VITE_SUPABASE_URL: RED_PROJECT_URL, VITE_SUPABASE_KEY: KEY }),
      __MASTER_VERSION__: JSON.stringify({ name: "V1.89", build: "fixture" }),
      __MASTER_BUILD__: JSON.stringify({ flavour: null, core: null, profile: null, features: JSON.parse(readFileSync(tree + (existsSync(tree + "core-root/features.json") ? "core-root/features.json" : "../features.json"), "utf8")).features, own: null }),
      __MASTER_WHATSNEW__: '""', __WEB_SRC__: '""', __WEB_BUILT__: '""' },
  });
  return new vm.Script(outputFiles[0].text, { filename: `keep-${mode}.cjs` });
}

/**
 * One device's IndexedDB, in memory, with the rules of a real one that these checks depend on: the transactions on a
 * database run one at a time, in the order they were made (every one here asks for the same store, read and write); a
 * request answers inside its transaction and a request made in that answer joins it; the transaction commits after its
 * last answer, and only then do its writes reach the store (an abort drops them). `hold` may keep a commit from
 * finishing (a slow disk): the transactions behind it wait, as they would. `strict` lists keys written with durability
 * "strict". Values are copied in and out. Pages that share a device share its database and its BroadcastChannel.
 */
function database() {
  const stores = new Map<string, Map<string, unknown>>();
  const strict = new Set<string>();
  const map = (name: string) => { if (!stores.has(name)) stores.set(name, new Map()); return stores.get(name)!; };
  const queues = new Map<string, { list: (() => void)[]; busy: boolean }>();
  const channels = new Set<{ name: string; alive: () => boolean; deliver: (m: unknown) => void }>();
  const db = { map, strict, hold: null as null | ((puts: string[]) => Promise<void> | null),
    /** Review fix 2: the disk refuses this transaction's commit (it aborts: nothing of it is written). */
    fail: null as null | ((puts: string[]) => boolean),
    /** The BroadcastChannel of this device: a message reaches every other open page's channel of that name. */
    channel(alive: () => boolean) {
      return class FixtureChannel {
        onmessage: ((e: { data: unknown }) => void) | null = null;
        name: string;
        me: { name: string; alive: () => boolean; deliver: (m: unknown) => void };
        heard = new Set<(e: { data: unknown }) => void>();
        constructor(name: string) { this.name = name; this.me = { name, alive, deliver: (m) => { const e = { data: structuredClone(m) }; this.onmessage?.(e); for (const f of this.heard) f(e); } }; channels.add(this.me); }
        addEventListener(t: string, f: (e: { data: unknown }) => void) { if (t === "message") this.heard.add(f); }
        removeEventListener(t: string, f: (e: { data: unknown }) => void) { this.heard.delete(f); }
        postMessage(m: unknown) { for (const c of channels) if (c !== this.me && c.name === this.name && c.alive()) setTimeout(() => { if (c.alive()) c.deliver(m); }, 0); }
        close() { channels.delete(this.me); }
      };
    },
    open(name: string) {
      const m = map(name);
      const q = queues.get(name) ?? { list: [], busy: false };
      queues.set(name, q);
      const next = () => { if (q.busy) return; const run = q.list.shift(); if (run) { q.busy = true; run(); } };
      const request = { onsuccess: () => {}, onupgradeneeded: null, result: { close() {}, objectStoreNames: { contains: () => true }, createObjectStore() {}, transaction(_s: string, _mode?: string, opts?: { durability?: string }) {
        const staged = new Map<string, { v: unknown } | null>();
        const puts: string[] = [];
        const reqs: (() => void)[] = [];
        let active = false, over = false;
        const read = (k: string) => staged.has(k) ? (staged.get(k) ? structuredClone(staged.get(k)!.v) : undefined) : structuredClone(m.get(k));
        const pump = () => {
          if (!active || over) return;
          const r = reqs.shift();
          if (r) { r(); queueMicrotask(pump); return; }
          over = true;
          const finish = () => {
            if (db.fail?.(puts)) { staged.clear(); tx.error = new Error("fixture: the disk refused this write"); tx.onabort?.(); q.busy = false; next(); return; }
            for (const [k, v] of staged) { if (v) { m.set(k, v.v); if (opts?.durability === "strict") strict.add(k); } else m.delete(k); }
            tx.oncomplete?.();
            q.busy = false; next();
          };
          const h = db.hold?.(puts) ?? null;
          if (h) void h.then(finish); else queueMicrotask(finish);
        };
        const store = {
          get(key: string) { const rq: { onsuccess: (() => void) | null; onerror: null; result: unknown } = { onsuccess: null, onerror: null, result: undefined }; reqs.push(() => { rq.result = read(key); rq.onsuccess?.(); }); return rq; },
          put(value: unknown, key: string) { const v = structuredClone(value); reqs.push(() => { staged.set(key, { v }); puts.push(key); }); return {}; },
          delete(key: string) { reqs.push(() => { staged.set(key, null); }); return {}; },
        };
        const tx: { oncomplete: (() => void) | null; onerror: (() => void) | null; onabort: (() => void) | null; error: unknown; objectStore: () => typeof store; abort: () => void } = {
          oncomplete: null, onerror: null, onabort: null, error: null, objectStore: () => store,
          abort() { if (over) return; over = true; staged.clear(); queueMicrotask(() => { tx.onabort?.(); q.busy = false; next(); }); },
        };
        q.list.push(() => { active = true; queueMicrotask(pump); });
        queueMicrotask(next);
        return tx;
      } } };
      queueMicrotask(() => request.onsuccess());
      return request;
    } };
  return db;
}

type Account = { user: string; pass: string; email: string; authPassword: string; raw: string; keys: Record<string, unknown>; vk: CryptoKey };
async function account(user: string): Promise<Account> {
  const pass = "fixture only, opens no account " + user.slice(0, 4);
  const email = await C.loginEmail(user);
  const { authPassword, kek } = await C.deriveFromPassphrase(pass, user, undefined, true);
  const raw = C.b64url(new Uint8Array(await crypto.subtle.exportKey("raw", kek)));
  const vk = await C.newAesKey();
  const kp = await C.newInboxKeypair();
  const keys = { user_id: user, wrapped_vk: await C.wrapKey(kek, vk, C.aad.vk), wrapped_vk_prev: null, public_key: kp.publicKey, wrapped_private_key: await C.encryptBytes(vk, kp.privatePkcs8, C.aad.priv) };
  return { user, pass, email, authPassword, raw, keys, vk };
}

type Rec = { id: string; workspace_id: null; author_id: string; ct: string; deleted: boolean; updated_at: string };
/** The fictional project: GoTrue sign in, records with the 001/025 rules (author only, server times), the probe. */
function project(accounts: Account[]) {
  const s = { records: new Map<string, Rec>(), tokens: new Map<string, string>(), tick: 0, refuse: new Set<string>(), down: false,
    /** Master 1.91 round 3: the role vault_role answers, the inbox's probe stamp, and how the inbox read fails (if it does). */
    role: "owner", inboxTick: 0, inboxFault: null as null | "network" | "login" | "server", probeFault: false,
    /** Closeout (6): sealed inbox items, a hook when the inbox list is read, uploads that fail on the network (a count), and a
     *  record whose read by id fails on the network. */
    inbox: [] as { id: string; source: string; sealed: string; created_at: string }[], onInbox: null as null | (() => void),
    failWrite: 0, failRead: null as null | string, probeGate: null as null | Promise<void>,
    log: [] as { path: string; method: string; user: string | null; status: number; ids?: string[] }[] };
  const json = (status: number, body: unknown) => new Response(status === 204 ? null : JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
  const b64u = (o: unknown) => Buffer.from(JSON.stringify(o)).toString("base64url");
  // Master 1.89 syncmerge: the server's clock runs with the devices' (it was an hour ahead and a second a write, which the
  // change times would read as every device's clock being wrong). One millisecond a write keeps the order.
  const stamp = () => new Date(BASE + clock + ++s.tick).toISOString();
  function fetchFor(net: { onLine: boolean }) {
    return async (input: string | URL, init: RequestInit = {}): Promise<Response> => {
      if (!net.onLine || s.down) throw new TypeError("Load failed");   // s.down: the server cannot be reached though this device says online
      const url = new URL(String(input));
      const method = (init.method || "GET").toUpperCase();
      const h = new Headers(init.headers);
      const user = s.tokens.get((h.get("Authorization") || "").replace(/^Bearer /, "")) ?? null;
      const path = url.pathname;
      const done = (r: Response, ids?: string[]) => { s.log.push({ path, method, user, status: r.status, ids }); return r; };
      if (path === "/auth/v1/token") {
        const b = JSON.parse(String(init.body || "{}"));
        const a = accounts.find((x) => x.email === b.email && x.authPassword === b.password);
        if (!a) return done(json(400, { code: "invalid_credentials", error_code: "invalid_credentials", msg: "Invalid login credentials" }));
        const exp = Math.floor(Date.now() / 1000) + 3600;
        const token = `${b64u({ alg: "HS256", typ: "JWT" })}.${b64u({ sub: a.user, role: "authenticated", aud: "authenticated", exp, iat: exp - 3600, n: s.tokens.size })}.c2ln`;
        s.tokens.set(token, a.user);
        return done(json(200, { access_token: token, token_type: "bearer", expires_in: 3600, expires_at: exp, refresh_token: "fixture-refresh-" + s.tokens.size,
          user: { id: a.user, aud: "authenticated", role: "authenticated", email: a.email, app_metadata: {}, user_metadata: {}, created_at: new Date(BASE).toISOString() } }));
      }
      if (path.startsWith("/auth/v1/")) return done(json(204, null));
      if (path.startsWith("/functions/v1/")) return done(json(200, { ok: true }));
      if (!path.startsWith("/rest/v1/")) return done(json(404, {}));
      if (path === "/rest/v1/records" && (init.method || "GET").toUpperCase() !== "GET" && s.failWrite > 0) { s.failWrite--; throw new TypeError("Load failed"); }
      if (path === "/rest/v1/records" && (init.method || "GET").toUpperCase() === "GET" && s.failRead && (url.searchParams.get("id") || "").includes(s.failRead)) { s.log.push({ path: url.pathname, method: "GET", user: null, status: -1 }); throw new TypeError("Load failed"); }
      const table = path.slice("/rest/v1/".length);
      if (!user) return done(json(401, { code: "42501", details: null, hint: null, message: `permission denied for table ${table}` }));
      const single = (h.get("Accept") || "").includes("vnd.pgrst.object");
      const out = (rows: unknown[], ids?: string[]) => done(single ? (rows.length ? json(200, rows[0]) : json(406, { code: "PGRST116", message: "no rows" })) : json(200, rows), ids);
      const inIds = () => (url.searchParams.get("id") || "").replace(/^in\.\(|\)$/g, "").split(",").map((x) => x.replace(/^"|"$/g, "")).filter(Boolean);
      const mine = () => [...s.records.values()].filter((r) => r.author_id === user).sort((a, b) => a.updated_at.localeCompare(b.updated_at) || a.id.localeCompare(b.id));
      if (table === "rpc/vault_probe" && s.probeGate) await s.probeGate;   // closeout: the probe's answer held back
      if (table === "rpc/vault_probe" && s.probeFault) return done(json(500, { code: "XX000", details: null, hint: null, message: "fixture: the probe failed" }));
      if (table === "rpc/vault_probe") { const l = mine(); const r = l.length ? l[l.length - 1].updated_at : null; return done(json(200, { r, rfp: `${l.length}:${l.map((x) => x.updated_at).join("").length}:${r}`, i: String(s.inboxTick), k: "0" })); }
      if (table === "rpc/vault_role") return done(json(200, s.role));   // "owner": not the developer, no Realtime channel (round 3: "red" reads the inbox)
      if (table === "inbox" && s.inboxFault === "network") throw new TypeError("Load failed");   // the upstream goes during the inbox read
      if (table === "inbox" && s.inboxFault === "login") return done(json(401, { code: "PGRST301", details: null, hint: null, message: "JWT expired" }));
      if (table === "inbox" && s.inboxFault === "server") return done(json(500, { code: "XX000", details: null, hint: null, message: "fixture: the inbox could not be read" }));
      if (table.startsWith("rpc/")) return done(json(200, null));
      if (table === "user_keys") { const k = accounts.find((a) => a.user === user)!.keys; return out(method === "GET" ? [k] : []); }
      if (table === "inbox") {
        const idq = url.searchParams.get("id") || "";
        if (method === "DELETE") { const ids = idq.startsWith("eq.") ? [idq.slice(3)] : inIds(); s.inbox = s.inbox.filter((x) => !ids.includes(x.id)); return done(json(204, null)); }
        if (!idq) { s.onInbox?.(); return out(s.inbox.map(({ id, source, created_at }) => ({ id, source, created_at }))); }
        const want = inIds(); return out(s.inbox.filter((x) => want.includes(x.id)));
      }
      if (table !== "records") return out([]);
      // PostgREST: an update with filters (Master 1.89 review 2 High 1, core/vault.ts flush: a copy is replaced only while the
      // server still holds the copy it was merged with). Only rows matching every filter change; the answer lists them.
      if (method === "PATCH") {
        const id = (url.searchParams.get("id") || "").replace(/^eq\./, ""), at = (url.searchParams.get("updated_at") || "").replace(/^eq\./, "");
        const b = JSON.parse(String(init.body)) as { ct: string; deleted: boolean };
        if (s.refuse.has(id)) return done(json(403, { code: "42501", details: null, hint: null, message: 'new row violates row-level security policy for table "records"' }), [id]);
        const old = s.records.get(id);
        if (!old || old.author_id !== user || (at && old.updated_at !== at)) return out([], [id]);
        const row: Rec = { ...old, ct: b.ct, deleted: b.deleted, updated_at: stamp() };
        s.records.set(id, row);
        return out([row].map(({ ct: _ct, ...r }) => r), [id]);
      }
      if (method === "POST") {
        const body = JSON.parse(String(init.body)) as { id: string; ct: string; deleted: boolean }[];
        const ignore = (h.get("Prefer") || "").includes("ignore-duplicates");
        for (const r of body) {
          const old = s.records.get(r.id);
          if (s.refuse.has(r.id) || (old && old.author_id !== user)) return done(json(403, { code: "42501", details: null, hint: null, message: 'new row violates row-level security policy for table "records"' }), body.map((x) => x.id));
        }
        const back: Rec[] = [];
        for (const r of body) {
          if (ignore && s.records.has(r.id)) continue;
          const row: Rec = { id: r.id, workspace_id: null, author_id: user, ct: r.ct, deleted: r.deleted, updated_at: stamp() };
          s.records.set(r.id, row); back.push(row);
        }
        return out(back.map(({ ct: _ct, ...r }) => r), body.map((x) => x.id));
      }
      if (url.searchParams.get("id")) { const want = inIds(); return out(mine().filter((r) => want.includes(r.id))); }
      const gt = (url.searchParams.get("updated_at") || "").replace(/^gt\./, "");
      const offset = Number(url.searchParams.get("offset") || 0), limit = Number(url.searchParams.get("limit") || 1000);
      return out(mine().filter((r) => !gt || r.updated_at > gt).slice(offset, offset + limit).map(({ id, updated_at, deleted }) => ({ id, updated_at, deleted })));
    };
  }
  return { s, fetchFor };
}

const codes = new Map<string, vm.Script>();
async function code(tree: string, mode: "ps" | "gos") {
  const k = tree + mode;
  if (!codes.has(k)) codes.set(k, await bundle(tree, mode));
  return codes.get(k)!;
}

let clock = 0;   // the devices' shared clock moves with the test, so creation times follow the order the changes were made
class FixtureDate extends Date {
  constructor(...a: unknown[]) { if (a.length === 0) super(BASE + clock); else super(...(a as [string])); }
  static now() { return BASE + clock; }
}
const step = () => { clock += 60_000; };
const wait = (ms = 0) => new Promise<void>((done) => setTimeout(done, ms));

type Device = Awaited<ReturnType<typeof device>>;
/** One device. `idb`: its disk, kept across a restart or an update; `tree`: the build it runs. */
async function device(name: string, mode: "ps" | "gos", p: ReturnType<typeof project>, idb = database(), tree = root) {
  const net = { onLine: true, userAgent: mode === "gos" ? "Android" : "Macintosh", language: "en-GB" };
  const values = new Map<string, string>();
  const storage = { getItem: (k: string) => values.get(k) ?? null, setItem: (k: string, v: string) => values.set(k, v), removeItem: (k: string) => values.delete(k), key: () => null, length: 0, clear: () => values.clear() };
  const ev = new EventTarget();
  const el = () => ({ style: {}, classList: { add() {}, remove() {}, contains: () => false, toggle() {} }, dataset: {}, setAttribute() {}, appendChild() {}, remove() {}, addEventListener() {} });
  const doc = Object.assign(new EventTarget(), { visibilityState: "visible", hidden: false, querySelector: () => null, querySelectorAll: () => [], createElement: el, head: el(), body: el(), documentElement: el() });
  const module = { exports: {} as Record<string, any> };
  const timers = new Set<ReturnType<typeof setTimeout>>();
  let alive = true;
  class NoSocket { static CONNECTING = 0; static OPEN = 1; static CLOSING = 2; static CLOSED = 3; readyState = 0; binaryType = "arraybuffer"; onopen = null; onclose = null; onerror = null; onmessage = null; send() {} close() { this.readyState = 3; } addEventListener() {} removeEventListener() {} }
  const warns: string[] = [];
  const quiet = { ...console, log() {}, info() {}, warn: (...a: unknown[]) => { warns.push(a.map(String).join(" ")); }, error() {} };
  const serverFetch = p.fetchFor(net);
  // The page's WebCrypto, with a gate: `sealGate` may hold the next encryption (a save still sealing its change).
  const gate = { armed: null as null | Promise<void>, caught: false };
  const subtle = new Proxy(crypto.subtle, { get(t, k) {
    const f = (t as any)[k];
    if (k !== "encrypt") return typeof f === "function" ? f.bind(t) : f;
    return async (...a: unknown[]) => { const g = gate.armed; if (g) { gate.armed = null; gate.caught = true; await g; } return (f as Function).apply(t, a); };
  } });
  const pageCrypto = { subtle, getRandomValues: crypto.getRandomValues.bind(crypto), randomUUID: crypto.randomUUID.bind(crypto) };
  const context = vm.createContext({ module, exports: module.exports, require: createRequire(import.meta.url), console: quiet,
    URL, URLSearchParams, TextEncoder, TextDecoder, ArrayBuffer, Uint8Array, Event, EventTarget, structuredClone, crypto: pageCrypto, atob, btoa, performance, Date: FixtureDate,
    Headers, Request, Response, AbortController, AbortSignal, Blob, FormData, ReadableStream, WebSocket: NoSocket, queueMicrotask,
    navigator: net, indexedDB: idb, BroadcastChannel: idb.channel(() => alive), localStorage: storage, sessionStorage: storage, location: new URL("ps://app/client/"), document: doc,
    webkit: { messageHandlers: {} },
    setTimeout: (f: () => void, ms: number) => { const t = setTimeout(() => { timers.delete(t); if (alive) f(); }, ms); timers.add(t); return t.unref(); }, clearTimeout,
    setInterval: () => 0, clearInterval: () => {}, requestAnimationFrame: () => 0, cancelAnimationFrame: () => {},
    addEventListener: ev.addEventListener.bind(ev), removeEventListener: ev.removeEventListener.bind(ev), dispatchEvent: ev.dispatchEvent.bind(ev),
    matchMedia: () => ({ matches: false, addEventListener() {}, removeEventListener() {} }),
    // A device that was killed (quit, crash, update) sends nothing more.
    fetch: (i: string | URL, init?: RequestInit) => alive ? serverFetch(i, init) : new Promise<Response>(() => {}),
  });
  context.window = context; context.globalThis = context; context.self = context;
  (await code(tree, mode)).runInContext(context);
  const page = module.exports, v = page.vault;
  const todos = () => new Map([...v.vaultStore.get().docs.values()].filter((d: any) => d.kind === "todo").map((d: any) => [d.id, { title: d.data.title, done: !!d.data.done }]));
  return { name, page, v, net, idb, warns, todos,
    /** Holds this page's next encryption until `release` (a save still sealing its change). */
    sealGate() { let release: () => void = () => {}; gate.caught = false; gate.armed = new Promise<void>((r) => { release = r; }); return { caught: () => gate.caught, release: () => release() }; },
    open: (a: Account) => v.unlockRemembered(a.user, a.authPassword, a.raw),
    offline() { net.onLine = false; ev.dispatchEvent(new Event("offline")); },
    async online() { net.onLine = true; ev.dispatchEvent(new Event("online")); await settle(this); },
    /** The process ends at once (quit, crash, an update's relaunch): no more timers or requests. */
    kill() { alive = false; timers.forEach(clearTimeout); timers.clear(); } };
}
/** Until this device's sync, send queue and downloads are quiet (fictional fetch answers at once). */
async function settle(d: Device, rounds = 3) {
  for (let r = 0; r < rounds; r++) {
    for (let i = 0; i < 200 && (d.v.vaultStore.get().syncing); i++) await wait(5);
    await wait(450);   // past the 400 ms send debounce
    await d.v.sync();
  }
  await wait(50);
}
const sameList = (a: Device, b: Device) => assert.deepEqual([...a.todos()].sort(), [...b.todos()].sort(), `${a.name} and ${b.name} show the same list`);
const titleOf = (d: Device, id: string) => d.todos().get(id)?.title;

let passed = 0, failed = 0;
const check = async (name: string, f: () => Promise<void>) => {
  clock = 0;
  try { await f(); passed++; console.log(`ok - ${name}`); }
  catch (e) { failed++; console.log(`not ok - ${name}\n    ${String((e as Error).message || e).split("\n")[0]}`); }
};
/** The pages' timers do not hold Node open; this does while a call that waits on them runs. */
async function held<T>(p: Promise<T>): Promise<T> { const t = setInterval(() => {}, 50); try { return await p; } finally { clearInterval(t); } }

// ---------- the plain part (core/keptout.ts) ----------
await check("kept changes: copies added once, oldest base kept, never mixed with another account, late copies stay when taken", async () => {
  const r = (id: string, ct: string, at: string | null = null, deleted = false, sent?: string[]) => ({ id, ct, deleted, updated_at: at, ...(sent ? { sent } : {}) });
  const k1 = addKept(undefined, "u1", { a: r("a", "c1", "t1") }, { a: r("a", "b-old", "t0") })!;
  assert.deepEqual(k1.out.a.map((x) => x.ct), ["c1"]);
  const k2 = addKept(k1, "u1", { a: r("a", "c1", "t1", false, ["s1"]), b: r("b", "c2") }, { a: r("a", "b-new", "t5") })!;
  assert.deepEqual(k2.out.a.map((x) => x.ct), ["c1"], "the same sealed copy is kept once");
  assert.deepEqual(k2.out.a[0].sent, ["s1"], "its sends in doubt are joined");
  assert.equal(k2.base.a.ct, "b-old", "the base it was first made on stays");
  const k3 = addKept(k2, "u1", { a: r("a", "c3") }, undefined)!;
  assert.deepEqual(k3.out.a.map((x) => x.ct), ["c1", "c3"], "another copy of the same record is added after");
  assert.deepEqual(Object.keys(addKept(k3, "u2", { z: r("z", "cz") }, undefined)!.out), ["z"], "another account's kept changes are never mixed in");
  assert.equal(readKept(k3, "u2"), null, "and never read as another account's");
  assert.equal(addKept(undefined, "u1", {}, {}), null, "nothing to keep: nothing stored");
  const left = takeKept(k3, "u1", { a: ["c1"], b: ["c2"] })!;
  assert.deepEqual(left.out, { a: [r("a", "c3")] }, "a copy added after the sign in read them stays for the next time");
  assert.equal(takeKept(left, "u1", { a: ["c3"] }), null);
  assert.equal(olderBase(r("a", "x", "t2"), r("a", "y", "t1"))!.ct, "y");
  assert.deepEqual(distinctCopies([r("a", "c1"), r("a", "c1", null, true), r("a", "c1")]).map((x) => x.deleted), [false, true]);
});

// ---------- the vault ----------
const A = await account("11111111-2222-4333-8444-555555555555");
const B = await account("66666666-7777-4888-9999-aaaaaaaaaaaa");
const disk = (d: Device) => d.idb.map("cincee-vault");
/** Any kept changes of `a` on this device, whatever the build calls the key (1.88 attempt: `<login>:kept:outbox`). */
const keptOf = (d: Device, a: Account) => [...disk(d).entries()].filter(([k]) => k.startsWith(`${a.email}:`) && k.endsWith(":kept:outbox")).map(([, v]) => v as { out: Record<string, unknown> });
const onDisk = (d: Device, a: Account, id: string) => {
  const out = disk(d).get(`${a.email}:outbox`) as Record<string, unknown> | undefined;
  return !!(out && id in out) || keptOf(d, a).some((k) => !!k?.out && id in k.out);
};
const copyGone = (d: Device, a: Account) => [`${a.email}:meta`, `${a.email}:rows`, `${a.email}:outbox`].every((k) => !disk(d).has(k));

/** A Mac and a phone on one account, both synced with two shared tasks. */
async function pair() {
  const p = project([A, B]);
  const mac = await device("Mac", "ps", p), phone = await device("phone", "gos", p);
  await mac.open(A); await settle(mac);
  const s1 = await mac.page.addTodo({ title: "Fictional shared one", type: "once", due: null }); step();
  const s2 = await mac.page.addTodo({ title: "Fictional shared two", type: "once", due: null }); step();
  await settle(mac);
  await phone.open(A); await settle(phone);
  assert.ok(phone.todos().has(s1) && phone.todos().has(s2), "the phone has the shared tasks");
  return { p, mac, phone, s1, s2, stop: () => { mac.kill(); phone.kill(); } };
}
/** A second page of the same account on the Mac, on the Mac's device database. */
async function secondPage(p: ReturnType<typeof project>, mac: Device) {
  const other = await device("second page", "ps", p, mac.idb);
  await held(other.open(A)); await settle(other); await settle(mac);
  return other;
}

await check("Sign out and forget online: what is waiting goes up first, then the copy is removed and nothing is kept", async () => {
  const { p, mac, phone, stop } = await pair();
  mac.offline();
  const id = await mac.page.addTodo({ title: "Fictional waiting at sign out", type: "once", due: null }); step();
  await wait(500);
  mac.net.onLine = true;   // back online, no sync has run yet
  await held(mac.v.signOutAndForget());
  assert.ok(p.s.records.has(id), "it went up before the sign out");
  assert.equal(mac.v.vaultStore.get().status, "locked");
  assert.ok(copyGone(mac, A), "the offline copy is removed");
  assert.equal(keptOf(mac, A).length, 0, "nothing left to keep");
  await settle(phone);
  assert.ok(phone.todos().has(id), "the phone has it");
  stop();
});

await check("Astra r5 2a: a second open page's change already on the shared disk survives the first page's Sign out and forget and goes up at A's next sign in", async () => {
  const { p, mac, phone, stop } = await pair();
  const other = await secondPage(p, mac);
  other.offline(); mac.offline();
  const id = await other.page.addTodo({ title: "Fictional second page change", type: "once", due: null }); step();
  await held(wait(500));
  assert.ok(onDisk(mac, A, id), "on the shared disk before Forget");
  assert.equal(mac.v.vaultStore.get().pendingCount, 0, "the first page never held it");
  await held(mac.v.signOutAndForget());
  await held(wait(100));
  assert.ok(copyGone(mac, A), "the offline copy is removed");
  assert.ok(onDisk(mac, A, id), "the change is kept on this device");
  assert.equal(other.v.vaultStore.get().status, "locked", "the second page of that account signs out too");
  assert.ok(copyGone(mac, A), "and never brings the removed copy back");
  assert.equal(p.s.records.has(id), false, "nothing could go up yet");
  other.kill();
  mac.net.onLine = true;
  await held(mac.open(A)); await settle(mac);
  assert.equal(p.s.records.get(id)?.author_id, A.user, "it went up as A at the next sign in");
  assert.equal(keptOf(mac, A).length, 0, "nothing kept once it is in the outbox and sent");
  await settle(phone);
  assert.ok(phone.todos().has(id), "the phone has it");
  stop();
});

await check("Astra r5 2a, worse: the first page saved its own outbox after the second page's change; Forget still keeps both, and the second page's edit and the first page's of the same task merge field by field", async () => {
  const { p, mac, phone, s1, stop } = await pair();
  const other = await secondPage(p, mac);
  other.offline(); mac.offline();
  const x = await other.page.addTodo({ title: "Fictional made on the second page", type: "once", due: null }); step();
  await other.page.setTodoDone(s1, true); step();
  await held(wait(500));
  const y = await mac.page.addTodo({ title: "Fictional made on the first page", type: "once", due: null }); step();
  await mac.page.updateTodo(s1, { title: "Fictional shared one, renamed on the first page" }); step();
  await held(wait(500));
  const out = disk(mac).get(`${A.email}:outbox`) as Record<string, unknown>;
  // Review fix 2 (Astra High 3): each page saves its own entries; the first page's save no longer writes over the second's.
  assert.ok(x in out, "the first page's save keeps the second page's change");
  await held(mac.v.signOutAndForget());
  await held(wait(200));
  assert.equal(other.v.vaultStore.get().status, "locked", "the second page signs out too");
  for (const id of [x, y, s1]) assert.ok(onDisk(mac, A, id), `${id.slice(0, 6)} kept`);
  assert.ok(copyGone(mac, A));
  other.kill();
  mac.net.onLine = true;
  await held(mac.open(A)); await settle(mac);
  for (const id of [x, y]) assert.equal(p.s.records.get(id)?.author_id, A.user, `${id.slice(0, 6)} went up as A`);
  await settle(phone);
  for (const d of [mac, phone]) assert.deepEqual(d.todos().get(s1), { title: "Fictional shared one, renamed on the first page", done: true }, `${d.name}: the first page's rename and the second page's tick`);
  assert.equal(mac.v.vaultStore.get().pendingCount, 0);
  assert.equal(keptOf(mac, A).length, 0);
  stop();
});

await check("Astra r5 2b: a save admitted while the kept copy waits on the disk is kept too, and goes up at A's next sign in", async () => {
  const { p, mac, stop } = await pair();
  mac.offline();
  const one = await mac.page.addTodo({ title: "Fictional first offline entry", type: "once", due: null }); step();
  await wait(500);
  let release: () => void = () => {};
  const slow = new Promise<void>((r) => { release = r; });
  let holding = false;
  mac.idb.hold = (puts) => { if (holding || !puts.some((k) => k.endsWith(":kept:outbox"))) return null; holding = true; return slow; };
  const forget = held(mac.v.signOutAndForget());
  for (let i = 0; i < 400 && !holding; i++) await held(wait(5));
  assert.ok(holding, "the kept copy is on its way to the disk");
  const adding = held(mac.page.addTodo({ title: "Fictional saved while the copy waits", type: "once", due: null }) as Promise<string>);
  await held(wait(50));
  release();
  const two = await adding.catch((e: Error) => e);
  await forget;
  mac.idb.hold = null;
  assert.equal(typeof two, "string", `the late save is taken (${String((two as Error)?.message ?? "")})`);
  assert.ok(onDisk(mac, A, one), "the first is kept");
  assert.ok(onDisk(mac, A, two as string), "the late one is kept");
  assert.ok(copyGone(mac, A), "and the copy stays removed");
  mac.net.onLine = true;
  await held(mac.open(A)); await settle(mac);
  for (const id of [one, two as string]) assert.equal(p.s.records.get(id)?.author_id, A.user, `${id.slice(0, 6)} went up as A`);
  stop();
});

await check("a save still sealing when the vault is forgotten and locked is kept for its own account, never lost", async () => {
  const { p, mac, stop } = await pair();
  mac.offline();
  const gate = mac.sealGate();
  const adding = held(mac.page.addTodo({ title: "Fictional still sealing at Forget", type: "once", due: null }) as Promise<string>).catch((e: Error) => e);
  for (let i = 0; i < 400 && !gate.caught(); i++) await held(wait(5));
  assert.ok(gate.caught(), "the save is sealing");
  const ticking = setInterval(() => { clock += 500; }, 20);   // the fixture clock moves only with the test: let the wait for it run out
  await held(mac.v.signOutAndForget()).finally(() => clearInterval(ticking));
  assert.equal(mac.v.vaultStore.get().status, "locked");
  gate.release();
  const id = await adding;
  assert.equal(typeof id, "string", `the save is taken (${String((id as Error)?.message ?? "")})`);
  await held(wait(50));
  assert.ok(onDisk(mac, A, id as string), "kept for A");
  assert.ok(copyGone(mac, A), "the copy stays removed");
  mac.net.onLine = true;
  await held(mac.open(A)); await settle(mac);
  assert.equal(p.s.records.get(id as string)?.author_id, A.user, "it went up as A at the next sign in");
  stop();
});

await check("account isolation: A's kept changes never reach B (B's sign in, B's own Forget, and a late save of A's while B is open), and go up as A only", async () => {
  const { p, mac, phone, s1, stop } = await pair();
  mac.offline();
  const id = await mac.page.addTodo({ title: "Fictional A made offline before sign out", type: "once", due: null }); step();
  await mac.page.updateTodo(s1, { title: "Fictional A renamed offline before sign out" }); step();
  await wait(500);
  await held(mac.v.signOutAndForget());
  assert.ok(onDisk(mac, A, id) && onDisk(mac, A, s1), "A's waiting changes are kept for A");
  const kept = JSON.stringify(keptOf(mac, A));
  assert.ok(!kept.includes("Fictional"), "ciphertext only");
  // Meanwhile the phone ticks the same task.
  await phone.page.setTodoDone(s1, true); step(); await settle(phone);
  // B signs in on this Mac.
  mac.net.onLine = true;
  await held(mac.open(B)); await settle(mac);
  assert.equal(mac.todos().has(id), false, "B does not see A's change");
  assert.equal(mac.v.vaultStore.get().pendingCount, 0, "nothing of A's in B's queue");
  await held(mac.v.signOutAndForget());
  assert.ok(onDisk(mac, A, id) && onDisk(mac, A, s1), "B's sign out leaves A's kept changes");
  assert.ok(!p.s.log.some((r) => r.user === B.user && [id, s1].some((x) => r.ids?.includes(x))), "nothing of A's went up as B");
  // A signs in again: they go up as A and merge with the phone's tick.
  await held(mac.open(A)); await settle(mac);
  assert.equal(p.s.records.get(id)?.author_id, A.user, "it went up as A");
  assert.equal(keptOf(mac, A).length, 0, "nothing kept once sent");
  assert.equal(mac.v.vaultStore.get().pendingCount, 0);
  await settle(phone);
  for (const d of [mac, phone]) assert.deepEqual(d.todos().get(s1), { title: "Fictional A renamed offline before sign out", done: true }, `${d.name}: A's rename and the phone's tick`);
  // A save of A's still sealing when the Mac switches to B: kept for A, never in B's vault.
  mac.offline();
  const gate = mac.sealGate();
  const late = held(mac.page.addTodo({ title: "Fictional A sealing while B signs in", type: "once", due: null }) as Promise<string>).catch((e: Error) => e);
  for (let i = 0; i < 400 && !gate.caught(); i++) await held(wait(5));
  assert.ok(gate.caught());
  mac.v.lock();
  mac.net.onLine = true;
  const opening = held(mac.open(B));
  await held(wait(20));
  gate.release();
  await opening; await settle(mac);
  const lateId = await late;
  assert.equal(typeof lateId, "string", `A's late save is taken (${String((lateId as Error)?.message ?? "")})`);
  assert.equal(mac.todos().has(lateId as string), false, "B never shows it");
  const bOut = disk(mac).get(`${B.email}:outbox`) as Record<string, unknown> | undefined;
  assert.ok(!bOut || !((lateId as string) in bOut), "never in B's queue");
  assert.ok(onDisk(mac, A, lateId as string), "the late save is kept for A");
  assert.ok(!p.s.log.some((r) => r.user === B.user && r.ids?.includes(lateId as string)), "never went up as B");
  assert.equal(p.s.records.has(lateId as string), false);
  mac.v.lock();
  await held(mac.open(A)); await settle(mac);
  assert.equal(p.s.records.get(lateId as string)?.author_id, A.user, "it went up as A at A's next sign in");
  assert.equal(mac.v.vaultStore.get().pendingCount, 0);
  stop();
});

await check("a server refusal at Sign out and forget keeps the change; it goes up at the next sign in", async () => {
  const { p, mac, stop } = await pair();
  mac.offline();
  const id = await mac.page.addTodo({ title: "Fictional refused at sign out", type: "once", due: null }); step();
  await wait(500);
  p.s.refuse.add(id);
  mac.net.onLine = true;
  await held(mac.v.signOutAndForget());
  assert.equal(p.s.records.has(id), false);
  assert.ok(onDisk(mac, A, id), "kept on this device");
  p.s.refuse.delete(id);
  await held(mac.open(A)); await settle(mac);
  assert.ok(p.s.records.has(id), "it went up at the next sign in");
  stop();
});

await check("the kept changes are written with a strict disk flush, and only one transaction removes the copy", async () => {
  const { mac, stop } = await pair();
  mac.offline();
  await mac.page.addTodo({ title: "Fictional strict", type: "once", due: null }); step();
  await wait(500);
  await held(mac.v.signOutAndForget());
  const k = [...disk(mac).keys()].find((x) => x.startsWith(`${A.email}:`) && x.endsWith(":kept:outbox"));
  assert.ok(k && mac.idb.strict.has(k), "durability strict");
  stop();
});


// ---------- Master 1.89 review fix 2 (Astra High 3, Medium 1) ----------
const outOnDisk = (d: Device, a: Account) => (disk(d).get(`${a.email}:outbox`) ?? {}) as Record<string, { ct: string }>;

await check("Astra fix2 High 3: a second page closed after saving its offline change; the first page's own save keeps it, and Forget then keeps both", async () => {
  const { p, mac, stop } = await pair();
  const other = await secondPage(p, mac);
  other.offline(); mac.offline();
  const x = await other.page.addTodo({ title: "Fictional saved on the closed page", type: "once", due: null }); step();
  await held(wait(500));
  assert.ok(x in outOnDisk(mac, A), "on the shared disk");
  other.kill();   // the page is closed: it can no longer answer anything
  const y = await mac.page.addTodo({ title: "Fictional saved on the open page", type: "once", due: null }); step();
  await held(wait(500));
  assert.ok(x in outOnDisk(mac, A), "the open page's save never removes the closed page's change");
  assert.ok(y in outOnDisk(mac, A));
  await held(mac.v.signOutAndForget());
  assert.ok(onDisk(mac, A, x) && onDisk(mac, A, y), "both kept");
  mac.net.onLine = true;
  await held(mac.open(A)); await settle(mac);
  for (const id of [x, y]) assert.equal(p.s.records.get(id)?.author_id, A.user, `${id.slice(0, 6)} went up as A`);
  assert.equal(mac.v.vaultStore.get().pendingCount, 0);
  stop();
});

await check("Astra fix2 High 3: a page removes only the copy it sent and saw confirmed; the closed page's change stays and goes up at the next unlock", async () => {
  const { p, mac, stop } = await pair();
  const other = await secondPage(p, mac);
  other.offline(); mac.offline();
  const x = await other.page.addTodo({ title: "Fictional saved on the closed page", type: "once", due: null }); step();
  await held(wait(500));
  other.kill();
  const y = await mac.page.addTodo({ title: "Fictional sent by the open page", type: "once", due: null }); step();
  await held(wait(500));
  await mac.online(); await settle(mac);
  assert.equal(p.s.records.get(y)?.author_id, A.user, "the open page's own change went up");
  const out = outOnDisk(mac, A);
  assert.ok(!(y in out), "and its confirmed copy left the stored outbox");
  assert.ok(x in out, "the closed page's change was never removed");
  mac.v.lock();
  await held(mac.open(A)); await settle(mac);
  assert.equal(p.s.records.get(x)?.author_id, A.user, "it went up at the next unlock");
  assert.equal(Object.keys(outOnDisk(mac, A)).length, 0);
  stop();
});

await check("Astra fix2 High 3: both pages changed the same task; the other page's copy is set aside, never overwritten, and merged field by field at the next unlock", async () => {
  const { p, mac, phone, s1, stop } = await pair();
  const other = await secondPage(p, mac);
  other.offline(); mac.offline();
  await other.page.setTodoDone(s1, true); step();
  await held(wait(500));
  other.kill();
  await mac.page.updateTodo(s1, { title: "Fictional renamed on the open page" }); step();
  await held(wait(500));
  assert.ok(keptOf(mac, A).some((k) => s1 in (k.out ?? {})), "the closed page's copy is kept");
  mac.v.lock();
  mac.net.onLine = true;
  await held(mac.open(A)); await settle(mac); await settle(phone);
  for (const d of [mac, phone]) assert.deepEqual(d.todos().get(s1), { title: "Fictional renamed on the open page", done: true }, `${d.name}: the rename and the closed page's tick`);
  assert.equal(mac.v.vaultStore.get().pendingCount, 0);
  stop();
});

await check("Astra fix2 Medium 1: a Forget whose transaction fails leaves the vault open; an edit admitted during it and one made after it both go up", async () => {
  const { p, mac, stop } = await pair();
  mac.offline();
  let release: () => void = () => {};
  const slow = new Promise<void>((r) => { release = r; });
  let caught = false;
  const isForget = (puts: string[]) => puts.some((k) => k === `${A.email}:gen`);
  mac.idb.hold = (puts) => { if (caught || !isForget(puts)) return null; caught = true; return slow; };
  mac.idb.fail = (puts) => isForget(puts);
  const forget = held(mac.v.signOutAndForget()).then(() => null, (e: Error) => e);
  for (let i = 0; i < 400 && !caught; i++) await held(wait(5));
  assert.ok(caught, "Forget's transaction is waiting on the disk");
  const during = held(mac.page.addTodo({ title: "Fictional admitted during the failed Forget", type: "once", due: null }) as Promise<string>).catch((e: Error) => e);
  await held(wait(50));
  release();
  const err = await forget;
  mac.idb.hold = null; mac.idb.fail = null;
  assert.ok(err instanceof Error, "Forget says it did not happen");
  assert.equal(mac.v.vaultStore.get().status, "unlocked", "the vault stays open");
  const a = await during;
  assert.equal(typeof a, "string", `the edit during it is taken (${String((a as Error)?.message ?? "")})`);
  const b = await held(mac.page.addTodo({ title: "Fictional made after the failed Forget", type: "once", due: null }) as Promise<string>); step();
  await held(wait(300));
  assert.ok(disk(mac).has(`${A.email}:meta`), "the offline copy is still there");
  await mac.online(); await settle(mac);
  for (const id of [a as string, b]) assert.equal(p.s.records.get(id)?.author_id, A.user, `${id.slice(0, 6)} went up`);
  assert.equal(mac.v.vaultStore.get().pendingCount, 0, "nothing left waiting");
  assert.equal(keptOf(mac, A).length, 0, "nothing stranded in the kept changes");
  stop();
});

// 1.90 Gate 2 r1 finding 5: several pages can leave distinct sealed copies of one task in the kept changes. The order
// they were kept in is not when they were made: an edit comes back only when it is newer than every deletion kept with
// it, and a deletion Master made by itself (or one from an older build) always stands.
{
  const MIN = 60_000;
  type Kind = "edit" | "sys" | number;   // a number: a person's deletion made that many minutes past BASE
  const cases: { name: string; order: Kind[]; deleted: boolean; tomb?: number | "sys" }[] = [
    { name: "a 10:30 delete, a 10:20 edit, a 10:10 delete kept last", order: [30, "edit", 10], deleted: true, tomb: 30 },
    { name: "the same copies kept the other way round", order: [10, "edit", 30], deleted: true, tomb: 30 },
    { name: "a deletion Master made by itself first, a 10:20 edit, a 10:10 delete kept last", order: ["sys", "edit", 10], deleted: true, tomb: "sys" },
    { name: "a 10:15 delete, a 10:20 edit, a 10:10 delete kept last: the edit is newer than both", order: [15, "edit", 10], deleted: false },
    { name: "the same copies kept the other way round: the edit still comes back", order: [10, "edit", 15], deleted: false },
  ];
  for (const c of cases) {
    await check(`1.90 Gate 2 r1 finding 5: Sign out and forget recovery, ${c.name}`, async () => {
      const { p, mac, phone, s1, stop } = await pair();
      clock += 60 * MIN;   // every copy below was made before now
      const base = p.s.records.get(s1)!;
      const aad = C.aad.record(s1, null);
      const opened = await C.decryptJson<{ kind: string; data: Record<string, unknown> }>(A.vk, base.ct, aad);
      const prev = splitTimes(opened.data);
      const row = async (k: Kind) => {
        if (k === "edit") {
          const next = { ...(prev.data as Record<string, unknown>), title: "Fictional edit made at 10:20" };
          const times = stampEdit(prev, next, BASE + 20 * MIN);
          return { id: s1, workspace_id: null, author_id: A.user, deleted: false, updated_at: base.updated_at, ct: await C.encryptJson(A.vk, { kind: "todo", data: joinTimes(next, times, "kept01") }, aad) };
        }
        const payload = k === "sys" ? { kind: "_deleted", data: null, sys: true } : { kind: "_deleted", data: null, at: BASE + k * MIN, d: "kept01" };
        return { id: s1, workspace_id: null, author_id: A.user, deleted: true, updated_at: base.updated_at, ct: await C.encryptJson(A.vk, payload, aad) };
      };
      const out = [];
      for (const k of c.order) out.push(await row(k));
      mac.v.lock();
      disk(mac).set(`${A.email}:${A.user}:kept:outbox`, { v: 2, userId: A.user, out: { [s1]: out }, base: { [s1]: base } });
      await held(mac.open(A)); await settle(mac); await settle(phone);
      const now = p.s.records.get(s1)!;
      assert.equal(now.deleted, c.deleted, c.deleted ? "the task stays deleted on the server" : "the newer edit brings the task back");
      if (c.deleted) {
        const tomb = await C.decryptJson<{ at?: number; sys?: boolean }>(A.vk, now.ct, aad);
        assert.deepEqual(c.tomb === "sys" ? tomb.sys : tomb.at, c.tomb === "sys" ? true : BASE + (c.tomb as number) * MIN, "the deletion that stands is the one sent");
        for (const d of [mac, phone]) assert.equal(d.todos().has(s1), false, `${d.name}: not in the list`);
      } else {
        for (const d of [mac, phone]) assert.equal(titleOf(d, s1), "Fictional edit made at 10:20", `${d.name}: back with the edit`);
      }
      assert.equal(keptOf(mac, A).length, 0, "every kept copy was taken");
      assert.equal(mac.v.vaultStore.get().pendingCount, 0);
      stop();
    });
  }
}

// ---------- Master 1.91 Gate 2 r1 (review 4): a guarded background write (the suggestions' recorder, PutOptions.drop) ----------
{
  const runsRec = (key: string) => ({ t: "runs", v: 1, mo: "2026-03", at: BASE, r: { [key]: { id: "fixtask", n: "Fictional run " + key, s: BASE - 60_000, f: BASE, m: 1, sp: [[BASE - 60_000, BASE]], by: "t", tk: "t", d: "2026-03-02", wd: 1 } }, b: {} });
  const shown = (d: Device, id: string) => d.v.vaultStore.get().docs.get(id)?.data as { r?: Record<string, unknown> } | undefined;
  const until = async (f: () => boolean) => { for (let i = 0; i < 400 && !f(); i++) await held(wait(5)); };
  /** The page's own Error (another realm: instanceof does not apply). */
  const refused = (x: unknown) => !!x && typeof x === "object" && /Vault changed/.test(String((x as { message?: unknown }).message));

  await check("1.91 r1 review 4: a guarded recorder write still sealing at Sign out and forget is cancelled: never kept, never sent at the next sign in", async () => {
    const { p, mac, stop } = await pair();
    mac.offline();
    const id = crypto.randomUUID();
    const gate = mac.sealGate();
    const saving = held(mac.v.put("ttime", runsRec("late"), { id, ws: null, expectedAccount: A.user, current: () => true, drop: true }) as Promise<string>).catch((e: Error) => e);
    await until(gate.caught);
    assert.ok(gate.caught(), "the write is sealing");
    const ticking = setInterval(() => { clock += 500; }, 20);
    await held(mac.v.signOutAndForget()).finally(() => clearInterval(ticking));
    gate.release();
    const r = await saving;
    assert.ok(refused(r), "the guarded write is refused");
    await held(wait(50));
    assert.equal(onDisk(mac, A, id), false, "nothing of it is kept for later");
    mac.net.onLine = true;
    await held(mac.open(A)); await settle(mac);
    assert.equal(p.s.records.has(id), false, "never sent");
    assert.equal(mac.v.vaultStore.get().docs.has(id), false);
    stop();
  });

  await check("1.91 r1 review 4: a guarded write refused while sealing (the setting turned off) takes back the copy it showed; an ordinary write still goes", async () => {
    const { p, mac, stop } = await pair();
    mac.offline();
    let on = true;
    const guard = { expectedAccount: A.user, current: () => on, drop: true };
    // A record already there, then a guarded change of it that is cancelled on its way: the record shows its earlier copy again.
    const id = crypto.randomUUID();
    await mac.v.put("ttime", runsRec("first"), { id, ws: null, ...guard });
    const before = mac.v.vaultStore.get().docs.get(id);
    const gate = mac.sealGate();
    const saving = held(mac.v.put("ttime", runsRec("cancelled"), { id, ws: null, ...guard }) as Promise<string>).catch((e: Error) => e);
    await until(gate.caught);
    assert.ok(shown(mac, id)?.r?.cancelled, "shown at once (optimistic)");
    on = false;
    gate.release();
    assert.ok(refused(await saving));
    assert.equal(mac.v.vaultStore.get().docs.get(id), before, "the earlier copy is shown again");
    // A record new here: it goes from the screen.
    const id2 = crypto.randomUUID();
    on = true;
    const gate2 = mac.sealGate();
    const saving2 = held(mac.v.put("ttime", runsRec("new"), { id: id2, ws: null, ...guard }) as Promise<string>).catch((e: Error) => e);
    await until(gate2.caught);
    on = false;
    gate2.release();
    assert.ok(refused(await saving2));
    assert.equal(mac.v.vaultStore.get().docs.has(id2), false, "gone from the screen");
    // The next guarded write (the setting on again) builds on what is shown: the cancelled run never comes back.
    on = true;
    await mac.v.put("ttime", { ...runsRec("first"), r: { ...(shown(mac, id)!.r ?? {}), ...runsRec("later").r } }, { id, ws: null, ...guard });
    assert.equal(shown(mac, id)?.r?.cancelled, undefined);
    // An ordinary edit made the same way is not cancelled by any of this.
    const t = await mac.page.addTodo({ title: "Fictional ordinary edit", type: "once", due: null });
    mac.net.onLine = true;
    await settle(mac);
    assert.ok(p.s.records.has(t), "the ordinary edit went up");
    assert.equal(p.s.records.has(id2), false);
    const sent = await C.decryptJson<{ data: { r: Record<string, unknown> } }>(A.vk, p.s.records.get(id)!.ct, C.aad.record(id, null));
    assert.deepEqual(Object.keys(sent.data.r).sort(), ["first", "later"], "the cancelled run never went up");
    stop();
  });

  await check("1.91 r1 review 4: the copy is put back only while the cancelled write still owns it (a later edit of the record stays)", async () => {
    const { mac, stop } = await pair();
    mac.offline();
    let on = true;
    const id = crypto.randomUUID();
    const gate = mac.sealGate();
    const saving = held(mac.v.put("ttime", runsRec("cancelled"), { id, ws: null, expectedAccount: A.user, current: () => on, drop: true }) as Promise<string>).catch((e: Error) => e);
    await until(gate.caught);
    const later = held(mac.v.put("ttime", runsRec("later"), { id, ws: null }) as Promise<string>);   // shown at once, waits its turn
    assert.ok(shown(mac, id)?.r?.later);
    on = false;
    gate.release();
    assert.ok(refused(await saving));
    await later;
    assert.ok(shown(mac, id)?.r?.later, "the later edit is what is shown");
    stop();
  });

  await check("1.91 r1 review 4: a guarded removal refused while sealing puts the record back on the screen", async () => {
    const { mac, stop } = await pair();
    mac.offline();
    let on = true;
    const id = crypto.randomUUID();
    await mac.v.put("ttime", runsRec("kept"), { id, ws: null, expectedAccount: A.user, current: () => on, drop: true });
    const gate = mac.sealGate();
    const removing = held(mac.v.remove(id, A.user, () => on, true) as Promise<void>).catch((e: Error) => e);
    await until(gate.caught);
    assert.equal(mac.v.vaultStore.get().docs.has(id), false, "gone at once (optimistic)");
    on = false;
    gate.release();
    assert.ok(refused(await removing));
    assert.ok(shown(mac, id)?.r?.kept, "back on the screen");
    stop();
  });
}
// ---------- Master 1.91 round 2 review (8): the widget connector follows the vault's own link, not the system's network flag ----------
await check("1.91 r2 (8): a failed download or login closes the widget connector while the system still says online; only a confirming download opens it", async () => {
  const p = project([A]);
  const mac = await device("Mac", "ps", p);
  await mac.open(A); await settle(mac);
  const W = mac.page.widget;
  await held(W.setWidgetConfNow({ on: true, relay: true, local: true }));
  const open = () => W.connectorAccount(), doors = () => { const d = W.widgetDoorState(); return [d.relay, d.local]; };
  assert.equal(open(), A.user, "synced: open");
  assert.deepEqual(doors(), [true, true], "both ways in open");
  // The upstream goes, the Wi-Fi stays: the system still says online.
  p.s.down = true;
  await held(mac.v.sync());
  assert.equal(mac.net.onLine, true);
  assert.equal(open(), null, "the download failed: closed");
  assert.deepEqual(doors(), [false, false], "both ways in closed");
  p.s.down = false;
  assert.equal(open(), null, "the server is back but nothing confirmed the account yet: still closed");
  await held(mac.v.sync());
  assert.equal(open(), A.user, "a download that worked confirms it again");
  // The server stops taking this login (signed out on the server): the next download fails and closes it.
  p.s.tokens.clear();
  await held(mac.v.sync());
  assert.equal(open(), null, "the login failed: closed");
  assert.deepEqual(doors(), [false, false]);
  mac.kill();
});
await check("1.91 r2 (8): back online, the connector waits for a confirming download", async () => {
  const p = project([A]);
  const mac = await device("Mac", "ps", p);
  await mac.open(A); await settle(mac);
  const W = mac.page.widget;
  assert.equal(W.connectorAccount(), A.user);
  mac.offline();
  assert.equal(W.connectorAccount(), null, "offline: closed");
  mac.net.onLine = true;   // the system says online again, no download has run
  assert.equal(W.connectorAccount(), null, "not confirmed yet");
  await held(mac.v.sync());
  assert.equal(W.connectorAccount(), A.user, "confirmed again");
  mac.kill();
});

// ---------- Master 1.91 round 3 review (6): no part of a download that failed may confirm the account ----------
await check("1.91 r3 (6): the account and records come down but the inbox read fails: the connector stays closed until a download with no failure", async () => {
  const p = project([A]);
  p.s.role = "red";   // the developer's account reads the sealed inbox on every download that sees it moved
  const mac = await device("Mac", "ps", p);
  await mac.open(A); await settle(mac);
  assert.equal(mac.v.vaultStore.get().red, true, "the inbox is read on this account");
  const W = mac.page.widget;
  await held(W.setWidgetConfNow({ on: true, relay: true, local: true }));
  p.s.inboxTick++; await held(mac.v.sync());
  assert.equal(W.connectorAccount(), A.user, "a download with no failure: open");
  for (const fault of ["network", "login", "server"] as const) {
    p.s.inboxFault = fault; p.s.inboxTick++;
    await held(mac.v.sync());
    assert.equal(mac.net.onLine, true, "the system still says online");
    assert.equal(W.connectorAccount(), null, `${fault}: closed`);
    const d = W.widgetDoorState();
    assert.deepEqual([d.relay, d.local], [false, false], `${fault}: both ways in closed`);
    if (fault === "network") assert.equal(mac.v.vaultStore.get().syncError, "Offline. Showing your saved copy.", "the existing words");
    p.s.inboxFault = null;
    assert.equal(W.connectorAccount(), null, `${fault}: still closed before the next download`);
    await held(mac.v.sync());   // the inbox is read again (marked for retry) and now works
    assert.equal(W.connectorAccount(), A.user, `${fault}: a download with no failure opens it again`);
  }
  // The first step (the probe) fails for another reason: every step then runs and works, yet nothing is confirmed.
  p.s.probeFault = true;
  await held(mac.v.sync());
  assert.equal(W.connectorAccount(), null, "probe failed: closed");
  p.s.probeFault = false;
  await held(mac.v.sync());
  assert.equal(W.connectorAccount(), A.user);
  mac.kill();
});

// ---------- Master 1.91 closeout (6): a read that fails inside an upload the pull awaits reaches that pull ----------
await check("1.91 closeout (6): the conflict read of an upload inside the inbox step fails on the network: no confirmation, both ways in closed until a later clean pull", async () => {
  const p = project([A]);
  p.s.role = "red";   // the developer's account: the inbox (here a Fireflies item, whose step uploads) is read
  const mac = await device("Mac", "ps", p), phone = await device("phone", "gos", p);
  await mac.open(A); await settle(mac);
  const W = mac.page.widget;
  await held(W.setWidgetConfNow({ on: true, relay: true, local: true }));
  const x = await mac.page.addTodo({ title: "Fictional shared task", type: "once", due: null }); step();
  await settle(mac);
  await phone.open(A); await settle(phone);
  // The phone's edit of the task, held back on the server until the Mac's pull is inside its inbox step.
  const v1 = structuredClone(p.s.records.get(x)!);
  await held(phone.page.updateTodo(x, { title: "Fictional edit from the phone" })); step();
  await settle(phone);
  const v2 = structuredClone(p.s.records.get(x)!);
  p.s.records.set(x, v1);
  p.s.inboxTick++; await held(mac.v.sync());
  assert.equal(W.connectorAccount(), A.user, "a clean pull: open");
  // The next pull: the account and records come down cleanly. As the inbox is read, the phone's edit lands on the server and
  // reading that record starts failing on the network, and the Mac edits the task (on the copy it holds). The inbox's Fireflies
  // item then uploads (its meeting and the Mac's edit); the edit is stopped by the newer copy, and the read that settles it fails.
  p.s.inbox = [{ id: "ff-inbox-1", source: "fireflies", sealed: await C.sealTo(A.keys.public_key as string, { id: "ff-fixture-1", title: "Fictional meeting", date: new Date(BASE).toISOString(), actionItems: "", participants: [] }), created_at: new Date(BASE).toISOString() }];
  p.s.onInbox = () => { p.s.onInbox = null; p.s.records.set(x, v2); p.s.failRead = x; void mac.page.updateTodo(x, { title: "Fictional edit from the Mac" }); };
  p.s.inboxTick++;
  const from = p.s.log.length;
  await held(mac.v.sync());
  assert.ok(p.s.log.slice(from).some((l) => l.status === -1), "the conflict read failed during that pull");
  assert.equal(p.s.inbox.length, 0, "the inbox step ran (its meeting was saved and the item cleared)");
  assert.equal(mac.net.onLine, true, "the system still says online");
  assert.equal(W.connectorAccount(), null, "the failed read reached the pull: not confirmed");
  const d = W.widgetDoorState();
  assert.deepEqual([d.relay, d.local], [false, false], "both ways in closed");
  // The read works again: a later pull with no failure opens it.
  p.s.failRead = null;
  await held(mac.v.sync());
  await held(mac.v.sync());
  assert.equal(W.connectorAccount(), A.user, "a later pull with no failure: open");
  mac.kill(); phone.kill();
});

await check("1.91 closeout (6): an upload fails on the network while the pull waits for its probe: that failure is not erased, the pull confirms nothing", async () => {
  const p = project([A]);
  const mac = await device("Mac", "ps", p);
  await mac.open(A); await settle(mac);
  const W = mac.page.widget;
  await held(W.setWidgetConfNow({ on: true, relay: true, local: true }));
  await held(mac.v.sync());
  assert.equal(W.connectorAccount(), A.user, "a clean pull: open");
  let release = () => {};
  p.s.probeGate = new Promise<void>((r) => { release = r; });
  const syncing = mac.v.sync();   // its probe waits
  await held(wait(100));
  p.s.failWrite = 1;   // an upload that overlaps the pull fails on the network
  await held(mac.page.addTodo({ title: "Fictional task saved meanwhile", type: "once", due: null })); step();
  await held(wait(700));   // past the send's debounce: the upload ran and failed
  assert.equal(p.s.failWrite, 0, "the upload was tried and failed");
  p.s.probeGate = null; release();
  await held(syncing);
  assert.equal(W.connectorAccount(), null, "the overlapping failure counts for that pull");
  await held(mac.v.sync());
  assert.equal(W.connectorAccount(), A.user, "a later pull with no failure: open");
  mac.kill();
});

// ---------- Master 1.91 round 3 review (7): a folded duplicate settings record is removed only as the copy that was checked ----------
await check("1.91 r3 (7): another device revokes a key on the duplicate settings record after it was checked: the removal is dropped, the revocation stays", async () => {
  const p = project([A]);
  const a = await device("Mac A", "ps", p), b = await device("Mac B", "ps", p);
  await a.open(A); await settle(a);
  const KEY_HASH = "ab".repeat(32), OTHER_HASH = "cd".repeat(32);
  const cred = (hash: string, id: string) => ({ id, via: "local", hash, account: A.user, made: BASE, tail: "abcd" });
  const conf = (x: Record<string, unknown> = {}) => ({ on: true, relay: false, local: true, lists: ["main"], fields: ["title"], addInbox: false, markDone: false, room: null, creds: [cred(KEY_HASH, "0000aaaa"), cred(OTHER_HASH, "0000bbbb")], ...x });
  const KEPT = "00000000-0000-4000-8000-000000000001", EXTRA = "ffffffff-ffff-4fff-8fff-ffffffffffff";
  await held(a.v.put("settings", { widgetConn: conf() }, { id: KEPT, ws: null })); step();
  await held(a.v.put("settings", { widgetConn: conf() }, { id: EXTRA, ws: null })); step();
  await settle(a);
  await b.open(A); await settle(b);
  // A folds the two (offline: its removal waits to go up). Both copies allow the key, so the check passes.
  a.offline();
  await held(a.page.widget.setWidgetConfNow({ addInbox: true })); step();
  assert.equal(a.v.vaultStore.get().docs.has(EXTRA), false, "A removed the duplicate here");
  // B, still holding the duplicate, revokes the key on it, and that reaches the server first.
  const extraB = b.v.vaultStore.get().docs.get(EXTRA).data;
  await held(b.v.put("settings", { ...extraB, widgetConn: { ...extraB.widgetConn, creds: [cred(OTHER_HASH, "0000bbbb")], revoked: [{ hash: KEY_HASH, made: BASE }] } }, { id: EXTRA, ws: null })); step();
  await settle(b);
  // A comes back.
  await a.online(); await settle(a);
  const server = p.s.records.get(EXTRA);
  assert.ok(server && !server.deleted, "the duplicate with the revocation is still on the server");
  assert.ok(!a.page.widget.widgetConfNow().creds.some((c: { hash: string }) => c.hash === KEY_HASH), "A: the revoked key is not valid");
  // The next save on A folds the revocation into the kept record, and only then removes the duplicate (as that copy).
  await held(a.page.widget.setWidgetConfNow({ addInbox: false })); step();
  await settle(a);
  const kept = a.v.vaultStore.get().docs.get(KEPT).data.widgetConn;
  assert.ok(kept.revoked.some((r: { hash: string }) => r.hash === KEY_HASH), "the kept record carries the revocation");
  assert.ok(p.s.records.get(EXTRA)?.deleted, "now the duplicate is removed");
  await settle(b);
  assert.ok(!b.page.widget.widgetConfNow().creds.some((c: { hash: string }) => c.hash === KEY_HASH), "B: still revoked");
  a.kill(); b.kill();
});

// ---------- Master 1.91 Gate 2 r2 (review 7): a removal of one version only (remove `seen`) ----------
{
  const month = (key: string, m: number) => ({ t: "month", v: 1, mo: "2026-03", at: BASE, r: { [key]: { n: "Fictional finish " + key, m, e: 0, at: BASE } } });
  const until = async (f: () => boolean) => { for (let i = 0; i < 400 && !f(); i++) await held(wait(5)); };
  const refused = (x: unknown) => !!x && typeof x === "object" && /changed/.test(String((x as { message?: unknown }).message));

  await check("1.91 r2 review 7: a copy that another device changed while its removal was sealing is kept (here and on the server), and shows the new version", async () => {
    const { p, mac, phone, stop } = await pair();
    const id = crypto.randomUUID();
    await mac.v.put("ttime", month("a", 30), { id, ws: null });
    await settle(mac); await settle(phone);
    assert.ok(phone.v.vaultStore.get().docs.has(id), "the phone has the copy")
    const seen = mac.v.vaultStore.get().docs.get(id)!.data;
    // The phone adds a finish to that copy; the Mac's download of it is on its way when the Mac's removal of the copy starts.
    await phone.v.put("ttime", { ...month("a", 30), r: { ...month("a", 30).r, ...month("b", 12).r } }, { id, ws: null });
    await settle(phone);
    const gate = mac.sealGate();
    const pulling = held(mac.v.sync());
    const removing = held(mac.v.remove(id, A.user, () => true, false, seen) as Promise<void>).catch((e: Error) => e);
    await until(gate.caught);
    await held(wait(300));   // the download lands while the removal is sealing
    gate.release();
    await pulling;
    await removing;   // refused at its seal, or admitted and then dropped against the server's version: either way the version stays
    await settle(mac); await settle(phone);
    assert.equal(p.s.records.get(id)?.deleted, false, "never deleted on the server");
    const shown = mac.v.vaultStore.get().docs.get(id)?.data as { r: Record<string, unknown> } | undefined;
    assert.deepEqual(Object.keys(shown?.r ?? {}).sort(), ["a", "b"], "the Mac shows the phone's version");
    stop();
  });

  await check("1.91 r2 review 7: a removal of one version made offline, then another device's version on the server: the removal is dropped at the next sync, also after a restart", async () => {
    const { p, mac, phone, stop } = await pair();
    const id = crypto.randomUUID();
    await mac.v.put("ttime", month("a", 30), { id, ws: null });
    await settle(mac); await settle(phone);
    mac.offline();
    await mac.v.remove(id, A.user, () => true, false, mac.v.vaultStore.get().docs.get(id)!.data);
    assert.equal(mac.v.vaultStore.get().docs.has(id), false, "removed here");
    await held(wait(500));
    await phone.v.put("ttime", { ...month("a", 30), r: { ...month("a", 30).r, ...month("b", 12).r } }, { id, ws: null });
    await settle(phone);
    // A restart of the Mac in between: the removal waits on its disk, its "one version" mark read again from its sealed copy.
    mac.kill();
    const again = await device("Mac again", "ps", p, mac.idb);
    await held(again.open(A)); await settle(again);
    assert.equal(p.s.records.get(id)?.deleted, false, "never deleted on the server");
    assert.deepEqual(Object.keys((again.v.vaultStore.get().docs.get(id)?.data as { r: object } | undefined)?.r ?? {}).sort(), ["a", "b"]);
    again.kill(); phone.kill(); void stop;
  });

  await check("1.91 r2 review 7: an unchanged copy is removed as before (and a version already changed here is never removed)", async () => {
    const { p, mac, stop } = await pair();
    const id = crypto.randomUUID(), id2 = crypto.randomUUID();
    await mac.v.put("ttime", month("a", 30), { id, ws: null });
    await mac.v.put("ttime", month("c", 5), { id: id2, ws: null });
    await settle(mac);
    await mac.v.remove(id, A.user, () => true, false, mac.v.vaultStore.get().docs.get(id)!.data);
    const old = mac.v.vaultStore.get().docs.get(id2)!.data;
    await mac.v.put("ttime", month("d", 9), { id: id2, ws: null });
    assert.ok(refused(await mac.v.remove(id2, A.user, () => true, false, old).catch((e: Error) => e)));
    await settle(mac);
    assert.equal(p.s.records.get(id)?.deleted, true);
    assert.equal(p.s.records.get(id2)?.deleted, false);
    stop();
  });
}

// ---------- Master 1.91 retest 2 (item 5): the correction mark's save never lets a stale live copy over a newer one ----------
await check("1.91 retest2 item 5: while the correction mark is saved, another device's newer live record arrives through the real pull; the late span is taken in once and that record's interval survives (here, on the server, after a restart)", async () => {
  const { p, mac, phone, stop } = await pair();
  if (typeof mac.page.recoverTime !== "function") throw new Error("this build has no Time spent recovery");
  // Time spent is switched on for this device only at the recovery below (until then nothing of it runs on either device).
  const MIN = 60_000, t1 = BASE - 2 * 3_600_000, liveId = TE.teRecId(A.user, "live"), mo = "2026-03", key = TE.doneKey("aaaa1111-0000-4000-8000-00000000a001", t1);
  const id = "aaaa1111-0000-4000-8000-00000000a001";
  // A finish of 30 minutes that another device has already corrected (the month holds rc and the late span's start), and the late
  // span itself still on this device's live record.
  const own = TE.consumeFinish(TE.stopClock(TE.startClock(TE.emptyLive(), id, "Fictional report", t1 - 30 * MIN)!, id, t1)!, id, t1, []);
  const late: [number, number] = [t1 - 25 * MIN, t1 - 15 * MIN];
  const live = TE.mergeLive(own, { ...TE.emptyLive(t1), run: { [id]: { n: "Fictional report", sp: [late] } } });
  assert.deepEqual(TE.lateSpans(live, id), [late]);
  const fin = own.fin![id];
  await mac.v.put("todo", { title: "Fictional report", type: "daily", done: true, doneAt: new Date(t1).toISOString(), order: 0 }, { id, ws: null });
  await mac.v.put("ttime", TE.putDone(null, mo, key, { n: "Fictional report", m: 30, e: 0, at: t1, w: fin.w, c: 0, ss: [t1 - 30 * MIN, late[0]], rc: 1 }), { id: TE.teRecId(A.user, mo), ws: null });
  await mac.v.put("ttime", live, { id: liveId, ws: null });
  await settle(mac); await settle(phone);
  // The other device's newer live record: another task's stopped interval, uploaded.
  const b2: [number, number] = [BASE - 50 * MIN, BASE - 30 * MIN];
  const onPhone = phone.v.vaultStore.get().docs.get(liveId)!.data;
  await phone.v.put("ttime", TE.mergeLive(TE.cleanLive(onPhone), { ...TE.emptyLive(BASE), run: { b2: { n: "Fictional other", sp: [b2] } } }), { id: liveId, ws: null });
  await settle(phone);
  // This device's recovery: the correction mark's save is held while the pull downloads that record.
  mac.page.setFeatureContext("red", { "time-estimates": true });
  const gate = mac.sealGate();
  const rec = held(mac.page.recoverTime() as Promise<void>);
  for (let i = 0; i < 400 && !gate.caught(); i++) await held(wait(5));
  assert.ok(gate.caught(), "the mark's save is sealing");
  await held(Promise.race([mac.v.sync(), wait(3000)]));
  assert.ok(TE.cleanLive(mac.v.vaultStore.get().docs.get(liveId)!.data).run.b2, "the pull published the newer record here");
  gate.release();
  await rec; await held(mac.page.timeIdle()); await settle(mac); await settle(phone);
  // The app opened again on this device.
  mac.kill();
  const again = await device("Mac again", "ps", p, mac.idb);
  again.page.setFeatureContext("red", { "time-estimates": true });
  await held(again.open(A)); await settle(again);
  const after = TE.cleanLive(again.v.vaultStore.get().docs.get(liveId)!.data);
  assert.equal(JSON.stringify(after.run.b2?.sp), JSON.stringify([b2]), "the other device's interval survives");   // (the page's own arrays: compared as data)
  assert.equal(TE.lateSpans(after, id).length, 0, "the late span is taken in");
  assert.equal(after.run[id], undefined);
  assert.ok(after.fin?.[id]?.sp.some(([s0]) => s0 === late[0]), "once, into that finish");
  const fixDoc = [...again.v.vaultStore.get().docs.values()].find((d: any) => d.kind === "ttime" && d.data?.t === "fix") as any;
  assert.ok(fixDoc && TE.cleanTFix(fixDoc.data)!.r[key], "the correction mark survives");
  const sent = await C.decryptJson<{ data: unknown }>(A.vk, p.s.records.get(liveId)!.ct, C.aad.record(liveId, null));
  assert.ok(TE.cleanLive(sent.data).run.b2, "and on the server");
  again.kill(); phone.kill(); void stop;
});

console.log(`keep-forget: ${passed} passed, ${failed} failed`);
if (failed) process.exit(1);
process.exit(0);
