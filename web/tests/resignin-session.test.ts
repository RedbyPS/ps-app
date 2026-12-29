// Master 1.88 Gate 2 r2 (Astra 4): a request belongs to the unlock it was sent in.
//  4. A request sent with the publishable key alone and refused (no login yet, cal401) is sent again with a login only
//     while the same unlock is open and only with that account's own login: account A's slow refused upload is never
//     replayed with account B's login after B opens. The ordinary case (A gets its login back) still retries as A.
// Real vault and REAL supabase-js, in the Master (Mac) build. One Mac (one IndexedDB), one fictional
// project with two fictional owner accounts; only fetch is fictional (a small PostgREST and auth server that answers the
// publishable key alone with 401 42501, as the developer's project does). FICTIONAL data only. Silent: no audio, no browser,
// nothing left running.
// Run: node --experimental-strip-types tests/resignin-session.test.ts
// SESSION_ROOT=<another web tree> runs it against that tree (the 1.88 tip before this fix fails).
import assert from "node:assert/strict";
import { build } from "esbuild";
import { existsSync, readFileSync } from "node:fs";
import { createRequire } from "node:module";
import vm from "node:vm";
import * as C from "../src/core/crypto.ts";
import { RED_PROJECT_URL } from "../src/core/project.ts";

const slash = (p: string) => p.replace(/\/?$/, "/");
const here = new URL("..", import.meta.url).pathname;
const root = process.env.SESSION_ROOT ? slash(process.env.SESSION_ROOT) : here;
const KEY = "sb_publishable_fictional_session_fixture_key";
const pass = "fixture only, opens no account";
const at = "2026-01-01T00:00:00.000Z";
const A = "aaaaaaaa-1111-4222-8333-444444444444", B = "bbbbbbbb-5555-4666-8777-888888888888";

const { outputFiles } = await build({ absWorkingDir: root, nodePaths: [here + "node_modules"], stdin: { resolveDir: root, contents: `
  export * as vault from "./src/core/vault";
` }, bundle: true, format: "cjs", platform: "browser", write: false, logLevel: "silent", jsx: "automatic",
  loader: { ".css": "empty", ".png": "empty", ".svg": "empty", ".webp": "empty", ".mp3": "empty", ".wav": "empty" },
  define: { "process.env.NODE_ENV": '"production"', "import.meta.env": JSON.stringify({ MODE: "ps", DEV: false, BASE_URL: "/client/", VITE_SUPABASE_URL: RED_PROJECT_URL, VITE_SUPABASE_KEY: KEY }),
    __MASTER_VERSION__: JSON.stringify({ name: "V1.88", build: "fixture" }),
    __MASTER_BUILD__: JSON.stringify({ flavour: null, core: null, profile: null, features: JSON.parse(readFileSync(root + (existsSync(root + "core-root/features.json") ? "core-root/features.json" : "../features.json"), "utf8")).features, own: null }),
    __MASTER_WHATSNEW__: '""', __WEB_SRC__: '""', __WEB_BUILT__: '""' },
});
const code = new vm.Script(outputFiles[0].text, { filename: "session-V1.88.cjs" });

const wait = (ms = 0) => new Promise<void>((done) => setTimeout(done, ms));
const b64u = (o: unknown) => Buffer.from(JSON.stringify(o)).toString("base64url");
const until = async (f: () => boolean, ms = 4000) => { for (let i = 0; i < ms / 5 && !f(); i++) await wait(5); return f(); };

/** This Mac's IndexedDB. `hold`: may keep a write transaction from completing (it is on disk, the page waits). */
function database() {
  const stores = new Map<string, Map<string, unknown>>();
  const map = (name: string) => { if (!stores.has(name)) stores.set(name, new Map()); return stores.get(name)!; };
  const db = { map, hold: null as null | ((keys: string[], m: Map<string, unknown>) => Promise<void> | null), open(name: string) {
    const m = map(name);
    const request = { onsuccess: () => {}, onupgradeneeded: null, result: { close() {}, objectStoreNames: { contains: () => true }, createObjectStore() {}, transaction() {
      const puts: string[] = [];
      const tx = { oncomplete: () => {}, onerror: () => {}, objectStore: () => ({
        get(key: string) { const q = { onsuccess: () => {}, result: structuredClone(m.get(key)) }; queueMicrotask(() => q.onsuccess()); return q; },
        put(value: unknown, key: string) { m.set(key, structuredClone(value)); puts.push(key); return {}; },
        delete(key: string) { m.delete(key); },
      }) };
      queueMicrotask(() => { const h = db.hold?.(puts, m) ?? null; if (h) void h.then(() => tx.oncomplete()); else tx.oncomplete(); });
      return tx;
    } } };
    queueMicrotask(() => request.onsuccess());
    return request;
  } };
  return db;
}

interface Person { user: string; login: string; authPassword: string; raw: string; vk: CryptoKey; keys: Record<string, unknown> }
async function person(user: string): Promise<Person> {
  const login = await C.loginEmail(user);
  const { authPassword, kek } = await C.deriveFromPassphrase(pass, user, undefined, true);
  const raw = C.b64url(new Uint8Array(await crypto.subtle.exportKey("raw", kek)));
  const vk = await C.newAesKey();
  const kp = await C.newInboxKeypair();
  const keys = { user_id: user, wrapped_vk: await C.wrapKey(kek, vk, C.aad.vk), wrapped_vk_prev: null, public_key: kp.publicKey, wrapped_private_key: await C.encryptBytes(vk, kp.privatePkcs8, C.aad.priv) };
  return { user, login, authPassword, raw, vk, keys };
}

/** One fictional project with several owners (records are each owner's own: author_id). The publishable key alone gets 401
 *  with 42501. `gate`: may hold a request's answer (it was handled; the answer is on its way). */
function fakeServer(net: { onLine: boolean }, people: Person[]) {
  const s = { up: true, authUp: true, signIns: 0, tokens: new Map<string, string>(), records: new Map<string, Record<string, unknown>>(),
    gate: null as null | ((r: { path: string; query: string; method: string; user: string | null; body: string }) => Promise<void> | null),
    refuse: null as null | ((user: string) => boolean),   // Gate 2 r8 (Astra 3): a signed in upload refused (42501, eg row security)
    log: [] as { path: string; query: string; method: string; user: string | null; status: number; body: string }[] };
  const byLogin = new Map(people.map((p) => [p.login, p]));
  const json = (status: number, body: unknown) => new Response(status === 204 ? null : JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
  async function fetch(input: string | URL, init: RequestInit = {}): Promise<Response> {
    const url = new URL(String(input));
    const method = (init.method || "GET").toUpperCase();
    if (!s.up || !net.onLine) throw new TypeError("Load failed");
    const h = new Headers(init.headers);
    const user = s.tokens.get((h.get("Authorization") || "").replace(/^Bearer /, "")) ?? null;
    const path = url.pathname, body = method === "POST" || method === "PATCH" ? String(init.body || "") : "";
    const done = async (r: Response) => {
      const entry = { path, query: url.search, method, user, status: r.status, body };
      s.log.push(entry);
      const g = s.gate?.(entry) ?? null;
      if (g) await g;
      return r;
    };
    if (path === "/auth/v1/token") {
      if (!s.authUp) throw new TypeError("Load failed");
      s.signIns++;
      const b = JSON.parse(String(init.body || "{}"));
      const p = byLogin.get(b.email);
      if (!p || b.password !== p.authPassword) return done(json(400, { code: "invalid_credentials", error_code: "invalid_credentials", msg: "Invalid login credentials" }));
      const exp = Math.floor(Date.now() / 1000) + 3600;
      const token = `${b64u({ alg: "HS256", typ: "JWT" })}.${b64u({ sub: p.user, role: "authenticated", aud: "authenticated", exp, iat: exp - 3600, n: s.signIns })}.c2ln`;
      s.tokens.set(token, p.user);
      return done(json(200, { access_token: token, token_type: "bearer", expires_in: 3600, expires_at: exp, refresh_token: "fixture-refresh-" + s.signIns,
        user: { id: p.user, aud: "authenticated", role: "authenticated", email: b.email, app_metadata: {}, user_metadata: {}, created_at: at } }));
    }
    if (path.startsWith("/auth/v1/")) return done(json(204, null));
    if (path.startsWith("/functions/v1/")) return done(user ? json(200, { ok: true }) : json(401, { msg: "unauthorized" }));
    if (!path.startsWith("/rest/v1/")) return done(json(404, {}));
    const table = path.slice("/rest/v1/".length);
    if (!user) return done(json(401, { code: "42501", details: null, hint: null, message: `permission denied for ${table.startsWith("rpc/") ? "function " + table.slice(4) : "table " + table}` }));
    const single = (h.get("Accept") || "").includes("vnd.pgrst.object");
    const out = (rows: unknown[]) => done(single ? (rows.length ? json(200, rows[0]) : json(406, { code: "PGRST116", message: "no rows" })) : json(200, rows));
    const ids = () => (url.searchParams.get("id") || "").replace(/^in\.\(|\)$/g, "").split(",").map((x) => x.replace(/^"|"$/g, "")).filter(Boolean);
    const mine = () => [...s.records.values()].filter((r) => r.author_id === user);
    if (table === "rpc/vault_probe") return done(json(200, { r: String(mine().length), rfp: String(mine().length), i: "0", k: "0" }));
    if (table === "rpc/vault_role") return done(json(200, "owner"));
    if (table.startsWith("rpc/")) return done(json(200, null));
    if (table === "user_keys") { const p = people.find((x) => x.user === user); return out(method === "GET" && p ? [p.keys] : []); }
    if (table === "records") {
      if ((method === "POST" || method === "PATCH") && s.refuse?.(user)) return done(json(403, { code: "42501", details: null, hint: null, message: "new row violates row-level security policy for table \"records\"" }));
      // PostgREST: an update with filters (Master 1.89 review 2 High 1, core/vault.ts flush): only a row matching every filter changes.
      if (method === "PATCH") {
        const id = (url.searchParams.get("id") || "").replace(/^eq\./, ""), at = (url.searchParams.get("updated_at") || "").replace(/^eq\./, "");
        const b = JSON.parse(String(init.body)) as Record<string, unknown>;
        const old = s.records.get(id);
        if (!old || old.author_id !== user || (at && old.updated_at !== at)) return out([]);
        const row = { ...old, ct: b.ct, deleted: b.deleted, updated_at: new Date(Date.now() + s.records.size).toISOString() };
        s.records.set(id, row);
        const { ct: _ct, ...shown } = row;
        return out([shown]);
      }
      if (method === "POST") {
        const skip = (h.get("Prefer") || "").includes("resolution=ignore-duplicates");
        const list = JSON.parse(String(init.body)) as Record<string, unknown>[];
        const back = list.filter((r) => !(skip && s.records.has(String(r.id)))).map((r) => { const row = { ...r, author_id: user, updated_at: new Date(Date.now() + s.records.size).toISOString() }; s.records.set(String(r.id), row); return row; });
        return out(back.map(({ ct: _ct, ...r }) => r));
      }
      const want = url.searchParams.get("id") ? ids() : null;
      const all = mine().filter((r) => !want || want.includes(String(r.id)));
      if (!want && Number(url.searchParams.get("offset") || 0) > 0) return out([]);
      return out(url.searchParams.get("select") === "id" ? all.map((r) => ({ id: r.id })) : all);
    }
    return out([]);
  }
  return { s, fetch };
}

/** This Mac: one IndexedDB and web storage for every page, the two people, one server. */
async function mac() {
  const people = [await person(A), await person(B)];
  const idb = database();
  const net = { onLine: true, userAgent: "Macintosh", language: "en-GB" };
  const server = fakeServer(net, people);
  const values = new Map<string, string>();
  const storage = { getItem: (k: string) => values.get(k) ?? null, setItem: (k: string, v: string) => values.set(k, v), removeItem: (k: string) => values.delete(k), key: () => null, length: 0, clear: () => values.clear() };
  return { a: people[0], b: people[1], idb, net, server, srv: server.s, storage };
}
type Mac = Awaited<ReturnType<typeof mac>>;
/** A page of Master on that Mac. */
function open(m: Mac) {
  const ev = new EventTarget();
  const el = () => ({ style: {}, classList: { add() {}, remove() {}, contains: () => false, toggle() {} }, dataset: {}, setAttribute() {}, appendChild() {}, remove() {}, addEventListener() {}, click() {} });
  const doc = Object.assign(new EventTarget(), { visibilityState: "visible", hidden: false, querySelector: () => null, querySelectorAll: () => [], createElement: el, head: el(), body: el(), documentElement: el() });
  const module = { exports: {} as Record<string, any> };
  const timers = new Set<ReturnType<typeof setTimeout>>();
  class NoSocket { static CONNECTING = 0; static OPEN = 1; static CLOSING = 2; static CLOSED = 3; readyState = 0; binaryType = "arraybuffer"; onopen = null; onclose = null; onerror = null; onmessage = null; send() {} close() { this.readyState = 3; } addEventListener() {} removeEventListener() {} }
  const quiet = { ...console, log() {}, info() {}, warn() {}, error() {} };
  const context = vm.createContext({ module, exports: module.exports, require: createRequire(import.meta.url), console: quiet,
    URL, URLSearchParams, TextEncoder, TextDecoder, ArrayBuffer, Uint8Array, Event, EventTarget, CustomEvent: Event, structuredClone, crypto, atob, btoa, performance, Date,
    Headers, Request, Response, AbortController, AbortSignal, Blob, FormData, ReadableStream, WebSocket: NoSocket, queueMicrotask,
    navigator: m.net, indexedDB: m.idb, localStorage: m.storage, sessionStorage: m.storage, location: new URL("ps://app/client/"), document: doc,
    webkit: { messageHandlers: {} },
    setTimeout: (f: () => void, ms: number) => { const t = setTimeout(f, ms); timers.add(t); return t.unref(); }, clearTimeout,
    setInterval: () => 0, clearInterval: () => {}, requestAnimationFrame: () => 0, cancelAnimationFrame: () => {},
    addEventListener: ev.addEventListener.bind(ev), removeEventListener: ev.removeEventListener.bind(ev), dispatchEvent: ev.dispatchEvent.bind(ev),
    matchMedia: () => ({ matches: false, addEventListener() {}, removeEventListener() {} }),
    fetch: m.server.fetch,
  });
  context.window = context; context.globalThis = context; context.self = context;
  code.runInContext(context);
  const page = module.exports;
  return { page, v: page.vault, stop: () => timers.forEach(clearTimeout) };
}
type Page = ReturnType<typeof open>;
const keepAlive = setInterval(() => {}, 1000);   // the pages' own timers never keep this process alive (open: unref)
let passed = 0, failed = 0;
const check = async (name: string, f: () => Promise<void>) => {
  try { await f(); passed++; console.log(`ok - ${name}`); }
  catch (e) { failed++; console.log(`not ok - ${name}\n    ${String((e as Error).message || e).split("\n")[0]}`); }
};

/** A opens from its saved copy while the server's sign in cannot be reached (cal401): it has no login. */
async function anonymousA(m: Mac, p: Page) {
  m.idb.map("cincee-vault").set(`${m.a.login}:meta`, { login: m.a.login, userId: A, role: "owner", primary: true, red: false, keys: m.a.keys, wsKeys: [], cursor: at, lastSync: at });
  m.idb.map("cincee-vault").set(`${m.a.login}:rows`, {});
  m.srv.authUp = false;
  await p.v.unlockRemembered(A, m.a.authPassword, m.a.raw);
  assert.equal(p.v.vaultStore.get().userId, A);
  await wait(300);
}
const refusedUpload = (x: { method: string; path: string; user: string | null; status: number }) => x.method === "POST" && x.path.endsWith("/records") && x.user === null;

await check("4: A's slow refused upload (no login) lands after B opened: it is not sent again with B's login", async () => {
  const m = await mac();
  const p = open(m);
  await anonymousA(m, p);
  let release: () => void = () => {};
  const held = new Promise<void>((r) => { release = r; });
  let caught = false;
  m.srv.gate = (x) => { if (caught || !refusedUpload(x)) return null; caught = true; return held; };
  const id = await p.v.put("todo", { title: "Fictional task of A, saved with no login", due: null, type: "once" }, { ws: null });
  assert.ok(await until(() => caught), "A's upload went out with the publishable key alone");
  m.srv.authUp = true;
  await p.v.unlockRemembered(B, m.b.authPassword, m.b.raw);   // A locks, B signs in
  assert.equal(p.v.vaultStore.get().userId, B);
  release();   // only now does A's refusal arrive
  await wait(800);
  assert.ok(!m.srv.log.some((x) => x.method === "POST" && x.path.endsWith("/records") && x.user === B && x.body.includes(id)), "A's upload was sent again with B's login");
  assert.ok(!m.srv.records.has(id), "A's record is on the server (as B's)");
  p.stop();
});

await check("4: the ordinary case still works: A's refused upload is sent again with A's own login once A has it", async () => {
  const m = await mac();
  const p = open(m);
  await anonymousA(m, p);
  let release: () => void = () => {};
  const held = new Promise<void>((r) => { release = r; });
  let caught = false;
  m.srv.gate = (x) => { if (caught || !refusedUpload(x)) return null; caught = true; return held; };
  const id = await p.v.put("todo", { title: "Fictional task of A, saved with no login", due: null, type: "once" }, { ws: null });
  assert.ok(await until(() => caught), "A's upload went out with the publishable key alone");
  m.srv.authUp = true;
  // The sign in again waits 30 s after a failed one (cal401): let it be due now, as it is half a minute later.
  const realNow = Date.now; Date.now = () => realNow() + 31_000;
  try {
    release();
    assert.ok(await until(() => m.srv.records.get(id)?.author_id === A, 4000), "sent again with A's login");
  } finally { Date.now = realNow; }
  p.stop();
});

// ---------- Gate 2 r8 (Astra 3): an old unlock's late per row refusal never holds the row in the new unlock ----------
await check("r8 3: a refusal answered for the previous unlock of the same account does not hold the edit made after reopening", async () => {
  const m = await mac();
  const p = open(m);
  await p.v.unlockRemembered(A, m.a.authPassword, m.a.raw);   // A signs in (the server is up)
  assert.equal(p.v.vaultStore.get().userId, A);
  await wait(300);
  // The server refuses A's signed in uploads (42501) for now. The per row refusal's own session lookup (ownLogin) waits.
  m.srv.refuse = (u) => u === A;
  let refusals = 0, pauseNext = false, paused = false;
  let release: () => void = () => {};
  const lookup = new Promise<void>((r) => { release = r; });
  m.srv.gate = (x) => { if (x.method === "POST" && x.path.endsWith("/records") && x.user === A && m.srv.refuse?.(A) && ++refusals === 2) pauseNext = true; return null; };
  const auth = p.v.sb.auth, getSession = auth.getSession.bind(auth);
  auth.getSession = async () => { if (pauseNext) { pauseNext = false; paused = true; await lookup; } return getSession(); };
  const id = await p.v.put("todo", { title: "Fictional task, first words", due: null, type: "once" }, { ws: null });
  assert.ok(await until(() => paused), "the row's own refusal reached its session lookup");
  // The same account opens again (a new unlock), and the server accepts writes again.
  m.srv.refuse = null;
  p.v.lock();
  await p.v.unlockRemembered(A, m.a.authPassword, m.a.raw);
  assert.equal(p.v.vaultStore.get().userId, A);
  await wait(500);
  release();   // only now does the old unlock's lookup answer
  await wait(300);
  const before = m.srv.log.length;
  await p.v.put("todo", { title: "Fictional task, edited after reopening", due: null, type: "once" }, { id, ws: null });
  await wait(800);
  // Master 1.89 review 2 High 1: a record the server has goes up as a conditional update, its id in the address.
  const sent = m.srv.log.slice(before).filter((x) => x.path.endsWith("/records") && x.user === A && ((x.method === "POST" && x.body.includes(id)) || (x.method === "PATCH" && x.query.includes(id))));
  assert.ok(sent.length > 0, "the edit made in the new unlock was not uploaded (held by the old unlock's refusal)");
  assert.equal(p.v.vaultStore.get().pendingCount, 0, "a row still waits in the outbox");
  assert.equal(p.v.vaultStore.get().syncError, null, "the old unlock's refusal is shown in the new unlock");
  p.stop();
});

clearInterval(keepAlive);
console.log(`resignin-session: ${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
