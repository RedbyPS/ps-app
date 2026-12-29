// Master 1.88 carry187: the developer's 1.87 Mac dropped new tasks the server refused for want of a login (tests/recover-import.test.ts), and
// the only copy is what Settings, Export my data on that running 1.87 saves. 1.87's Save panel puts that file in Downloads
// as "Master backup YYYY-MM-DD.psbackup"; 1.88 (ps-mac Carry.swift) finds it after its first signed in unlock and the Tab list
// opens the existing import screen with it chosen (core/carry.ts). This proves, with the 1.87 code's own functions building
// the store and the export (or their recording, tests/fixtures/recover-187.json), that:
//  - the main page asks the Mac to look once per unlock, and only once the sign in reached the server (src/carry187.ts);
//  - importing that file through the screen's path (localOp with the file's hash) adds only the dropped tasks, never
//    brings back a deletion or overwrites a newer edit, and only then tells the Mac it may put the file in the Trash;
//  - a file of another account, a wrong passphrase or no server adds nothing and keeps the file;
//  - the Tab list's offer opens once and lets go when left.
// Real vault, localfirst and REAL supabase-js in the Master (Mac) build; only fetch is fictional. FICTIONAL data only.
// Silent: no audio, no browser, no window, nothing left running.
// Run: node --experimental-strip-types tests/carry187.test.ts
// RECOVER_187=<1.87 tree> (default ~/Projects/.worktrees/ps187-int/web) builds the 1.87 side; without it the
// recording is used (RECOVER_BASELINE=fixture forces it).
import assert from "node:assert/strict";
import { build } from "esbuild";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { createRequire } from "node:module";
import vm from "node:vm";
import { gunzipSync, gzipSync } from "node:zlib";
import * as C from "../src/core/crypto.ts";
import { RED_PROJECT_URL } from "../src/core/project.ts";

const slash = (p: string) => p.replace(/\/?$/, "/");
const here = new URL("..", import.meta.url).pathname;
const root188 = process.env.RECOVER_ROOT ? slash(process.env.RECOVER_ROOT) : here;
const root187 = slash(process.env.RECOVER_187 || homedir() + "/Projects/.worktrees/ps187-int/web");
const FIXTURE = here + "tests/fixtures/recover-187.json";
const privateTree = existsSync(here + "core-root");
const have187 = existsSync(root187 + "src/core/vault.ts");
const fromFixture = process.env.RECOVER_BASELINE === "fixture" || (!process.env.RECOVER_187 && !privateTree && !have187);
if (!fromFixture && !have187) throw new Error(`recover: no 1.87 tree at ${root187} (set RECOVER_187 to the 1.87 web tree)`);
if (fromFixture) console.log(`recover: no 1.87 tree here, so the 1.87 side comes from its recording, tests/fixtures/recover-187.json (set RECOVER_187 to run the 1.87 code itself)`);
const user = "11111111-2222-4333-8444-555555555555", pass = "fixture only, opens no account";
const FILE_PASS = "fixture backup only: violet harbour 4821 lantern";
const KEY = "sb_publishable_fictional_recover_fixture_key";
const at = "2026-01-01T00:00:00.000Z";

async function bundle(root: string, version: string, extra = "") {
  const { outputFiles } = await build({ absWorkingDir: root, nodePaths: [here + "node_modules"], stdin: { resolveDir: root, contents: `
    export * as vault from "./src/core/vault";
    export { addTodo } from "./src/core/actions";
    export { exportBackup, importBackup } from "./src/localfirst";
  ` + extra }, bundle: true, format: "cjs", platform: "browser", write: false, logLevel: "silent", jsx: "automatic",
    loader: { ".css": "empty", ".png": "empty", ".svg": "empty", ".webp": "empty", ".mp3": "empty", ".wav": "empty" },
    define: { "process.env.NODE_ENV": '"production"', "import.meta.env": JSON.stringify({ MODE: "ps", DEV: false, BASE_URL: "/client/", VITE_SUPABASE_URL: RED_PROJECT_URL, VITE_SUPABASE_KEY: KEY }),
      __MASTER_VERSION__: JSON.stringify({ name: version, build: "fixture" }),
      __MASTER_BUILD__: JSON.stringify({ flavour: null, core: null, profile: null, features: JSON.parse(readFileSync(root + (existsSync(root + "core-root/features.json") ? "core-root/features.json" : "../features.json"), "utf8")).features, own: null }),
      __MASTER_WHATSNEW__: '""', __WEB_SRC__: '""', __WEB_BUILT__: '""' },
  });
  return new vm.Script(outputFiles[0].text, { filename: `recover-${version}.cjs` });
}

function database() {
  const stores = new Map<string, Map<string, unknown>>();
  const map = (name: string) => { if (!stores.has(name)) stores.set(name, new Map()); return stores.get(name)!; };
  return { map, stores: () => stores.entries(), open(name: string) {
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
  const s = { up: false, password: "", signIns: 0, role: "red", tokens: new Set<string>(),
    blobs: new Set<string>(), records: new Map<string, Record<string, unknown>>(),
    /** Gate 2 r2 (Astra 2): runs once the server has answered an id read (another device commits right after it). */
    afterIdRead: null as null | (() => Promise<void>),
    /** Record uploads that are lost on the way (a network drop). */
    lostPosts: 0,
    log: [] as { path: string; query: string; method: string; withLogin: boolean; status: number; body: string }[] };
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
    const done = (r: Response) => { s.log.push({ path, query: url.search, method, withLogin, status: r.status, body: method === "POST" ? String(init.body || "") : "" }); return r; };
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
    if (table === "rpc/vault_role") return done(json(200, s.role));
    if (table.startsWith("rpc/")) return done(json(200, null));
    if (table === "user_keys") return out(method === "GET" ? [keys] : []);
    if (table === "blobs") {
      if (method === "GET") return out(ids().filter((id) => s.blobs.has(id)).map((id) => ({ id })));
      return out([]);
    }
    if (table === "records") {
      if (method === "POST") {
        if (s.lostPosts > 0) { s.lostPosts--; throw new TypeError("Load failed"); }
        // PostgREST: an upsert merges (ON CONFLICT DO UPDATE); with resolution=ignore-duplicates it is ON CONFLICT DO
        // NOTHING, and only the rows it inserted come back.
        const skip = (h.get("Prefer") || "").includes("resolution=ignore-duplicates");
        const body = JSON.parse(String(init.body)) as Record<string, unknown>[];
        const back = body.filter((r) => !(skip && s.records.has(String(r.id)))).map((r) => { const row = { ...r, author_id: user, updated_at: new Date(now() + s.records.size).toISOString() }; s.records.set(String(r.id), row); return row; });
        return out(back.map(({ ct: _ct, ...r }) => r));
      }
      const want = url.searchParams.get("id") ? ids() : null;
      const all = [...s.records.values()].filter((r) => !want || want.includes(String(r.id)));
      if (!want && Number(url.searchParams.get("offset") || 0) > 0) return out([]);
      const idRead = !!want && url.searchParams.get("select") === "id";
      const res = out(all.map((r) => (idRead ? { id: r.id } : r)));
      if (idRead && s.afterIdRead) await s.afterIdRead();
      return res;
    }
    return out([]);
  }
  return { s, fetch };
}


const code187 = fromFixture ? null : await bundle(root187, "V1.87"), code188 = await bundle(root188, "V1.88", `
    export { localOp, localSubscribe, localView } from "./src/localfirst";
    export { startCarryLook } from "./src/carry187";
    export { setBuildForTests } from "./src/core/profile";
  `);
let clock = 0;
class FixtureDate extends Date {
  constructor(...a: unknown[]) { if (a.length === 0) super(Date.now() + clock); else super(...(a as [string])); }
  static now() { return Date.now() + clock; }
}

type Account = Awaited<ReturnType<typeof account>>;
/** The recorded 1.87 side (Gate 2 r2, Astra 12): one gzip payload, so no field in the file looks like a credential to a
 *  secret scanner (they decode plain base64). Everything in it is fictional (this file's fixture passphrase, made up tasks). */
interface Recorded { login: string; ap: string; kr: string; vr: string; row: unknown; idb: [string, [string, unknown][]][]; storage: [string, string][];
  server: { pw: string; records: Record<string, unknown>[] }; ids: Record<string, string>; file: string; clock: number }
/** One fictional owner account: its keys, its server and this Mac's saved copy (shared by every page opened on it).
 *  `from`: the recorded 1.87 account instead of a new one. */
async function account(seedCopy = true, from?: Recorded) {
  const login = from?.login ?? await C.loginEmail(user);
  const made = from ? null : await C.deriveFromPassphrase(pass, user, undefined, true);
  const authPassword = from?.ap ?? made!.authPassword;
  const raw = from?.kr ?? C.b64url(new Uint8Array(await crypto.subtle.exportKey("raw", made!.kek)));
  const vk = from ? await C.importAesRaw(C.unb64url(from.vr), true) : await C.newAesKey();
  const kp = from ? null : await C.newInboxKeypair();
  const keys = (from?.row ?? { user_id: user, wrapped_vk: await C.wrapKey(made!.kek, vk, C.aad.vk), wrapped_vk_prev: null, public_key: kp!.publicKey, wrapped_private_key: await C.encryptBytes(vk, kp!.privatePkcs8, C.aad.priv) }) as Record<string, unknown>;
  const idb = database();
  const net = { onLine: true, userAgent: "Macintosh", language: "en-GB" };
  const server = fakeServer(net, keys, () => FixtureDate.now());
  server.s.password = authPassword;
  if (from) {
    for (const [name, entries] of from.idb) for (const [k, v] of entries) idb.map(name).set(k, v);
    for (const r of from.server.records) server.s.records.set(String(r.id), r);
    server.s.password = from.server.pw;
  } else if (seedCopy) {
    idb.map("cincee-vault").set(`${login}:meta`, { login, userId: user, role: "owner", primary: true, red: true, keys, wsKeys: [], cursor: at, lastSync: at });
    idb.map("cincee-vault").set(`${login}:rows`, {});
  }
  const values = new Map<string, string>(from?.storage ?? []);
  const storage = { getItem: (k: string) => values.get(k) ?? null, setItem: (k: string, v: string) => values.set(k, v), removeItem: (k: string) => values.delete(k), key: () => null, length: 0, clear: () => values.clear(), entries: () => values.entries() };
  return { login, authPassword, raw, vk, keys, idb, net, server, srv: server.s, storage };
}
/** A page of Master on that Mac, running the given build. */
function open(a: Account, code: vm.Script, posts?: Record<string, unknown>[]) {
  const ev = new EventTarget();
  const el = () => ({ style: {}, classList: { add() {}, remove() {}, contains: () => false, toggle() {} }, dataset: {}, setAttribute() {}, appendChild() {}, remove() {}, addEventListener() {}, click() {} });
  const doc = Object.assign(new EventTarget(), { visibilityState: "visible", hidden: false, querySelector: () => null, querySelectorAll: () => [], createElement: el, head: el(), body: el(), documentElement: el() });
  const module = { exports: {} as Record<string, any> };
  const timers = new Set<ReturnType<typeof setTimeout>>();
  class NoSocket { static CONNECTING = 0; static OPEN = 1; static CLOSING = 2; static CLOSED = 3; readyState = 0; binaryType = "arraybuffer"; onopen = null; onclose = null; onerror = null; onmessage = null; send() {} close() { this.readyState = 3; } addEventListener() {} removeEventListener() {} }
  const quiet = { ...console, log() {}, info() {}, warn() {}, error() {} };
  const context = vm.createContext({ module, exports: module.exports, require: createRequire(import.meta.url), console: quiet,
    URL, URLSearchParams, TextEncoder, TextDecoder, ArrayBuffer, Uint8Array, Event, EventTarget, CustomEvent: Event, structuredClone, crypto, atob, btoa, performance, Date: FixtureDate,
    Headers, Request, Response, AbortController, AbortSignal, Blob, FormData, ReadableStream, WebSocket: NoSocket, queueMicrotask,
    navigator: a.net, indexedDB: a.idb, localStorage: a.storage, sessionStorage: a.storage, location: new URL("ps://app/client/"), document: doc,
    webkit: { messageHandlers: posts ? { ps: { postMessage: (m: string) => posts.push(JSON.parse(m)) } } : {} },
    setTimeout: (f: () => void, ms: number) => { const t = setTimeout(f, ms); timers.add(t); return t.unref(); }, clearTimeout,
    setInterval: () => 0, clearInterval: () => {}, requestAnimationFrame: () => 0, cancelAnimationFrame: () => {},
    addEventListener: ev.addEventListener.bind(ev), removeEventListener: ev.removeEventListener.bind(ev), dispatchEvent: ev.dispatchEvent.bind(ev),
    matchMedia: () => ({ matches: false, addEventListener() {}, removeEventListener() {} }),
    fetch: a.server.fetch,
  });
  context.window = context; context.globalThis = context; context.self = context;
  code.runInContext(context);
  const page = module.exports;
  return { page, v: page.vault, stop: () => timers.forEach(clearTimeout) };
}
const until = async (f: () => boolean, ms = 4000) => { for (let i = 0; i < ms / 5 && !f(); i++) await wait(5); return f(); };
const docsOf = (p: ReturnType<typeof open>) => p.v.vaultStore.get().docs as Map<string, { kind: string; data: any; pending?: boolean }>;
const ctOf = (a: Account, id: string) => a.srv.records.get(id)?.ct;
/** A change made on another device: the server gets a newer copy (or a deletion marker) the Mac has not seen. */
async function elsewhere(a: Account, id: string, data: unknown | null) {
  const ct = await C.encryptJson(a.vk, data === null ? { kind: "_deleted", data: null } : { kind: "todo", data }, C.aad.record(id, null));
  a.srv.records.set(id, { id, workspace_id: null, author_id: user, ct, deleted: data === null, updated_at: new Date(FixtureDate.now() + 5_000_000).toISOString() });
}
/** Opens the vault on a page with no login (the update relaunch before the network is up, cal401), then the network. */
async function openNoLogin(a: Account, p: ReturnType<typeof open>) {
  a.srv.up = false;
  await p.v.unlockRemembered(user, a.authPassword, a.raw);
  assert.equal(p.v.vaultStore.get().status, "unlocked");
  a.srv.up = true;
  clock += 31_000;
}
async function openSignedIn(a: Account, p: ReturnType<typeof open>) {
  a.srv.up = true;
  await p.v.unlockRemembered(user, a.authPassword, a.raw);
  assert.equal(p.v.vaultStore.get().status, "unlocked");
}
/** Syncs until the page's list has caught up with the server (the sign in again and a download, on 1.88). */
async function caughtUp(a: Account, p: ReturnType<typeof open>, ok: () => boolean) {
  for (let i = 0; i < 40 && !ok(); i++) { clock += 31_000; await p.v.sync(); await wait(20); }
  return ok();
}

// ---------- the 1.87 Mac, built with 1.87's own code (or its recording) ----------
const recorded: Recorded | null = fromFixture ? JSON.parse(gunzipSync(Buffer.from(JSON.parse(readFileSync(FIXTURE, "utf8")).payload, "base64")).toString("utf8")) : null;
const a = await account(true, recorded ?? undefined);
const ids: Record<string, string> = { ...(recorded?.ids ?? {}) };
let file187 = recorded?.file ?? "";
if (recorded) clock = recorded.clock;
if (!recorded) {
{
  // Healthy and signed in: three tasks and the settings go up.
  const m = open(a, code187!);
  await openSignedIn(a, m);
  ids.edited = await m.page.addTodo({ title: "Fictional task changed on the phone later", due: null, type: "once" });
  ids.gone = await m.page.addTodo({ title: "Fictional task deleted on the phone later", due: null, type: "once" });
  ids.mine = await m.page.addTodo({ title: "Fictional task the developer deletes on this Mac", due: null, type: "once" });
  ids.settings = await m.v.put("settings", { ownerName: "Fixture", tickSound: true }, { ws: null });
  assert.ok(await until(() => [ids.edited, ids.gone, ids.mine, ids.settings].every((id) => a.srv.records.has(id)) && m.v.vaultStore.get().pendingCount === 0), "1.87 fixture: synced");
  ids.olderFile = (await m.page.exportBackup(FILE_PASS)).text;   // an older export, from before the delete below
  await m.v.remove(ids.mine);   // deleted on purpose, signed in: a deletion marker on the server
  assert.ok(await until(() => a.srv.records.get(ids.mine)?.deleted === true && m.v.vaultStore.get().pendingCount === 0), "1.87 fixture: the delete went up");
  m.stop();
}
{
  // The update relaunch with no login. Two new tasks are refused with 42501 and DROPPED by 1.87.
  const m = open(a, code187!);
  await openNoLogin(a, m);
  ids.new1 = await m.page.addTodo({ title: "Fictional new task one", due: null, type: "once" });
  ids.new2 = await m.page.addTodo({ title: "Fictional new task two", due: null, type: "once" });
  assert.ok(await until(() => m.v.vaultStore.get().pendingCount === 0 && a.srv.log.filter((r) => r.path.endsWith("/records") && r.method === "POST" && !r.withLogin).length >= 2), "1.87 fixture: the refused tasks were dropped");
  await wait(300);
  assert.equal(a.srv.records.has(ids.new1) || a.srv.records.has(ids.new2), false);
  const disk = JSON.stringify([...a.idb.map("cincee-vault").values()]);
  assert.ok(!disk.includes(ids.new1) && !disk.includes(ids.new2), "1.87 fixture: nothing on disk holds the dropped tasks");
  assert.ok(docsOf(m).has(ids.new1) && docsOf(m).has(ids.new2), "1.87 fixture: only the running page still lists them");
  // Meanwhile the phone changes one task and deletes another; the Mac cannot see it (no login).
  await elsewhere(a, ids.edited, { title: "Fictional task as the phone changed it", due: null, type: "once", done: false });
  await elsewhere(a, ids.gone, null);
  // The developer rescues the list: Settings, Export my data, on the running 1.87.
  const out = await m.page.exportBackup(FILE_PASS);
  file187 = out.text;
  m.stop();
}
}
const phoneCt = ctOf(a, ids.edited), settingsCt = ctOf(a, ids.settings);

// The pages' own timers never keep this process alive (open: unref); this does while the checks run (an import waits for
// its records' answer, Gate 2 r2 Astra 2), and goes before the exit.
const keepAlive = setInterval(() => {}, 1000);
let passed = 0, failed = 0;
const check = async (name: string, f: () => Promise<void>) => {
  try { await f(); passed++; console.log(`ok - ${name}`); }
  catch (e) { failed++; console.log(`not ok - ${name}\n    ${String((e as Error).message || e).split("\n")[0]}`); }
};
const { createHash } = await import("node:crypto");
const H = createHash("sha256").update(file187).digest("hex");
const posts: Record<string, unknown>[] = [];
const looks = () => posts.filter((m) => m.type === "carry:look").length;
const dones = () => posts.filter((m) => m.type === "carry:done").map((m) => m.hash);
const noteOf = (p: ReturnType<typeof open>) => String(p.page.localView().note ?? "");
/** The Tab list's Import, as views/LocalFirst.tsx sends it for the file Master found (through "looks" localOp). */
const tabImport = async (p: ReturnType<typeof open>, text: string, filePass: string, hash: string, sid: string | null = p.v.unlockToken()) => {
  clock += 1000;   // localOp takes one ask per 300 ms
  await p.page.localOp({ op: "import", text, pass: filePass, carry: hash, sid });   // Master 1.89 keep189: the unlock the offer was for
};

let p: ReturnType<typeof open>;
let stopLook = () => {};
await check("1.88 opened with no login: the dropped tasks are gone from it, and the Mac is not asked to look yet", async () => {
  p = open(a, code188, posts);
  a.srv.up = false;
  await p.v.unlockRemembered(user, a.authPassword, a.raw);
  assert.equal(p.v.vaultStore.get().status, "unlocked");
  stopLook = p.page.startCarryLook((m: Record<string, unknown>) => posts.push(m), () => FixtureDate.now());
  await wait(300);
  assert.equal(docsOf(p).has(ids.new1) || docsOf(p).has(ids.new2), false);
  assert.equal(looks(), 0);
});

await check("once the sign in reaches the server, the main page asks the Mac to look, once for this unlock", async () => {
  a.srv.up = true;
  clock += 61_000;
  assert.ok(await caughtUp(a, p, () => looks() === 1 && !docsOf(p).has(ids.gone)), `asked ${looks()}`);
  for (let i = 0; i < 4; i++) { clock += 61_000; await p.v.sync(); await wait(20); }
  assert.equal(looks(), 1, "not again in the same unlock");
  const sid = posts.find((m) => m.type === "carry:look")?.sid;
  assert.ok(typeof sid === "string" && sid === p.v.unlockToken(), "Master 1.89 keep189: the ask names this unlock");
});

await check("a new unlock asks once more (the Mac offers each file once, by its hash)", async () => {
  p.v.lock();
  await wait(20);
  await p.v.unlockRemembered(user, a.authPassword, a.raw);
  assert.ok(await until(() => looks() === 2), `asked ${looks()}`);
  const sids = posts.filter((m) => m.type === "carry:look").map((m) => m.sid);
  assert.ok(sids[1] !== sids[0] && sids[1] === p.v.unlockToken(), "Master 1.89 keep189: the same account opened again is another unlock");
  assert.ok(await caughtUp(a, p, () => !docsOf(p).has(ids.gone)), "caught up");
  await wait(100);
  assert.equal(looks(), 2);
});

await check("no server while importing the found file: nothing is added and the file is kept", async () => {
  a.net.onLine = false;
  await tabImport(p, file187, FILE_PASS, H);
  a.net.onLine = true;
  assert.equal(docsOf(p).has(ids.new1) || docsOf(p).has(ids.new2), false);
  assert.equal(a.srv.records.has(ids.new1) || a.srv.records.has(ids.new2), false);
  assert.deepEqual(dones(), []);
  assert.equal(noteOf(p), "Offline");
});

await check("a wrong passphrase adds nothing and keeps the file", async () => {
  await tabImport(p, file187, "not the file's passphrase", H);
  assert.equal(docsOf(p).has(ids.new1), false);
  assert.deepEqual(dones(), []);
});

await check("importing the found 1.87 file puts back only the dropped tasks, they go up sealed, and then the Mac may trash it", async () => {
  await tabImport(p, file187, FILE_PASS, H);
  assert.ok(docsOf(p).has(ids.new1) && docsOf(p).has(ids.new2), "on this Mac");
  assert.ok(await until(() => a.srv.records.get(ids.new1)?.deleted === false && a.srv.records.get(ids.new2)?.deleted === false && p.v.vaultStore.get().pendingCount === 0), "uploaded");
  assert.ok(!JSON.stringify([...a.srv.records.values()]).includes("Fictional new task"), "no plaintext on the server");
  assert.deepEqual(dones(), [H], "carry:done with the file's hash, once");
  assert.equal(posts.find((m) => m.type === "carry:done")?.sid, p.v.unlockToken(), "Master 1.89 keep189: naming the unlock it was offered to");
  assert.match(noteOf(p), /^Backup imported: 2 added, \d+ already here/);
});

await check("it never brings back a deletion or overwrites a newer edit or the server's settings", async () => {
  assert.equal(a.srv.records.get(ids.gone)?.deleted, true); assert.equal(docsOf(p).has(ids.gone), false);
  assert.equal(a.srv.records.get(ids.mine)?.deleted, true); assert.equal(docsOf(p).has(ids.mine), false);
  assert.equal(ctOf(a, ids.edited), phoneCt); assert.equal(docsOf(p).get(ids.edited)?.data?.title, "Fictional task as the phone changed it");
  assert.equal(ctOf(a, ids.settings), settingsCt);
});

await check("the put back tasks survive a full download on a fresh launch", async () => {
  stopLook(); p.stop();
  const q = open(a, code188);
  await openSignedIn(a, q);
  assert.ok(await caughtUp(a, q, () => docsOf(q).get(ids.new1)?.data?.title === "Fictional new task one" && docsOf(q).get(ids.new2)?.data?.title === "Fictional new task two"));
  q.stop();
  p = open(a, code188, posts);
  await openSignedIn(a, p);
  assert.ok(await caughtUp(a, p, () => docsOf(p).has(ids.new1)));
});

// Another account's export (its own settings record), made by the 1.87 code too when it is here.
const b = await account(true);
let otherTask = "", otherFile = "";
{
  const m = open(b, code187 ?? code188);
  await openSignedIn(b, m);
  await m.v.put("settings", { ownerName: "Other fixture", tickSound: false }, { ws: null });
  otherTask = await m.page.addTodo({ title: "Fictional task of another account", due: null, type: "once" });
  assert.ok(await until(() => b.srv.records.has(otherTask) && m.v.vaultStore.get().pendingCount === 0), "other account synced");
  otherFile = (await m.page.exportBackup(FILE_PASS)).text;
  m.stop();
}
const H2 = createHash("sha256").update(otherFile).digest("hex");

await check("a found file of another account adds nothing (same account by its settings record) and is kept", async () => {
  const asked = a.srv.log.length;
  await tabImport(p, otherFile, FILE_PASS, H2);
  assert.equal(a.srv.log.slice(asked).filter((x) => x.path.endsWith("/records")).length, 0, "Master 1.89 keep189: the account is checked first, before the server is asked");
  assert.equal(docsOf(p).has(otherTask), false);
  assert.equal(a.srv.records.has(otherTask), false);
  assert.deepEqual(dones(), [H], "no carry:done for it");
  assert.match(noteOf(p), /^Backup imported: 0 added, 0 already here, [1-9]\d* skipped\.$/);
});

await check("the found file again adds nothing and sends nothing", async () => {
  const sends = a.srv.log.filter((x) => x.method === "POST" && x.path.endsWith("/records")).length;
  await tabImport(p, file187, FILE_PASS, H);
  await wait(800);
  assert.equal(a.srv.log.filter((x) => x.method === "POST" && x.path.endsWith("/records")).length, sends, "no upload");
  assert.match(noteOf(p), /^Backup imported: 0 added/);
});

// Master 1.89 import189 (manager requirement 4, coordinator msg_108a3fdb0f8e): the same owner check is for a backup picked by
// hand too (1.88 attempt: "works as before", it added another account's task here).
await check("a backup of another account picked by hand adds nothing either, and never asks for the Trash", async () => {
  clock += 1000;
  const asked = a.srv.log.length;
  await p.page.localOp({ op: "import", text: otherFile, pass: FILE_PASS });
  assert.equal(docsOf(p).has(otherTask), false, "not added");
  assert.equal(a.srv.records.has(otherTask), false);
  assert.equal(a.srv.log.slice(asked).filter((x) => x.path.endsWith("/records")).length, 0, "the server is not asked");
  assert.match(noteOf(p), /^Backup imported: 0 added, 0 already here, [1-9]\d* skipped\.$/);
  assert.equal(dones().length, 2, "a hand picked file never asks for the Trash");
  stopLook(); p.stop();
});

// ---------- Gate 2 r4 (Astra 7): records already here from an earlier import, still waiting, keep the file ----------
// A fresh copy of the recorded 1.87 Mac (its dropped tasks are on no server). The file is imported by hand while uploads
// fail, so its two tasks wait here; then the found file is imported: they count as already here, and the file must stay.
const rec: Recorded = JSON.parse(gunzipSync(Buffer.from(JSON.parse(readFileSync(FIXTURE, "utf8")).payload, "base64")).toString("utf8"));
const Hr = createHash("sha256").update(rec.file).digest("hex");
await check("Astra r4 7: a found file whose tasks still wait here from an earlier import is not trashed, and is once they are up", async () => {
  const d = await account(true, rec);
  const mine: Record<string, unknown>[] = [];
  const q = open(d, code188, mine);
  await openSignedIn(d, q);
  assert.ok(await caughtUp(d, q, () => !docsOf(q).has(rec.ids.gone)), "caught up");
  d.srv.lostPosts = 1_000_000;   // reads work, every upload is lost on the way
  clock += 1000;
  await q.page.localOp({ op: "import", text: rec.file, pass: FILE_PASS });   // by hand: no hash
  assert.ok(docsOf(q).get(rec.ids.new1)?.pending && docsOf(q).get(rec.ids.new2)?.pending, "both wait here");
  await tabImport(q, rec.file, FILE_PASS, Hr);
  assert.match(noteOf(q), /^Backup imported: 0 added/);
  assert.equal(d.srv.records.has(rec.ids.new1) || d.srv.records.has(rec.ids.new2), false, "not on the server");
  assert.deepEqual(mine.filter((m) => m.type === "carry:done"), [], "no carry:done while they wait");
  d.srv.lostPosts = 0;
  assert.ok(await caughtUp(d, q, () => d.srv.records.has(rec.ids.new1) && d.srv.records.has(rec.ids.new2) && q.v.vaultStore.get().pendingCount === 0), "uploaded");
  await tabImport(q, rec.file, FILE_PASS, Hr);
  assert.deepEqual(mine.filter((m) => m.type === "carry:done").map((m) => m.hash), [Hr], "carry:done once every record of the file is up");
  q.stop();
});

// ---------- which builds and accounts ask at all (coordinator: the developer's private build only) ----------
const gsquad = JSON.parse(readFileSync(here + (existsSync(here + "core-root/profiles/gsquad.json") ? "core-root/profiles/gsquad.json" : "../profiles/gsquad.json"), "utf8"));
const flavours: [string, Record<string, unknown> | null, boolean][] = [
  ["The developer's private build (no profile)", null, true],
  ["an assembled the developer build (profile red)", { ...gsquad, name: "red", display: "Owner", channel: { kind: "url", url: "https://example.com/own-red/" }, othersShared: "on" }, true],
  ["the G Squad build, signed in with the developer's account", gsquad, false],
  ["Jan's build, signed in with the developer's account", { ...gsquad, name: "jan", display: "Jan", channel: { kind: "url", url: "https://example.com/own-jan/" }, othersShared: "off" }, false],
];
for (const [what, prof, asks] of flavours) {
  await check(`${what}: ${asks ? "asks the Mac to look, once" : "never asks the Mac to look"}`, async () => {
    const mine: Record<string, unknown>[] = [];
    const q = open(a, code188);
    q.page.setBuildForTests(prof ? { profile: prof } : null);
    await openSignedIn(a, q);
    const stop = q.page.startCarryLook((m: Record<string, unknown>) => mine.push(m), () => FixtureDate.now());
    assert.ok(await caughtUp(a, q, () => docsOf(q).has(ids.new1)), "signed in and downloaded");
    if (asks) assert.ok(await until(() => mine.length === 1), `asked ${mine.length}`);
    for (let i = 0; i < 4; i++) { clock += 61_000; await q.v.sync(); await wait(20); }
    assert.equal(mine.filter((m) => m.type === "carry:look").length, asks ? 1 : 0);
    stop(); q.stop();
  });
}
await check("another owner's account (not the developer) never asks the Mac to look, in the developer's build too", async () => {
  const mine: Record<string, unknown>[] = [];
  b.srv.role = "owner";
  const q = open(b, code188);
  await openSignedIn(b, q);
  assert.equal(q.v.vaultStore.get().red, false);
  const stop = q.page.startCarryLook((m: Record<string, unknown>) => mine.push(m), () => FixtureDate.now());
  assert.ok(await caughtUp(b, q, () => docsOf(q).has(otherTask)), "signed in and downloaded");
  for (let i = 0; i < 4; i++) { clock += 61_000; await q.v.sync(); await wait(20); }
  assert.equal(mine.length, 0);
  stop(); q.stop();
});

// ---------- the Tab list's offer (core/carry.ts), pure ----------
const carry = await import("../src/core/carry.ts");
await check("the Mac's message is checked: a sha256 and the file's text, nothing else", async () => {
  assert.deepEqual(carry.cleanCarry({ type: "carry:file", hash: H, text: "x", sid: "u1" }), { hash: H, text: "x", sid: "u1" });
  for (const bad of [null, {}, { type: "carry:file", hash: H.toUpperCase(), text: "x", sid: "u1" }, { type: "carry:file", hash: H, text: "", sid: "u1" }, { type: "carry:file", hash: "1", text: "x", sid: "u1" }, { type: "other", hash: H, text: "x", sid: "u1" },
    { type: "carry:file", hash: H, text: "x" }, { type: "carry:file", hash: H, text: "x", sid: "no spaces" }])
    assert.equal(carry.cleanCarry(bad), null);
});
await check("the offer opens the import screen once, on the next show, and lets go when left or locked", async () => {
  assert.equal(carry.carryShown("u1"), null, "nothing offered");
  carry.offerCarry({ hash: H, text: "x", sid: "u1" });
  assert.equal(carry.carriedNow()?.hash, H);
  assert.equal(carry.carryShown("u1")?.hash, H, "the next show opens it");
  assert.equal(carry.carryShown("u1"), null, "only once");
  assert.equal(carry.carriedNow()?.hash, H, "the screen still has the file");
  carry.dropCarry();
  assert.equal(carry.carriedNow(), null);
  carry.offerCarry({ hash: H, text: "x", sid: "u1" });
  carry.dropCarry();
  assert.equal(carry.carryShown("u1"), null, "dropped before a show: nothing opens");
});
await check("Astra r4 8: the Tab list takes the offer only as a clean message, only unlocked", async () => {
  carry.dropCarry();
  assert.equal(carry.acceptCarry({ type: "carry:file", hash: H, text: "x", sid: "u1" }, false, "u1"), false, "locked: not taken");
  assert.equal(carry.carriedNow(), null);
  assert.equal(carry.acceptCarry({ type: "carry:file", hash: "1", text: "x", sid: "u1" }, true, "u1"), false, "a bad message: not taken");
  assert.equal(carry.carriedNow(), null);
  assert.equal(carry.acceptCarry({ type: "carry:file", hash: H, text: "x", sid: "u1" }, true, "u1"), true, "unlocked: taken");
  assert.equal(carry.carriedNow()?.hash, H);
  carry.dropCarry();
});

// ---------- Master 1.89 keep189 (Astra r5 7): the unlock that asked travels through the whole offer ----------
await check("Astra r5 7: a delayed offer for one unlock never reaches another unlock's list, and is let go when the list moves on", async () => {
  carry.dropCarry();
  assert.equal(carry.acceptCarry({ type: "carry:file", hash: H, text: "x", sid: "unlockA" }, true, "unlockB"), false, "A's offer, B's list: not taken");
  assert.equal(carry.acceptCarry({ type: "carry:file", hash: H, text: "x", sid: "unlockA" }, true, null), false, "no unlock named: not taken");
  assert.equal(carry.carriedNow(), null);
  assert.equal(carry.acceptCarry({ type: "carry:file", hash: H, text: "x", sid: "unlockA" }, true, "unlockA"), true, "A's own list (its mirror a moment behind) takes it");
  carry.carryFor("unlockB");   // B's mirror state arrives
  assert.equal(carry.carriedNow(), null, "let go");
  assert.equal(carry.carryShown("unlockB"), null, "never opened in B");
  carry.offerCarry({ hash: H, text: "x", sid: "unlockA" });
  assert.equal(carry.carryShown("unlockB"), null, "a show of another unlock opens nothing");
  carry.carryFor("unlockA");
  assert.equal(carry.carriedNow()?.sid, "unlockA", "the same unlock keeps it");
  carry.carryFor(null);   // locked
  assert.equal(carry.carriedNow(), null);
  const ps = readFileSync(here + "src/master.ts", "utf8");
  assert.match(ps, /acceptCarry\(m, vaultStore\.get\(\)\.status === "unlocked", mirrorCarrySid\)/, "master.ts names the list's unlock");
  assert.match(ps, /carryFor\(mirrorCarrySid\)/, "master.ts lets go on every mirror state");
  assert.match(ps, /carrySid: unlocked \? unlockToken\(\) : null/, "the main page names its unlock in the mirror state");
});
await check("Astra r5 7: the Mac is told the screen opened only by the main page, only in the unlock the offer was for", async () => {
  const mine: Record<string, unknown>[] = [];
  const q = open(a, code188, mine);
  await openSignedIn(a, q);
  const sidA = q.v.unlockToken();
  assert.ok(sidA, "an unlock id");
  await q.page.localOp(carry.carryOpenedOp({ hash: H, text: "x", sid: sidA }));
  assert.deepEqual(mine.filter((m) => m.type === "carry:opened"), [{ type: "carry:opened", hash: H, sid: sidA }], "this unlock: told");
  q.v.lock(); await wait(20);
  await q.page.localOp(carry.carryOpenedOp({ hash: H, text: "x", sid: sidA }));
  assert.equal(mine.filter((m) => m.type === "carry:opened").length, 1, "locked: not told");
  await openSignedIn(a, q);
  assert.notEqual(q.v.unlockToken(), sidA, "the same account opened again is another unlock");
  await q.page.localOp(carry.carryOpenedOp({ hash: H, text: "x", sid: sidA }));
  assert.equal(mine.filter((m) => m.type === "carry:opened").length, 1, "another unlock: not told (the file comes again)");
  await q.page.localOp({ op: "carryOpened", hash: "1", sid: q.v.unlockToken() });
  assert.equal(mine.filter((m) => m.type === "carry:opened").length, 1, "a bad hash: not told");
  q.stop();
});
await check("Astra r5 7: a found file is imported only in the unlock it was offered to (another unlock adds nothing, asks nothing)", async () => {
  const d = await account(true, rec);
  const mine: Record<string, unknown>[] = [];
  const q = open(d, code188, mine);
  await openSignedIn(d, q);
  assert.ok(await caughtUp(d, q, () => !docsOf(q).has(rec.ids.gone)), "caught up");
  const before = d.srv.log.length;
  await tabImport(q, rec.file, FILE_PASS, Hr, "an-earlier-unlock");
  await wait(300);
  assert.equal(docsOf(q).has(rec.ids.new1) || docsOf(q).has(rec.ids.new2), false, "nothing added");
  assert.equal(d.srv.log.slice(before).filter((x) => x.path.endsWith("/records")).length, 0, "the server is not asked");
  assert.deepEqual(mine.filter((m) => m.type === "carry:done"), []);
  await tabImport(q, rec.file, FILE_PASS, Hr);   // the unlock it was offered to
  assert.ok(docsOf(q).has(rec.ids.new1) && docsOf(q).has(rec.ids.new2), "its own unlock imports it");
  q.stop();
});
await check("Astra fix2 Low 1: a file this Master exports names its version outside the sealed part; a 1.87 export names none, and both open as before", async () => {
  const outer = (t: string) => JSON.parse(t) as { made?: unknown; format?: unknown };
  assert.equal("made" in outer(file187), false, "the 1.87 file names no version (1.87 and 1.88 never did)");
  const q = open(a, code188);
  await openSignedIn(a, q);
  const mine = (await q.page.exportBackup(FILE_PASS)).text;
  q.stop();
  assert.equal(outer(mine).made, "V1.88", "this build's export names the version that wrote it (the bundle's name here)");
  const { openBackup, makeBackup } = await import("../src/core/backup.ts");
  assert.ok((await openBackup(mine, FILE_PASS)).records.length > 0, "and opens as before");
  assert.equal("made" in outer(await makeBackup([], FILE_PASS, { iters: 1000, made: "not a version" })), false, "only a version name is written");
});
await check("same account: the file holds this vault's settings record", async () => {
  assert.equal(carry.sameAccount([{ id: "s1", kind: "settings" }, { id: "t", kind: "todo" }], ["s0", "s1"]), true);
  assert.equal(carry.sameAccount([{ id: "s9", kind: "settings" }, { id: "s1", kind: "todo" }], ["s1"]), false);
  assert.equal(carry.sameAccount([{ id: "t", kind: "todo" }], ["s1"]), false);
});

clearInterval(keepAlive);
console.log(`carry187: ${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
