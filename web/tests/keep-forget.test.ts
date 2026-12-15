// PS 1.89 keep189 (the developer: Sign out and forget never loses a change): every change not yet on the server when the person
// chooses Sign out and forget is kept on this device, sealed, for that account only, and goes up at that same account's
// next sign in, merged through the per field change times. Gate 2 review (1.88, Astra r5 finding 2) found two ways the
// 1.88 attempt still lost one: a second open page of the same account sharing the device database (its saved change was
// erased with the copy), and a save admitted after the kept copy was taken (written while that copy waited on the disk).
// These checks run those scenarios and the account isolation around them.
// Two simulated devices, a Mac (the PS build, one or two pages on ONE device database) and a phone (the PS GOS build),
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

const here = new URL("..", import.meta.url).pathname;
const root = process.env.KEEP_ROOT ? process.env.KEEP_ROOT.replace(/\/?$/, "/") : here;
const KEY = "sb_publishable_fictional_keep_fixture_key";
const BASE = Date.parse("2026-03-02T09:00:00.000Z");

async function bundle(tree: string, mode: "ps" | "gos") {
  const { outputFiles } = await build({ absWorkingDir: tree, nodePaths: [here + "node_modules"], stdin: { resolveDir: tree, contents: `
    export * as vault from "./src/core/vault";
    export { addTodo, updateTodo, setTodoDone, deleteTodo } from "./src/core/actions";
  ` }, bundle: true, format: "cjs", platform: "browser", write: false, logLevel: "silent", jsx: "automatic",
    loader: { ".css": "empty", ".png": "empty", ".svg": "empty", ".webp": "empty", ".mp3": "empty", ".wav": "empty" },
    define: { "process.env.NODE_ENV": '"production"', "import.meta.env": JSON.stringify({ MODE: mode, DEV: false, BASE_URL: "/client/", VITE_SUPABASE_URL: RED_PROJECT_URL, VITE_SUPABASE_KEY: KEY }),
      __PS_VERSION__: JSON.stringify({ name: "V1.89", build: "fixture" }),
      __PS_BUILD__: JSON.stringify({ flavour: null, core: null, profile: null, features: JSON.parse(readFileSync(tree + (existsSync(tree + "core-root/features.json") ? "core-root/features.json" : "../features.json"), "utf8")).features, own: null }),
      __PS_WHATSNEW__: '""', __WEB_SRC__: '""', __WEB_BUILT__: '""' },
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
  const s = { records: new Map<string, Rec>(), tokens: new Map<string, string>(), tick: 0, refuse: new Set<string>(),
    log: [] as { path: string; method: string; user: string | null; status: number; ids?: string[] }[] };
  const json = (status: number, body: unknown) => new Response(status === 204 ? null : JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
  const b64u = (o: unknown) => Buffer.from(JSON.stringify(o)).toString("base64url");
  // PS 1.89 syncmerge: the server's clock runs with the devices' (it was an hour ahead and a second a write, which the
  // change times would read as every device's clock being wrong). One millisecond a write keeps the order.
  const stamp = () => new Date(BASE + clock + ++s.tick).toISOString();
  function fetchFor(net: { onLine: boolean }) {
    return async (input: string | URL, init: RequestInit = {}): Promise<Response> => {
      if (!net.onLine) throw new TypeError("Load failed");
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
      const table = path.slice("/rest/v1/".length);
      if (!user) return done(json(401, { code: "42501", details: null, hint: null, message: `permission denied for table ${table}` }));
      const single = (h.get("Accept") || "").includes("vnd.pgrst.object");
      const out = (rows: unknown[], ids?: string[]) => done(single ? (rows.length ? json(200, rows[0]) : json(406, { code: "PGRST116", message: "no rows" })) : json(200, rows), ids);
      const inIds = () => (url.searchParams.get("id") || "").replace(/^in\.\(|\)$/g, "").split(",").map((x) => x.replace(/^"|"$/g, "")).filter(Boolean);
      const mine = () => [...s.records.values()].filter((r) => r.author_id === user).sort((a, b) => a.updated_at.localeCompare(b.updated_at) || a.id.localeCompare(b.id));
      if (table === "rpc/vault_probe") { const l = mine(); const r = l.length ? l[l.length - 1].updated_at : null; return done(json(200, { r, rfp: `${l.length}:${l.map((x) => x.updated_at).join("").length}:${r}`, i: "0", k: "0" })); }
      if (table === "rpc/vault_role") return done(json(200, "owner"));   // an owner who is not the developer: no Realtime channel
      if (table.startsWith("rpc/")) return done(json(200, null));
      if (table === "user_keys") { const k = accounts.find((a) => a.user === user)!.keys; return out(method === "GET" ? [k] : []); }
      if (table !== "records") return out([]);
      // PostgREST: an update with filters (PS 1.89 review 2 High 1, core/vault.ts flush: a copy is replaced only while the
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


// ---------- PS 1.89 review fix 2 (Astra High 3, Medium 1) ----------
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
// it, and a deletion PS made by itself (or one from an older build) always stands.
{
  const MIN = 60_000;
  type Kind = "edit" | "sys" | number;   // a number: a person's deletion made that many minutes past BASE
  const cases: { name: string; order: Kind[]; deleted: boolean; tomb?: number | "sys" }[] = [
    { name: "a 10:30 delete, a 10:20 edit, a 10:10 delete kept last", order: [30, "edit", 10], deleted: true, tomb: 30 },
    { name: "the same copies kept the other way round", order: [10, "edit", 30], deleted: true, tomb: 30 },
    { name: "a deletion PS made by itself first, a 10:20 edit, a 10:10 delete kept last", order: ["sys", "edit", 10], deleted: true, tomb: "sys" },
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

console.log(`keep-forget: ${passed} passed, ${failed} failed`);
if (failed) process.exit(1);
process.exit(0);
