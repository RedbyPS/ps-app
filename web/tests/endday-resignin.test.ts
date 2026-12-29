// Master 1.88 endday: the developer's installed 1.87 Mac opened the vault offline after an update relaunch (cal401) and then logged
// "12 hour vault check stopped: permission denied for table blobs (42501)" and "end day failed: Your day did not end. Try
// again. Your list is still syncing." cal401 signs in again on sync, online, wake and an owner function's 401. This covers
// every other server call: a request refused because it went out with the publishable key alone signs in again (at most
// every 30 s) and is sent once more; a change refused for want of a login is never dropped; and End day says the existing
// sign in line instead of "still syncing" when no login can be had.
// Real vault, End day and REAL supabase-js in the Master (Mac) build; only fetch is fictional (a small PostgREST and auth server
// that answers the publishable key alone with 401 42501, as the developer's project does). IndexedDB is in memory. FICTIONAL data only.
// Silent: no audio, no browser, nothing left running.
// Run: node --experimental-strip-types tests/endday-resignin.test.ts
// ENDDAY_ROOT=<another web tree> runs the same checks on that tree (the 1.88 tip before this fix fails them).
import assert from "node:assert/strict";
import { build } from "esbuild";
import { existsSync, readFileSync } from "node:fs";
import { createRequire } from "node:module";
import vm from "node:vm";
import * as C from "../src/core/crypto.ts";
import { RED_PROJECT_URL } from "../src/core/project.ts";

const root = process.env.ENDDAY_ROOT ? process.env.ENDDAY_ROOT.replace(/\/?$/, "/") : new URL("..", import.meta.url).pathname;
const here = new URL("..", import.meta.url).pathname;
const user = "11111111-2222-4333-8444-555555555555", pass = "fixture only, opens no account";
const KEY = "sb_publishable_fictional_endday_fixture_key";
const at = "2026-01-01T00:00:00.000Z";
const SIGNED_OUT = "Signed out on the server. Lock and unlock to reconnect.";

async function bundle() {
  const { outputFiles } = await build({ absWorkingDir: root, nodePaths: [here + "node_modules"], stdin: { resolveDir: root, contents: `
    export * as vault from "./src/core/vault";
    export { closeDay } from "./src/endday";
    export { addTodo } from "./src/core/actions";
  ` }, bundle: true, format: "cjs", platform: "browser", write: false, logLevel: "silent", jsx: "automatic",
    loader: { ".css": "empty", ".png": "empty", ".svg": "empty", ".webp": "empty", ".mp3": "empty", ".wav": "empty" },
    define: { "process.env.NODE_ENV": '"production"', "import.meta.env": JSON.stringify({ MODE: "ps", DEV: false, BASE_URL: "/client/", VITE_SUPABASE_URL: RED_PROJECT_URL, VITE_SUPABASE_KEY: KEY }),
      __MASTER_VERSION__: JSON.stringify({ name: "V1.88", build: "fixture" }),
      __MASTER_BUILD__: JSON.stringify({ flavour: null, core: null, profile: null, features: JSON.parse(readFileSync(root + (existsSync(root + "core-root/features.json") ? "core-root/features.json" : "../features.json"), "utf8")).features, own: null }),
      __MASTER_WHATSNEW__: '""', __WEB_SRC__: '""', __WEB_BUILT__: '""' },
  });
  return new vm.Script(outputFiles[0].text, { filename: "endday.cjs" });
}

function database() {
  const stores = new Map<string, Map<string, unknown>>();
  const map = (name: string) => { if (!stores.has(name)) stores.set(name, new Map()); return stores.get(name)!; };
  return { map, open(name: string) {
    const m = map(name);
    const request = { onsuccess: () => {}, onupgradeneeded: null, result: { close() {}, objectStoreNames: { contains: () => true }, createObjectStore() {}, transaction() {
      const tx = { oncomplete: () => {}, onerror: () => {}, objectStore: () => ({
        get(key: string) { const q = { onsuccess: () => {}, result: structuredClone(m.get(key)) }; queueMicrotask(() => q.onsuccess()); return q; },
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

const wait = (ms = 0) => new Promise<void>((done) => setTimeout(done, ms));
const b64u = (o: unknown) => Buffer.from(JSON.stringify(o)).toString("base64url");

/** The developer's vault project as PostgREST and GoTrue answer it. `up`: whether a request reaches it. The publishable key alone gets
 *  401 with 42501 "permission denied for table ..." (the grants are for signed in users only). */
function fakeServer(net: { onLine: boolean }, keys: unknown, now: () => number) {
  const s = { up: false, password: "", signIns: 0, tokens: new Set<string>(),
    blobs: new Set<string>(), records: new Map<string, Record<string, unknown>>(),
    log: [] as { path: string; method: string; withLogin: boolean; status: number }[] };
  const json = (status: number, body: unknown, headers: Record<string, string> = {}) =>
    new Response(status === 204 ? null : JSON.stringify(body), { status, headers: { "content-type": "application/json", ...headers } });
  async function fetch(input: string | URL, init: RequestInit = {}): Promise<Response> {
    const url = new URL(String(input));
    const method = (init.method || "GET").toUpperCase();
    if (!s.up || !net.onLine) throw new TypeError("Load failed");
    const h = new Headers(init.headers);
    const bearer = (h.get("Authorization") || "").replace(/^Bearer /, "");
    const withLogin = s.tokens.has(bearer);
    const path = url.pathname;
    const done = (r: Response) => { s.log.push({ path: path + (url.pathname.includes("/blobs") ? "" : ""), method, withLogin, status: r.status }); return r; };
    if (path === "/auth/v1/token") {
      s.signIns++;
      const b = JSON.parse(String(init.body || "{}"));
      if (b.password !== s.password) return done(json(400, { code: "invalid_credentials", error_code: "invalid_credentials", msg: "Invalid login credentials" }));
      const exp = Math.floor(now() / 1000) + 3600;
      const token = `${b64u({ alg: "HS256", typ: "JWT" })}.${b64u({ sub: user, role: "authenticated", aud: "authenticated", exp, iat: exp - 3600, n: s.signIns })}.c2ln`;
      s.tokens.add(token);
      return done(json(200, { access_token: token, token_type: "bearer", expires_in: 3600, expires_at: exp, refresh_token: "fixture-refresh-" + s.signIns,
        user: { id: user, aud: "authenticated", role: "authenticated", email: b.email, app_metadata: {}, user_metadata: {}, created_at: at } }));
    }
    if (path.startsWith("/auth/v1/")) return done(json(204, null));
    if (path.startsWith("/functions/v1/")) return done(withLogin ? json(200, { ok: true }) : json(401, { msg: "unauthorized" }));
    if (!path.startsWith("/rest/v1/")) return done(json(404, {}));
    const table = path.slice("/rest/v1/".length);
    if (!withLogin) return done(json(401, { code: "42501", details: null, hint: null, message: `permission denied for ${table.startsWith("rpc/") ? "function " + table.slice(4) : "table " + table}` }));
    const single = (h.get("Accept") || "").includes("vnd.pgrst.object");
    const out = (rows: unknown[]) => done(single ? (rows.length ? json(200, rows[0]) : json(406, { code: "PGRST116", message: "no rows" })) : json(200, rows));
    const ids = () => (url.searchParams.get("id") || "").replace(/^in\.\(|\)$/g, "").split(",").map((x) => x.replace(/^"|"$/g, "")).filter(Boolean);
    if (table === "rpc/vault_probe") return done(json(200, { r: String(s.records.size), rfp: String(s.records.size), i: "0", k: "0" }));
    if (table === "rpc/vault_role") return done(json(200, "red"));
    if (table.startsWith("rpc/")) return done(json(200, null));
    if (table === "user_keys") return out(method === "GET" ? [keys] : []);
    if (table === "blobs") {
      if (method === "GET") return out(ids().filter((id) => s.blobs.has(id)).map((id) => ({ id })));
      return out([]);
    }
    if (table === "records") {
      if (method === "POST") {
        const body = JSON.parse(String(init.body)) as Record<string, unknown>[];
        const back = body.map((r) => { const row = { ...r, author_id: user, updated_at: new Date(now() + s.records.size).toISOString() }; s.records.set(String(r.id), row); return row; });
        return out(back.map(({ ct: _ct, ...r }) => r));
      }
      const want = url.searchParams.get("id") ? ids() : null;
      const all = [...s.records.values()].filter((r) => !want || want.includes(String(r.id)));
      if (!want && Number(url.searchParams.get("offset") || 0) > 0) return out([]);
      return out(all);
    }
    return out([]);
  }
  return { s, fetch };
}

const code = await bundle();
let clock = 0;
class FixtureDate extends Date {
  constructor(...a: unknown[]) { if (a.length === 0) super(Date.now() + clock); else super(...(a as [string])); }
  static now() { return Date.now() + clock; }
}

async function mac() {
  const login = await C.loginEmail(user);
  const { authPassword, kek } = await C.deriveFromPassphrase(pass, user, undefined, true);
  const raw = C.b64url(new Uint8Array(await crypto.subtle.exportKey("raw", kek)));
  const vk = await C.newAesKey();
  const kp = await C.newInboxKeypair();
  const keys = { user_id: user, wrapped_vk: await C.wrapKey(kek, vk, C.aad.vk), wrapped_vk_prev: null, public_key: kp.publicKey, wrapped_private_key: await C.encryptBytes(vk, kp.privatePkcs8, C.aad.priv) };
  const idb = database();
  const net = { onLine: true, userAgent: "Macintosh", language: "en-GB" };
  const server = fakeServer(net, keys, () => FixtureDate.now());
  server.s.password = authPassword;
  const values = new Map<string, string>();
  const storage = { getItem: (k: string) => values.get(k) ?? null, setItem: (k: string, v: string) => values.set(k, v), removeItem: (k: string) => values.delete(k), key: () => null, length: 0, clear: () => values.clear() };
  const ev = new EventTarget();
  const el = () => ({ style: {}, classList: { add() {}, remove() {}, contains: () => false, toggle() {} }, dataset: {}, setAttribute() {}, appendChild() {}, remove() {}, addEventListener() {} });
  const doc = Object.assign(new EventTarget(), { visibilityState: "visible", hidden: false, querySelector: () => null, querySelectorAll: () => [], createElement: el, head: el(), body: el(), documentElement: el() });
  const module = { exports: {} as Record<string, any> };
  const timers = new Set<ReturnType<typeof setTimeout>>();
  class NoSocket { static CONNECTING = 0; static OPEN = 1; static CLOSING = 2; static CLOSED = 3; readyState = 0; binaryType = "arraybuffer"; onopen = null; onclose = null; onerror = null; onmessage = null; send() {} close() { this.readyState = 3; } addEventListener() {} removeEventListener() {} }   // realtime never connects here
  const quiet = { ...console, warn() {}, error() {} };   // supabase-js reports each failed sign in; the checks below say what matters
  const context = vm.createContext({ module, exports: module.exports, require: createRequire(import.meta.url), console: quiet,
    URL, URLSearchParams, TextEncoder, TextDecoder, ArrayBuffer, Uint8Array, Event, EventTarget, structuredClone, crypto, atob, btoa, performance, Date: FixtureDate,
    Headers, Request, Response, AbortController, AbortSignal, Blob, FormData, ReadableStream, WebSocket: NoSocket, queueMicrotask,
    navigator: net, indexedDB: idb, localStorage: storage, sessionStorage: storage, location: new URL("ps://app/client/"), document: doc,
    webkit: { messageHandlers: {} },
    setTimeout: (f: () => void, ms: number) => { const t = setTimeout(f, ms); timers.add(t); return t.unref(); }, clearTimeout,
    setInterval: () => 0, clearInterval: () => {}, requestAnimationFrame: () => 0, cancelAnimationFrame: () => {},
    addEventListener: ev.addEventListener.bind(ev), removeEventListener: ev.removeEventListener.bind(ev), dispatchEvent: ev.dispatchEvent.bind(ev),
    matchMedia: () => ({ matches: false, addEventListener() {}, removeEventListener() {} }),
    fetch: server.fetch,
  });
  context.window = context; context.globalThis = context; context.self = context;
  code.runInContext(context);
  const page = module.exports;
  // The saved copy from before the update (the Mac had synced earlier).
  idb.map("cincee-vault").set(`${login}:meta`, { login, userId: user, role: "owner", primary: true, red: true, keys, wsKeys: [], cursor: at, lastSync: at });
  idb.map("cincee-vault").set(`${login}:rows`, {});
  return { page, v: page.vault, server: server.s, net, authPassword, raw, ev, stop: () => timers.forEach(clearTimeout) };
}
/** The update relaunch: the remembered sign in runs before the network is up, so the vault opens from its saved copy with no
 *  login (cal401). Then the network comes up, more than 30 s after that failed sign in. */
async function offlineOpen(m: Awaited<ReturnType<typeof mac>>) {
  await m.v.unlockRemembered(user, m.authPassword, m.raw);
  assert.equal(m.v.vaultStore.get().status, "unlocked");
  m.server.up = true;
  clock += 31_000;
}
const anonDenied = (m: Awaited<ReturnType<typeof mac>>, path: string) => m.server.log.filter((r) => r.path.endsWith(path) && !r.withLogin && r.status === 401).length;

let passed = 0, failed = 0;
const check = async (name: string, f: () => Promise<void>) => {
  try { await f(); passed++; console.log(`ok - ${name}`); }
  catch (e) { failed++; console.log(`not ok - ${name}\n    ${String((e as Error).message || e).split("\n")[0]}`); }
};

await check("the 12 hour video check: no login, the server answers 42501, Master signs in again and asks once more", async () => {
  const m = await mac();
  await offlineOpen(m);
  m.server.blobs.add("piece-a"); m.server.blobs.add("piece-b");
  const before = m.server.signIns;
  const have = await m.v.blobsPresent(["piece-a", "piece-b", "piece-lost"]);
  assert.deepEqual([...have].sort(), ["piece-a", "piece-b"], "the check read the real answer, not permission denied");
  assert.equal(anonDenied(m, "/rest/v1/blobs"), 1, "one refusal without the login");
  assert.equal(m.server.signIns, before + 1, "one sign in again");
  const asks = m.server.log.filter((r) => r.path.endsWith("/blobs"));
  assert.deepEqual(asks.map((r) => [r.withLogin, r.status]), [[false, 401], [true, 200]], "asked once more, with the login");
  m.stop();
});

await check("a new task saved while there is no login reaches the server after the sign in again, never dropped", async () => {
  const m = await mac();
  await offlineOpen(m);
  const id = await m.page.addTodo({ title: "Fictional task", due: null, type: "once" });
  for (let i = 0; i < 200 && !m.server.records.has(id); i++) await wait(5);
  assert.ok(m.server.records.has(id), "the task went up");
  assert.ok(anonDenied(m, "/rest/v1/records") <= 1, "at most one refusal without the login");
  m.stop();
});

await check("the sign in again fails (the server refuses the login): a new task stays queued on this device, nothing is dropped", async () => {
  const m = await mac();
  await m.v.unlockRemembered(user, m.authPassword, m.raw);
  m.server.password = "changed on another device";
  m.server.up = true;
  clock += 31_000;
  const id = await m.page.addTodo({ title: "Fictional task kept", due: null, type: "once" });
  for (let i = 0; i < 100 && !m.server.log.some((r) => r.path === "/auth/v1/token"); i++) await wait(5);
  await wait(800);   // past the 400 ms send debounce
  assert.equal(m.server.records.has(id), false);
  assert.ok(m.v.vaultStore.get().pendingCount >= 1, "the change is still waiting to sync");
  assert.ok(m.v.vaultStore.get().docs.has(id), "the task is still on this device");
  assert.equal(m.v.vaultStore.get().syncError, SIGNED_OUT, "the existing words for a refused login");
  m.stop();
});

await check("End day with no login and a sign in that fails says the existing sign in line, not still syncing, and does not wait", async () => {
  const m = await mac();
  await m.v.unlockRemembered(user, m.authPassword, m.raw);
  m.server.password = "changed on another device";
  m.server.up = true;
  clock += 31_000;
  const started = Date.now();
  const r = await m.page.closeDay({ via: "button" });
  assert.equal(r.ok, false);
  assert.ok(!/still syncing/i.test(r.msg || ""), `said: ${r.msg}`);
  assert.ok((r.msg || "").includes(SIGNED_OUT), `said: ${r.msg}`);
  assert.ok(Date.now() - started < 5_000, "answered at once");
  // Pressed again: the refused login is not sent again, and the answer is the same.
  const tries = m.server.signIns;
  const again = await m.page.closeDay({ via: "button" });
  assert.ok((again.msg || "").includes(SIGNED_OUT));
  assert.equal(m.server.signIns, tries, "a refused login is not sent again");
  m.stop();
});

await check("End day with no login, right after a sign in that could not reach the server, says the sign in line", async () => {
  const m = await mac();
  await m.v.unlockRemembered(user, m.authPassword, m.raw);
  clock += 31_000;
  await m.v.sync();   // the paced sync tries to sign in again while the network is still down: not again for 30 s
  m.server.up = true;   // the network is back, but the 30 s gap is not over
  const r = await m.page.closeDay({ via: "button" });
  assert.equal(r.ok, false);
  assert.ok((r.msg || "").includes(SIGNED_OUT), `said: ${r.msg}`);
  m.stop();
});

await check("End day with no login and a sign in again that works ends the day", async () => {
  const m = await mac();
  await offlineOpen(m);
  const r = await m.page.closeDay({ via: "button" });
  assert.equal(r.ok, true, `said: ${r.msg}`);
  assert.ok(m.server.log.some((x) => x.path === "/auth/v1/token" && x.status === 200), "signed in again");
  m.stop();
});

await check("a request that carried the login and was refused is never repeated or signed in again for", async () => {
  const m = await mac();
  m.server.up = true;
  await m.v.unlockRemembered(user, m.authPassword, m.raw);
  const before = m.server.signIns;
  m.server.tokens.clear();   // the server no longer takes the login (expired, revoked)
  await assert.rejects(() => m.v.blobsPresent(["piece-a"]));
  assert.equal(m.server.signIns, before, "no sign in from the fetch layer for a login that was sent");
  assert.equal(m.server.log.filter((r) => r.path.endsWith("/blobs")).length, 1, "asked once");
  m.stop();
});

console.log(`endday: ${passed} passed, ${failed} failed`);
if (failed) process.exit(1);
