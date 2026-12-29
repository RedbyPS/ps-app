// Master 1.89 import189: a backup import adds only what the server never had, and nothing it does can drop, overwrite or
// bring back anything (src/localfirst.ts importBackup, src/core/vault.ts importCheck, addFromBackup, settleImport).
// Every backup import finding of the 1.88 Gate 2 review (Astra rounds 2 to 7) is a check here, plus the manager's list:
// a deletion marker on the server, a newer server edit, another owner, an edit during the import's wait, a refusal while
// an edit waits, and a second page importing at the same time.
// Real vault, localfirst, actions and REAL supabase-js in the Master (Mac) build, on two devices (each its own disk, network
// and pages) against one fictional PostgREST and GoTrue in this process. FICTIONAL data only. Needs no other tree (Astra
// r2 12): the backups are made here with the build's own backup code.
// Silent: no audio, no browser, no window, nothing left running.
// Run: node --experimental-strip-types tests/import189.test.ts
import assert from "node:assert/strict";
import { build } from "esbuild";
import { existsSync, readFileSync } from "node:fs";
import { createRequire } from "node:module";
import vm from "node:vm";
import * as C from "../src/core/crypto.ts";
import { makeBackup, newerInBackup, openBackup } from "../src/core/backup.ts";
import { splitTimes } from "../src/core/fieldtimes.ts";
import { RED_PROJECT_URL } from "../src/core/project.ts";

const here = new URL("..", import.meta.url).pathname;
/** IMPORT_ROOT=<another web tree>: the build under test (the base, to see these checks fail there). */
const root = process.env.IMPORT_ROOT ? process.env.IMPORT_ROOT.replace(/\/?$/, "/") : here;
const user = "21111111-2222-4333-8444-555555555555", pass = "fixture only, opens no account";
const FILE_PASS = "fixture backup only: copper meadow 7310 kettle";
const KEY = "sb_publishable_fictional_import189_fixture_key";
const at = "2026-01-01T00:00:00.000Z";

const { outputFiles } = await build({ absWorkingDir: root, nodePaths: [here + "node_modules"], stdin: { resolveDir: root, contents: `
    export * as vault from "./src/core/vault";
    export { addTodo } from "./src/core/actions";
    export { exportBackup, importBackup, localOp, localView } from "./src/localfirst";
  ` }, bundle: true, format: "cjs", platform: "browser", write: false, logLevel: "silent", jsx: "automatic",
  loader: { ".css": "empty", ".png": "empty", ".svg": "empty", ".webp": "empty", ".mp3": "empty", ".wav": "empty" },
  define: { "process.env.NODE_ENV": '"production"', "import.meta.env": JSON.stringify({ MODE: "ps", DEV: false, BASE_URL: "/client/", VITE_SUPABASE_URL: RED_PROJECT_URL, VITE_SUPABASE_KEY: KEY }),
    __MASTER_VERSION__: JSON.stringify({ name: "V1.89", build: "fixture" }),
    __MASTER_BUILD__: JSON.stringify({ flavour: null, core: null, profile: null, features: JSON.parse(readFileSync(root + (existsSync(root + "core-root/features.json") ? "core-root/features.json" : "../features.json"), "utf8")).features, own: null }),
    __MASTER_WHATSNEW__: '""', __WEB_SRC__: '""', __WEB_BUILT__: '""' },
});
const code = new vm.Script(outputFiles[0].text, { filename: "import189.cjs" });

let clock = 0;
class FixtureDate extends Date {
  constructor(...a: unknown[]) { if (a.length === 0) super(Date.now() + clock); else super(...(a as [string])); }
  static now() { return Date.now() + clock; }
}
const wait = (ms = 0) => new Promise<void>((done) => setTimeout(done, ms));
const until = async (f: () => boolean, ms = 6000) => { for (let i = 0; i < ms / 5 && !f(); i++) await wait(5); return f(); };
const b64u = (o: unknown) => Buffer.from(JSON.stringify(o)).toString("base64url");
/** A gate a test opens later: `hold()` makes the next waits stop at it. */
function gate() {
  let open: () => void = () => {}, p: Promise<void> | null = null;
  return { hold() { p = new Promise<void>((r) => { open = r; }); }, release() { p = null; open(); }, get shut() { return p !== null; }, wait: () => p ?? Promise.resolve() };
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

/** The project as PostgREST and GoTrue answer it, shared by every device. */
function fakeServer() {
  const s = { password: "", signIns: 0, tokens: new Set<string>(), keys: null as unknown,
    records: new Map<string, Record<string, unknown>>(),
    /** ids the server refuses (42501, signed in): a row level refusal of an upload holding one of them */
    refuse: new Set<string>(),
    /** runs once the server has answered an id read (Astra r2 2: another device commits right after it) */
    afterIdRead: null as null | (() => Promise<void>),
    /** every record upload waits here first (an upload in flight) */
    posts: gate(),
    /** runs before each record upload is answered, with its number (from 1) and its ids */
    beforePost: null as null | ((nth: number, ids: string[]) => Promise<void>),
    postCount: 0,
    log: [] as { method: string; query: string; prefer: string; ids: string[]; status: number }[] };
  const json = (status: number, body: unknown) => new Response(status === 204 ? null : JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
  const fetchFor = (net: { onLine: boolean }) => async (input: string | URL, init: RequestInit = {}): Promise<Response> => {
    const url = new URL(String(input));
    const method = (init.method || "GET").toUpperCase();
    if (!net.onLine) throw new TypeError("Load failed");
    const h = new Headers(init.headers);
    const withLogin = s.tokens.has((h.get("Authorization") || "").replace(/^Bearer /, ""));
    const path = url.pathname;
    if (path === "/auth/v1/token") {
      s.signIns++;
      const b = JSON.parse(String(init.body || "{}"));
      if (b.password !== s.password) return json(400, { code: "invalid_credentials", error_code: "invalid_credentials", msg: "Invalid login credentials" });
      const exp = Math.floor(FixtureDate.now() / 1000) + 3600;
      const token = `${b64u({ alg: "HS256", typ: "JWT" })}.${b64u({ sub: user, role: "authenticated", aud: "authenticated", exp, iat: exp - 3600, n: s.signIns })}.c2ln`;
      s.tokens.add(token);
      return json(200, { access_token: token, token_type: "bearer", expires_in: 3600, expires_at: exp, refresh_token: "fixture-refresh-" + s.signIns,
        user: { id: user, aud: "authenticated", role: "authenticated", email: b.email, app_metadata: {}, user_metadata: {}, created_at: at } });
    }
    if (path.startsWith("/auth/v1/")) return json(204, null);
    if (path.startsWith("/functions/v1/")) return withLogin ? json(200, { ok: true }) : json(401, { msg: "unauthorized" });
    if (!path.startsWith("/rest/v1/")) return json(404, {});
    const table = path.slice("/rest/v1/".length);
    if (!withLogin) return json(401, { code: "42501", details: null, hint: null, message: `permission denied for table ${table}` });
    const single = (h.get("Accept") || "").includes("vnd.pgrst.object");
    const out = (rows: unknown[]) => (single ? (rows.length ? json(200, rows[0]) : json(406, { code: "PGRST116", message: "no rows" })) : json(200, rows));
    const ids = () => (url.searchParams.get("id") || "").replace(/^in\.\(|\)$/g, "").split(",").map((x) => x.replace(/^"|"$/g, "")).filter(Boolean);
    if (table === "rpc/vault_probe") return json(200, { r: String([...s.records.values()].map((r) => r.updated_at).sort().pop() ?? ""), rfp: String(s.records.size) + ":" + [...s.records.values()].map((r) => r.updated_at).sort().pop(), i: "0", k: "0" });
    if (table === "rpc/vault_role") return json(200, "red");
    if (table.startsWith("rpc/")) return json(200, null);
    if (table === "user_keys") return out(method === "GET" ? [s.keys] : []);
    if (table === "records") {
      // PostgREST: an update with filters (Master 1.89 review 2 High 1, core/vault.ts flush: a copy is replaced only while the
      // server still holds the copy it was merged with). Only a row matching every filter changes; the answer lists it.
      if (method === "PATCH") {
        const id = (url.searchParams.get("id") || "").replace(/^eq\./, ""), at = (url.searchParams.get("updated_at") || "").replace(/^eq\./, "");
        const b = JSON.parse(String(init.body)) as Record<string, unknown>;
        await s.posts.wait();
        const nth = ++s.postCount;
        if (s.beforePost) await s.beforePost(nth, [id]);
        if (!net.onLine) throw new TypeError("Load failed");
        const entry = { method, query: url.search, prefer: h.get("Prefer") || "", ids: [id], status: 200 };
        s.log.push(entry);
        if (s.refuse.has(id)) { entry.status = 403; return json(403, { code: "42501", details: null, hint: null, message: "new row violates row-level security policy for table \"records\"" }); }
        const old = s.records.get(id);
        if (!old || (at && old.updated_at !== at)) return out([]);
        const row = { ...old, ct: b.ct, deleted: b.deleted, updated_at: stamp() };
        s.records.set(id, row);
        const { ct: _ct, ...shown } = row;
        return out([shown]);
      }
      if (method === "POST") {
        const body = JSON.parse(String(init.body)) as Record<string, unknown>[];
        const prefer = h.get("Prefer") || "";
        await s.posts.wait();
        const refused = body.some((r) => s.refuse.has(String(r.id)));   // decided as it arrives
        const nth = ++s.postCount;
        if (s.beforePost) await s.beforePost(nth, body.map((r) => String(r.id)));
        if (!net.onLine) throw new TypeError("Load failed");
        const entry = { method, query: url.search, prefer, ids: body.map((r) => String(r.id)), status: 200 };
        s.log.push(entry);
        if (refused) { entry.status = 403; return json(403, { code: "42501", details: null, hint: null, message: "new row violates row-level security policy for table \"records\"" }); }
        // PostgREST: an upsert merges (ON CONFLICT DO UPDATE); resolution=ignore-duplicates is ON CONFLICT DO NOTHING, and
        // only the rows it inserted come back.
        const skip = prefer.includes("resolution=ignore-duplicates");
        const back = body.filter((r) => !(skip && s.records.has(String(r.id)))).map((r) => { const row = { ...r, author_id: user, updated_at: stamp() }; s.records.set(String(r.id), row); return row; });
        return out(back.map(({ ct: _ct, ...r }) => r));
      }
      const want = url.searchParams.get("id") ? ids() : null;
      s.log.push({ method, query: url.search, prefer: "", ids: want ?? [], status: 200 });
      let all = [...s.records.values()].filter((r) => !want || want.includes(String(r.id)));
      const gt = url.searchParams.get("updated_at");
      if (gt?.startsWith("gt.")) all = all.filter((r) => String(r.updated_at) > gt.slice(3));
      all.sort((a, b) => (String(a.updated_at) < String(b.updated_at) ? -1 : String(a.updated_at) > String(b.updated_at) ? 1 : String(a.id) < String(b.id) ? -1 : 1));
      if (!want && Number(url.searchParams.get("offset") || 0) > 0) return out([]);
      const sel = url.searchParams.get("select") || "";
      const res = out(all.map((r) => (sel === "id" ? { id: r.id } : sel === "id,updated_at,deleted" || sel === "id, updated_at, deleted" ? { id: r.id, updated_at: r.updated_at, deleted: r.deleted } : r)));
      if (want && sel === "id" && s.afterIdRead) { const f = s.afterIdRead; s.afterIdRead = null; await f(); }
      return res;
    }
    return out([]);
  };
  let last = 0;
  /** The server's own time for a write (records_guard sets updated_at := now()): strictly increasing. */
  const stamp = () => { last = Math.max(last + 1, FixtureDate.now()); return new Date(last).toISOString(); };
  return { s, fetchFor, stamp };
}

const srv = fakeServer();
const login = await C.loginEmail(user);
const made = await C.deriveFromPassphrase(pass, user, undefined, true);
const raw = C.b64url(new Uint8Array(await crypto.subtle.exportKey("raw", made.kek)));
const vk = await C.newAesKey();
const kp = await C.newInboxKeypair();
srv.s.password = made.authPassword;
srv.s.keys = { user_id: user, wrapped_vk: await C.wrapKey(made.kek, vk, C.aad.vk), wrapped_vk_prev: null, public_key: kp.publicKey, wrapped_private_key: await C.encryptBytes(vk, kp.privatePkcs8, C.aad.priv) };

/** A device: its own disk (shared by every page opened on it), network and storage. */
function device() {
  const idb = database();
  idb.map("cincee-vault").set(`${login}:meta`, { login, userId: user, role: "owner", primary: true, red: true, keys: srv.s.keys, wsKeys: [], cursor: null, lastSync: null });
  idb.map("cincee-vault").set(`${login}:rows`, {});
  const values = new Map<string, string>();
  const storage = { getItem: (k: string) => values.get(k) ?? null, setItem: (k: string, v: string) => values.set(k, v), removeItem: (k: string) => values.delete(k), key: () => null, length: 0, clear: () => values.clear() };
  return { idb, net: { onLine: true, userAgent: "Macintosh", language: "en-GB" }, storage };
}
type Device = ReturnType<typeof device>;
const pages: { stop: () => void }[] = [];
/** A page of Master on that device. `enc`: its encryption waits there (a change still sealing). */
function open(dev: Device) {
  const ev = new EventTarget();
  const el = () => ({ style: {}, classList: { add() {}, remove() {}, contains: () => false, toggle() {} }, dataset: {}, setAttribute() {}, appendChild() {}, remove() {}, addEventListener() {}, click() {} });
  const doc = Object.assign(new EventTarget(), { visibilityState: "visible", hidden: false, querySelector: () => null, querySelectorAll: () => [], createElement: el, head: el(), body: el(), documentElement: el() });
  const module = { exports: {} as Record<string, any> };
  const timers = new Set<ReturnType<typeof setTimeout>>();
  const enc = gate(), dec = gate();
  let decWaits = 0;
  const subtle = new Proxy(crypto.subtle, { get(t, k) {
    const v = Reflect.get(t, k);
    if (k === "encrypt") return async (...a: Parameters<SubtleCrypto["encrypt"]>) => { const r = await t.encrypt(...a); await enc.wait(); return r; };
    if (k === "decrypt") return async (...a: Parameters<SubtleCrypto["decrypt"]>) => { if (dec.shut) decWaits++; await dec.wait(); return t.decrypt(...a); };
    return typeof v === "function" ? v.bind(t) : v;
  } });
  const cryptoHere = { subtle, getRandomValues: crypto.getRandomValues.bind(crypto), randomUUID: crypto.randomUUID.bind(crypto) };
  class NoSocket { static CONNECTING = 0; static OPEN = 1; static CLOSING = 2; static CLOSED = 3; readyState = 0; binaryType = "arraybuffer"; onopen = null; onclose = null; onerror = null; onmessage = null; send() {} close() { this.readyState = 3; } addEventListener() {} removeEventListener() {} }
  const quiet = { ...console, log() {}, info() {}, warn() {}, error() {} };
  const context = vm.createContext({ module, exports: module.exports, require: createRequire(import.meta.url), console: quiet,
    URL, URLSearchParams, TextEncoder, TextDecoder, ArrayBuffer, Uint8Array, Event, EventTarget, CustomEvent: Event, structuredClone, crypto: cryptoHere, atob, btoa, performance, Date: FixtureDate,
    Headers, Request, Response, AbortController, AbortSignal, Blob, FormData, ReadableStream, WebSocket: NoSocket, queueMicrotask,
    navigator: dev.net, indexedDB: dev.idb, localStorage: dev.storage, sessionStorage: dev.storage, location: new URL("ps://app/client/"), document: doc,
    webkit: { messageHandlers: {} },
    setTimeout: (f: () => void, ms: number) => { const t = setTimeout(f, ms); timers.add(t); return t.unref(); }, clearTimeout,
    setInterval: () => 0, clearInterval: () => {}, requestAnimationFrame: () => 0, cancelAnimationFrame: () => {},
    addEventListener: ev.addEventListener.bind(ev), removeEventListener: ev.removeEventListener.bind(ev), dispatchEvent: ev.dispatchEvent.bind(ev),
    matchMedia: () => ({ matches: false, addEventListener() {}, removeEventListener() {} }),
    fetch: srv.fetchFor(dev.net),
  });
  context.window = context; context.globalThis = context; context.self = context;
  code.runInContext(context);
  const page = module.exports;
  const p = { page, v: page.vault, enc, dec, decWaits: () => decWaits, stop: () => timers.forEach(clearTimeout) };
  pages.push(p);
  return p;
}
type Page = ReturnType<typeof open>;
const docsOf = (p: Page) => p.v.vaultStore.get().docs as Map<string, { kind: string; data: any; pending?: boolean }>;
const pendingOf = (p: Page) => p.v.vaultStore.get().pendingCount as number;
const noteOf = (p: Page) => String(p.page.localView().note ?? "");
async function signIn(p: Page) {
  await p.v.unlockRemembered(user, made.authPassword, raw);
  assert.equal(p.v.vaultStore.get().status, "unlocked");
}
/** Syncs until `ok` holds (each round a little later, so a held change may be tried again). */
async function settle(p: Page, ok: () => boolean, rounds = 40, step = 31_000) {
  for (let i = 0; i < rounds && !ok(); i++) { clock += step; await p.v.sync(); await wait(30); }
  return ok();
}
/** The server's record, opened with the vault key as any device would: its kind and data, or "deleted", or undefined. */
async function onServer(id: string): Promise<any> {
  const r = srv.s.records.get(id);
  if (!r) return undefined;
  if (r.deleted) return "deleted";
  const o = await C.decryptJson<{ kind: string; data: Record<string, unknown> }>(vk, String(r.ct), C.aad.record(id, null));
  const { _t: _a, _d: _b, _h: _c, ...data } = o.data as Record<string, unknown>;
  return { kind: o.kind, ...data };
}
/** Another device's delete of a record, made by hand at `madeAt` (syncmerge's sealed deletion), straight on the server. */
async function deletedElsewhere(id: string, madeAt: number, byHand = true) {
  const ct = await C.encryptJson(vk, byHand ? { kind: "_deleted", data: null, at: madeAt, d: "zzother" } : { kind: "_deleted", data: null, sys: true }, C.aad.record(id, null));
  srv.s.records.set(id, { id, workspace_id: null, author_id: user, ct, deleted: true, updated_at: srv.stamp() });
}
/** A copy written straight on the server by a build that carries no change times (a raw insert). */
async function copyElsewhere(id: string, data: Record<string, unknown>) {
  const ct = await C.encryptJson(vk, { kind: "todo", data }, C.aad.record(id, null));
  srv.s.records.set(id, { id, workspace_id: null, author_id: user, ct, deleted: false, updated_at: srv.stamp() });
}
const uploadsOf = (id: string) => srv.s.log.filter((x) => x.method === "POST" && x.ids.includes(id));
const task = (title: string, extra: Record<string, unknown> = {}) => ({ title, due: null, type: "once", done: false, ...extra });
let n = 0;
const newId = () => `0000${(++n).toString(16).padStart(4, "0")}-1890-4890-8890-${Date.now().toString(16).padStart(12, "0").slice(-12)}`;
/** A backup of this account: its settings record and the given tasks, made with the build's own backup code. */
const backup = (p: Page, recs: { id: string; data: Record<string, unknown> }[]) => {
  const st = [...docsOf(p).values()].find((d) => d.kind === "settings")!;
  return makeBackup([{ id: (st as any).id, kind: "settings", data: st.data }, ...recs.map((r) => ({ id: r.id, kind: "todo", data: r.data }))], FILE_PASS, { iters: 1000 });
};
const importIt = async (p: Page, text: string) => { clock += 1000; await p.page.localOp({ op: "import", text, pass: FILE_PASS }); };

const keepAlive = setInterval(() => {}, 1000);
let passed = 0, failed = 0;
const only = process.env.ONLY;   // a part of a check's name: run only those (the others' order does not matter)
const check = async (name: string, f: () => Promise<void>) => {
  if (only && !name.includes(only)) return;
  try { await f(); passed++; console.log(`ok - ${name}`); }
  catch (e) { failed++; console.log(`not ok - ${name}\n    ${String((e as Error).message || e).split("\n")[0]}`); }
  srv.s.refuse.clear(); srv.s.afterIdRead = null; srv.s.beforePost = null; srv.s.posts.release();
  for (const p of pages) { p.enc.release(); p.dec.release(); }
};

// ---------- the Mac and the phone of one fictional owner, both signed in and synced ----------
const mac = device(), phone = device();
const m = open(mac), ph = open(phone);
await signIn(m);
await m.v.put("settings", { ownerName: "Fixture", tickSound: true }, { ws: null });
await signIn(ph);
assert.ok(await settle(m, () => pendingOf(m) === 0 && srv.s.records.size >= 1, 10, 1000), "fixture: settings synced");
assert.ok(await settle(ph, () => [...docsOf(ph).values()].some((d) => d.kind === "settings"), 10, 1000), "fixture: the phone has them");

await check("the server never had it: added, sealed, insert only, and on the other device", async () => {
  const id = newId();
  await importIt(m, await backup(m, [{ id, data: task("Fictional lost task") }]));
  assert.match(noteOf(m), /^Backup imported: 1 added, 1 already here\.$/);
  assert.ok(await settle(m, () => pendingOf(m) === 0 && !!srv.s.records.get(id)), "up");
  assert.deepEqual(uploadsOf(id).map((x) => x.prefer.includes("resolution=ignore-duplicates")), [true], "one insert only upload");
  assert.ok(!JSON.stringify([...srv.s.records.values()]).includes("Fictional lost"), "no plaintext on the server");
  assert.equal((await onServer(id)).title, "Fictional lost task");
  assert.ok(await settle(ph, () => docsOf(ph).get(id)?.data.title === "Fictional lost task"), "the phone has it");
  assert.equal(docsOf(m).get(id)?.pending, false);
});

await check("manager: a deletion marker on the server: never brought back (asked of the server, not this device's copy)", async () => {
  const id = newId();
  await copyElsewhere(id, task("Fictional task deleted on the phone"));
  await deletedElsewhere(id, FixtureDate.now());
  // This Mac has never downloaded either: only the server knows.
  const before = srv.s.log.length;
  await importIt(m, await backup(m, [{ id, data: task("Fictional task deleted on the phone") }]));
  assert.match(noteOf(m), /^Backup imported: 0 added, 1 already here, 1 skipped\.$/);
  assert.ok(srv.s.log.slice(before).some((x) => x.method === "GET" && x.ids.includes(id)), "the server was asked");
  await settle(m, () => false, 3);
  assert.equal(await onServer(id), "deleted");
  assert.equal(docsOf(m).has(id), false);
  assert.equal(uploadsOf(id).length, 0);
});

await check("manager: a newer edit on the server: never overwritten, and the import adds nothing", async () => {
  const id = newId();
  await copyElsewhere(id, task("Fictional title as the phone changed it"));
  await importIt(m, await backup(m, [{ id, data: task("Fictional old title") }]));
  assert.match(noteOf(m), /^Backup imported: 0 added, 1 already here, 1 skipped\.$/);
  assert.ok(await settle(m, () => docsOf(m).get(id)?.data.title === "Fictional title as the phone changed it"), "this Mac shows the phone's");
  assert.equal((await onServer(id)).title, "Fictional title as the phone changed it");
  assert.equal(uploadsOf(id).length, 0);
});

await check("manager: another owner's backup: refused with the existing words, nothing asked or added", async () => {
  const id = newId();
  const other = await makeBackup([{ id: newId(), kind: "settings", data: { ownerName: "Other fixture" } }, { id, kind: "todo", data: task("Fictional task of another account") }], FILE_PASS, { iters: 1000 });
  const before = srv.s.log.length;
  await importIt(m, other);
  assert.equal(noteOf(m), "Backup imported: 0 added, 0 already here, 1 skipped.");
  assert.equal(docsOf(m).has(id), false);
  assert.equal(srv.s.log.length, before, "no request");
});

await check("Astra r2 2: another device commits a deletion marker and an edit right after the id read: neither is undone", async () => {
  const gone = newId(), edited = newId(), fresh = newId();
  srv.s.afterIdRead = async () => {
    await copyElsewhere(gone, task("Fictional task the phone deleted"));
    await deletedElsewhere(gone, FixtureDate.now());
    await copyElsewhere(edited, task("Fictional title the phone wrote"));
  };
  await importIt(m, await backup(m, [{ id: gone, data: task("Fictional task the phone deleted") }, { id: edited, data: task("Fictional backup title") }, { id: fresh, data: task("Fictional task only the backup has") }]));
  assert.match(noteOf(m), /^Backup imported: 3 added/, "all three were missing when the server was asked");
  assert.ok(await settle(m, () => pendingOf(m) === 0), "settled");
  assert.equal(await onServer(gone), "deleted", "the deletion stands");
  assert.equal((await onServer(edited)).title, "Fictional title the phone wrote", "the phone's edit stands");
  assert.equal((await onServer(fresh)).title, "Fictional task only the backup has");
  assert.equal(docsOf(m).has(gone), false);
  assert.equal(docsOf(m).get(edited)?.data.title, "Fictional title the phone wrote");
  assert.ok(await settle(ph, () => docsOf(ph).has(fresh) && !docsOf(ph).has(gone) && docsOf(ph).get(edited)?.data.title === "Fictional title the phone wrote"), "the phone shows the same");
});

await check("Astra r2 3: a lock and another unlock while the import waits stop it: nothing lands in the vault opened then", async () => {
  const a1 = newId(), a2 = newId();
  const file = await backup(m, [{ id: a1, data: task("Fictional first") }, { id: a2, data: task("Fictional second") }]);
  let switched = false;
  srv.s.afterIdRead = async () => { m.v.lock(); await wait(20); await signIn(m); switched = true; };
  await importIt(m, file);
  assert.ok(switched);
  assert.equal(noteOf(m), "Vault changed.");
  await settle(m, () => false, 3);
  assert.equal(docsOf(m).has(a1) || docsOf(m).has(a2), false, "not in the vault opened after");
  assert.equal(srv.s.records.has(a1) || srv.s.records.has(a2), false);
});

await check("Astra r3 1: a task deleted here before its first upload is not brought back by an older backup", async () => {
  mac.net.onLine = false;
  const id = await m.page.addTodo({ title: "Fictional task deleted before it went up", due: null, type: "once" });
  const file = await backup(m, [{ id, data: task("Fictional task deleted before it went up") }]);
  await m.v.removeByHand(id);
  assert.equal(docsOf(m).has(id), false);
  mac.net.onLine = true;
  await importIt(m, file);
  assert.match(noteOf(m), /^Backup imported: 0 added, 1 already here, 1 skipped\.$/);
  assert.ok(await settle(m, () => pendingOf(m) === 0), "the deletion went up");
  assert.equal(docsOf(m).has(id), false);
  const s = await onServer(id);
  assert.ok(s === undefined || s === "deleted", `on the server: ${JSON.stringify(s)}`);
});

await check("Astra r3 6, r4 3: a signed in refusal never drops an imported task, nor an edit made to it; both go up later", async () => {
  const ids = [newId(), newId(), newId(), newId()];
  srv.s.refuse.add(ids[2]);
  await importIt(m, await backup(m, ids.map((id, i) => ({ id, data: task(`Fictional restored ${i}`) }))));
  assert.match(noteOf(m), /^Backup imported: 4 added/);
  assert.ok(await until(() => [0, 1, 3].every((i) => srv.s.records.has(ids[i])) && uploadsOf(ids[2]).some((x) => x.status === 403)), "three up, one refused");
  assert.equal(docsOf(m).get(ids[2])?.pending, true, "the refused one is kept, waiting");
  await m.v.put("todo", { ...docsOf(m).get(ids[2])!.data, title: "Fictional restored 2, renamed" }, { id: ids[2] });
  // A page reopened on this Mac still has both (the outbox is on disk).
  const again = open(mac);
  await signIn(again);
  assert.equal(docsOf(again).get(ids[2])?.data.title, "Fictional restored 2, renamed");
  again.stop();
  srv.s.refuse.clear();
  assert.ok(await settle(m, () => (srv.s.records.get(ids[2]) !== undefined) && pendingOf(m) === 0), "up once the server takes it");
  assert.equal((await onServer(ids[2])).title, "Fictional restored 2, renamed");
});

await check("Astra r3 7: a large restore asks the server only for the records missing here", async () => {
  const present = Array.from({ length: 120 }, () => newId());
  for (const id of present) await m.v.put("todo", task("Fictional present"), { id, ws: null });
  assert.ok(await settle(m, () => pendingOf(m) === 0), "present ones up");
  const missing = newId();
  const before = srv.s.log.length;
  await importIt(m, await backup(m, [...present.map((id) => ({ id, data: task("Fictional present") })), { id: missing, data: task("Fictional missing") }]));
  const asked = srv.s.log.slice(before).filter((x) => x.method === "GET" && x.ids.length).flatMap((x) => x.ids);
  assert.deepEqual(asked, [missing]);
  assert.match(noteOf(m), /^Backup imported: 1 added, 121 already here\.$/);
});

await check("Astra r5 1, manager: an edit made while the insert waits for its answer, then a refusal: the edit is kept and goes up", async () => {
  const id = newId();
  srv.s.posts.hold();
  srv.s.refuse.add(id);
  const importing = importIt(m, await backup(m, [{ id, data: task("Fictional before the edit") }]));
  assert.ok(await until(() => docsOf(m).has(id)), "added here");
  await wait(600);   // the upload is on its way, waiting for the server
  await m.v.put("todo", { ...docsOf(m).get(id)!.data, title: "Fictional edited while it went up" }, { id });
  srv.s.posts.release();
  await importing;
  assert.ok(await until(() => uploadsOf(id).some((x) => x.status === 403)), "refused");
  await wait(300);
  assert.equal(docsOf(m).get(id)?.data.title, "Fictional edited while it went up");
  srv.s.refuse.clear();
  assert.ok(await settle(m, () => pendingOf(m) === 0 && srv.s.records.has(id)), "up");
  assert.equal((await onServer(id)).title, "Fictional edited while it went up");
});

await check("manager: an edit made while the imported task goes up (then taken) is kept and goes up after it", async () => {
  const id = newId();
  srv.s.posts.hold();
  const importing = importIt(m, await backup(m, [{ id, data: task("Fictional before the edit", { notes: "" }) }]));
  assert.ok(await until(() => docsOf(m).has(id)), "added here");
  await wait(600);   // its insert is on its way, waiting for the server
  await m.v.put("todo", { ...docsOf(m).get(id)!.data, notes: "Fictional note made while it went up" }, { id });
  srv.s.posts.release();
  await importing;
  assert.ok(await settle(m, () => pendingOf(m) === 0, 10, 1000), "settled");
  const s = await onServer(id);
  assert.equal(s.notes, "Fictional note made while it went up");
  assert.equal(docsOf(m).get(id)?.data.notes, "Fictional note made while it went up");
  assert.ok(await settle(ph, () => docsOf(ph).get(id)?.data.notes === "Fictional note made while it went up"), "the phone has the edit");
});

await check("manager: an edit made here while the import asks the server is kept: the backup's older copy never replaces it", async () => {
  const id = await m.page.addTodo({ title: "Fictional task here", due: null, type: "once" });
  assert.ok(await settle(m, () => pendingOf(m) === 0, 10, 1000));
  const fresh = newId();
  srv.s.afterIdRead = async () => { await m.v.put("todo", { ...docsOf(m).get(id)!.data, title: "Fictional title typed during the import" }, { id }); };
  await importIt(m, await backup(m, [{ id, data: task("Fictional task here, older copy") }, { id: fresh, data: task("Fictional missing one") }]));
  assert.match(noteOf(m), /^Backup imported: 1 added, 1 already here, 1 kept as they are on this device\.$/);
  assert.ok(await settle(m, () => pendingOf(m) === 0, 10, 1000));
  assert.equal(docsOf(m).get(id)?.data.title, "Fictional title typed during the import");
  assert.equal((await onServer(id)).title, "Fictional title typed during the import");
});

await check("manager: a refusal of an older copy never holds the newer edit: it goes up at once, not after the wait", async () => {
  // The batch upload is refused, so the record is tried alone; the edit is saved while that try waits for its answer.
  const id = newId(), other = newId();
  srv.s.refuse.add(id);
  let edited = false;
  srv.s.beforePost = async (_nth, ids) => {
    if (ids.length !== 1 || ids[0] !== id || edited) return;
    edited = true;
    await m.v.put("todo", { ...docsOf(m).get(id)!.data, title: "Fictional newer copy" }, { id });
    srv.s.refuse.delete(id);   // this try is still refused (decided as it arrived); the newer copy would be taken
  };
  await importIt(m, await backup(m, [{ id, data: task("Fictional first copy") }, { id: other, data: task("Fictional other") }]));
  assert.ok(await until(() => edited && uploadsOf(id).filter((x) => x.status === 403).length >= 2), "the batch and the single try were refused");
  clock += 2000;   // well inside the one minute hold a refusal gets
  await m.v.sync();
  assert.ok(await until(() => srv.s.records.has(id) && pendingOf(m) === 0, 3000), "the newer copy went up without waiting");
  assert.equal((await onServer(id)).title, "Fictional newer copy");
});

await check("Astra r6 2, r7 1: the phone has the task by the retry while an edit is still sealing: no title of the phone's is overwritten", async () => {
  // The phone imported the same backup earlier, and renamed the task after the Mac's edit was made.
  const id = newId();
  const file = await backup(m, [{ id, data: task("Fictional shared title", { notes: "" }) }]);
  srv.s.refuse.add(id);
  await importIt(m, file);
  assert.ok(await until(() => uploadsOf(id).some((x) => x.status === 403)), "refused");
  srv.s.refuse.clear();   // the Mac's copy waits a minute before its next try
  m.enc.hold();
  const edit = m.v.put("todo", { ...docsOf(m).get(id)!.data, notes: "Fictional note made on the Mac" }, { id });
  await wait(50);
  await importIt(ph, file);
  assert.ok(await settle(ph, () => srv.s.records.has(id) && pendingOf(ph) === 0, 10, 1000), "the phone's import went up");
  clock += 5000;
  await ph.v.put("todo", { ...docsOf(ph).get(id)!.data, title: "Fictional title the phone wrote later" }, { id });
  assert.ok(await settle(ph, () => pendingOf(ph) === 0, 10, 1000));
  clock += 61_000;
  const retry = m.v.sync();
  await wait(50);
  m.enc.release();   // the edit finishes sealing last
  await edit; await retry;
  assert.ok(await settle(m, () => pendingOf(m) === 0), "settled");
  const s = await onServer(id);
  assert.equal(s.title, "Fictional title the phone wrote later", "the phone's newer title stands");
  assert.equal(s.notes, "Fictional note made on the Mac", "the Mac's note is kept");
  assert.ok(await settle(ph, () => docsOf(ph).get(id)?.data.notes === "Fictional note made on the Mac"), "the phone shows both");
  assert.equal(docsOf(m).get(id)?.data.title, "Fictional title the phone wrote later");
});

await check("Astra r7 1: a deletion marker by the retry while an edit is still sealing: the deletion made later stands", async () => {
  const id = newId();
  const file = await backup(m, [{ id, data: task("Fictional task deleted on the phone later") }]);
  srv.s.refuse.add(id);
  await importIt(m, file);
  assert.ok(await until(() => uploadsOf(id).some((x) => x.status === 403)), "refused");
  m.enc.hold();
  const edit = m.v.put("todo", { ...docsOf(m).get(id)!.data, notes: "Fictional note made before the delete" }, { id });
  await wait(50);
  clock += 5000;
  await copyElsewhere(id, task("Fictional task deleted on the phone later"));
  await deletedElsewhere(id, FixtureDate.now());   // the phone's delete, made after the Mac's edit
  srv.s.refuse.clear();
  clock += 61_000;
  const retry = m.v.sync();
  await wait(50);
  m.enc.release();
  await edit; await retry;
  assert.ok(await settle(m, () => pendingOf(m) === 0), "settled");
  assert.equal(await onServer(id), "deleted", "still deleted on the server");
  assert.equal(docsOf(m).has(id), false, "and here");
});

await check("Astra r7 1 (other order): an edit made after the phone's delete brings the task back with the edit, as for any task", async () => {
  const id = newId();
  srv.s.refuse.add(id);
  await importIt(m, await backup(m, [{ id, data: task("Fictional task the phone deleted first") }]));
  assert.ok(await until(() => uploadsOf(id).some((x) => x.status === 403)), "refused");
  // Meanwhile the phone imported it too and deleted it by hand, a minute before the Mac's edit below.
  await copyElsewhere(id, task("Fictional task the phone deleted first"));
  await deletedElsewhere(id, FixtureDate.now() - 60_000);
  await m.v.put("todo", { ...docsOf(m).get(id)!.data, notes: "Fictional note made after the delete" }, { id });
  srv.s.refuse.clear();
  assert.ok(await settle(m, () => pendingOf(m) === 0), "settled");
  const s = await onServer(id);
  assert.equal(s?.notes, "Fictional note made after the delete", `back with the edit: ${JSON.stringify(s)}`);
});

await check("an edit saved while the server's deletion is being settled is judged by time, never dropped with it", async () => {
  const id = newId();
  srv.s.refuse.add(id);
  await importIt(m, await backup(m, [{ id, data: task("Fictional task deleted on the phone", { notes: "" }) }]));
  assert.ok(await until(() => uploadsOf(id).some((x) => x.status === 403)), "refused");
  srv.s.refuse.clear();
  await copyElsewhere(id, task("Fictional task deleted on the phone", { notes: "" }));
  await deletedElsewhere(id, FixtureDate.now() - 60_000);   // a minute before the edit below
  clock += 61_000;
  const waits = m.decWaits();
  m.dec.hold();   // the next sync finds the server's copy (its download or the declined upload) and opens it to settle
  const retry = m.v.sync();
  assert.ok(await until(() => m.decWaits() > waits), "the settling is opening the server's copy");
  const edit = m.v.put("todo", { ...docsOf(m).get(id)!.data, notes: "Fictional note made after the delete" }, { id });
  await wait(50);
  m.dec.release();
  await edit; await retry;
  assert.ok(await settle(m, () => pendingOf(m) === 0), "settled");
  const s = await onServer(id);
  assert.equal(s?.notes, "Fictional note made after the delete", `back with the edit: ${JSON.stringify(s)}`);
});

await check("Astra r6 3: a deletion of an imported task, refused, survives a restart, and the backup again does not bring it back", async () => {
  const id = newId(), keep = newId();
  const file = await backup(m, [{ id, data: task("Fictional task deleted after its import") }, { id: keep, data: task("Fictional task kept") }]);
  srv.s.refuse.add(id);
  await importIt(m, file);
  await m.v.removeByHand(id);
  assert.ok(await until(() => uploadsOf(id).some((x) => x.status === 403)), "refused");
  const again = open(mac);
  await signIn(again);
  assert.equal(docsOf(again).has(id), false, "still deleted after a restart");
  assert.ok(pendingOf(again) >= 1, "the deletion waits");
  await importIt(again, file);
  assert.equal(docsOf(again).has(id), false, "the backup again does not bring it back");
  srv.s.refuse.clear();
  assert.ok(await settle(again, () => pendingOf(again) === 0), "up");
  const s = await onServer(id);
  assert.ok(s === undefined || s === "deleted", `never live on the server: ${JSON.stringify(s)}`);
  again.stop();
  await settle(m, () => !docsOf(m).has(id));
});

await check("manager: a second page importing the same backup at the same time: each task once, and a page's later edit is not overwritten", async () => {
  const ids = [newId(), newId()];
  const file = await backup(m, ids.map((id, i) => ({ id, data: task(`Fictional twice imported ${i}`) })));
  const second = open(mac);
  await signIn(second);
  srv.s.posts.hold();
  const one = importIt(m, file), two = importIt(second, file);
  assert.ok(await until(() => ids.every((id) => docsOf(m).has(id) && docsOf(second).has(id))), "both pages added them");
  srv.s.posts.release();
  await one; await two;
  assert.ok(await settle(m, () => ids.every((id) => srv.s.records.has(id)) && pendingOf(m) === 0, 10, 1000), "up from the first");
  await m.v.put("todo", { ...docsOf(m).get(ids[0])!.data, title: "Fictional renamed on the first page" }, { id: ids[0] });
  assert.ok(await settle(m, () => pendingOf(m) === 0, 10, 1000));
  assert.ok(await settle(second, () => pendingOf(second) === 0 && docsOf(second).get(ids[0])?.data.title === "Fictional renamed on the first page"), "the second page settles on it");
  assert.equal((await onServer(ids[0])).title, "Fictional renamed on the first page");
  assert.ok(uploadsOf(ids[0]).every((x) => x.prefer.includes("resolution=ignore-duplicates") || x.ids.length), "");
  second.stop();
});

await check("manager: the Mac and the phone import the same backup at once and the phone edits: both end with the same list", async () => {
  const id = newId();
  const file = await backup(m, [{ id, data: task("Fictional on both", { notes: "" }) }]);
  srv.s.posts.hold();
  const one = importIt(m, file), two = importIt(ph, file);
  assert.ok(await until(() => docsOf(m).has(id) && docsOf(ph).has(id)));
  await ph.v.put("todo", { ...docsOf(ph).get(id)!.data, notes: "Fictional phone note" }, { id });
  await m.v.put("todo", { ...docsOf(m).get(id)!.data, done: true }, { id });
  srv.s.posts.release();
  await one; await two;
  for (let i = 0; i < 6; i++) { await settle(m, () => pendingOf(m) === 0, 5, 2000); await settle(ph, () => pendingOf(ph) === 0, 5, 2000); }
  const s = await onServer(id);
  assert.equal(s.notes, "Fictional phone note");
  assert.equal(s.done, true);
  assert.ok(await settle(m, () => docsOf(m).get(id)?.data.notes === "Fictional phone note" && docsOf(m).get(id)?.data.done === true), "Mac");
  assert.ok(await settle(ph, () => docsOf(ph).get(id)?.data.notes === "Fictional phone note" && docsOf(ph).get(id)?.data.done === true), "phone");
});

await check("an unedited import against a copy with no change times (an older build's): the server's copy wins", async () => {
  const id = newId();
  srv.s.afterIdRead = async () => { await copyElsewhere(id, task("Fictional title from an older build")); };
  await importIt(m, await backup(m, [{ id, data: task("Fictional backup title") }]));
  assert.ok(await settle(m, () => pendingOf(m) === 0), "settled");
  assert.equal((await onServer(id)).title, "Fictional title from an older build");
  assert.equal(docsOf(m).get(id)?.data.title, "Fictional title from an older build");
  assert.equal(uploadsOf(id).filter((x) => !x.prefer.includes("resolution=ignore-duplicates")).length, 0, "never an ordinary upload over it");
});

// ---------- Review fixes 2 (Astra early review Medium 3): a field the backup proves newer is recovered ----------
/** A Mac renamed a synced task offline, exported, and was lost (its change never went up). */
async function lostMacExport(title: string, renamed: string, extra: Record<string, unknown> = {}) {
  const lost = device(), l = open(lost);
  await signIn(l);
  const id = await l.page.addTodo({ title, due: null, type: "once", ...extra });
  assert.ok(await settle(l, () => pendingOf(l) === 0 && srv.s.records.has(id), 10, 1000), "synced first");
  assert.ok(await settle(ph, () => docsOf(ph).get(id)?.data.title === title, 10, 1000), "the phone has it");
  lost.net.onLine = false;
  clock += 60_000;
  await l.v.put("todo", { ...docsOf(l).get(id)!.data, title: renamed }, { id });
  const { text } = await l.page.exportBackup(FILE_PASS);
  l.stop();   // the Mac is gone: its rename never reached the server
  return { id, text };
}
await check("review 2 M3: a rename made offline on a lost device comes back from its backup (its time proves it newer)", async () => {
  const { id, text } = await lostMacExport("Fictional title before", "Fictional title renamed offline");
  const inFile = (await openBackup(text, FILE_PASS)).records.find((r) => r.id === id)!;
  assert.equal(typeof (inFile.data as Record<string, unknown>)._h, "string", "the export carries the sealed times");
  assert.equal((await onServer(id)).title, "Fictional title before");
  await importIt(ph, text);
  assert.match(noteOf(ph), /^Backup imported: 1 added, \d+ already here\.$/, "counted as added, not kept");
  assert.ok(await settle(ph, () => pendingOf(ph) === 0, 10, 1000), "settled");
  assert.equal((await onServer(id)).title, "Fictional title renamed offline", "on the server");
  assert.equal(docsOf(ph).get(id)?.data.title, "Fictional title renamed offline", "on the phone");
  assert.ok(await settle(m, () => docsOf(m).get(id)?.data.title === "Fictional title renamed offline"), "and on the Mac");
  const s = await onServer(id);
  assert.equal(s.title, "Fictional title renamed offline");
});
await check("review 2 M3: a change on the server made after the rename stays; a different field changed after it stays too", async () => {
  const { id, text } = await lostMacExport("Fictional title two", "Fictional title renamed offline two", { notes: "" });
  clock += 60_000;
  await ph.v.put("todo", { ...docsOf(ph).get(id)!.data, notes: "Fictional phone note made after the rename" }, { id });
  assert.ok(await settle(ph, () => pendingOf(ph) === 0, 10, 1000));
  const { id: id2, text: text2 } = await lostMacExport("Fictional title three", "Fictional title renamed offline three");
  clock += 60_000;
  await ph.v.put("todo", { ...docsOf(ph).get(id2)!.data, title: "Fictional title the phone wrote later" }, { id: id2 });
  assert.ok(await settle(ph, () => pendingOf(ph) === 0, 10, 1000));
  await importIt(ph, text);
  await importIt(ph, text2);
  assert.ok(await settle(ph, () => pendingOf(ph) === 0, 10, 1000), "settled");
  const s = await onServer(id), s2 = await onServer(id2);
  // 1.90 Gate 2 r1 finding 1: the server's copy was saved after the rename, and a field with no time there has an
  // unknown history (a 1.89 device may have changed it): the server's upload time is its floor, so the server's stays.
  assert.equal(s.title, "Fictional title two", "a field with no time on a copy saved after the rename stays the server's");
  assert.equal(s.notes, "Fictional phone note made after the rename", "the phone's later note stays");
  assert.equal(s2.title, "Fictional title the phone wrote later", "the phone's later rename stays");
});
await check("review 2 M3: a deletion on the server stays, and an old file with no times keeps the copy here", async () => {
  const { id, text } = await lostMacExport("Fictional title four", "Fictional title renamed offline four");
  clock += 60_000;
  await ph.v.removeByHand(id);
  assert.ok(await settle(ph, () => pendingOf(ph) === 0 && srv.s.records.get(id)?.deleted === true, 10, 1000), "deleted");
  await importIt(ph, text);
  await settle(ph, () => false, 3, 1000);
  assert.equal(await onServer(id), "deleted");
  assert.equal(docsOf(ph).has(id), false);
  const keep = await ph.page.addTodo({ title: "Fictional kept title", due: null, type: "once" });
  assert.ok(await settle(ph, () => pendingOf(ph) === 0, 10, 1000));
  await importIt(ph, await backup(ph, [{ id: keep, data: task("Fictional title from an old file") }]));
  assert.match(noteOf(ph), /^Backup imported: 0 added, 1 already here, 1 kept as they are on this device\.$/);
  await settle(ph, () => false, 3, 1000);
  assert.equal((await onServer(keep)).title, "Fictional kept title");
});
await check("review 2 M3: the rule itself: untrusted times never win, an older build's copy counts to its upload, no time past now", async () => {
  const file = { data: { title: "B", notes: "n" }, times: { t: { title: 2000 }, ok: true } };
  assert.equal(newerInBackup({ ...file, times: { ...file.times, ok: false } }, { data: { title: "S", notes: "n" }, times: null, at: 1000 }, 10_000), null, "a file's times that do not fit its fields");
  assert.equal(newerInBackup(file, { data: { title: "S", notes: "n" }, times: null, at: 3000 }, 10_000), null, "an older build's copy uploaded after the change");
  assert.deepEqual(newerInBackup(file, { data: { title: "S", notes: "n" }, times: null, at: 1000 }, 10_000)?.data, { title: "B", notes: "n" }, "uploaded before it");
  assert.deepEqual(newerInBackup(file, { data: { title: "S", notes: "x" }, times: { t: {}, ok: true }, at: 1500 }, 10_000)?.data, { title: "B", notes: "x" }, "a field with no time on a timed copy uploaded before the change");
  assert.equal(newerInBackup(file, { data: { title: "S", notes: "x" }, times: { t: {}, ok: true }, at: 9000 }, 10_000), null, "finding 1: a field with no time on a timed copy uploaded after it (unknown history)");
  assert.equal(newerInBackup(file, { data: { title: "S", notes: "x" }, times: { t: { notes: 8000 }, ok: true }, at: 9000 }, 10_000), null, "finding 1: a later timed save of another field does not make the field's history known");
  assert.equal(newerInBackup(file, { data: { title: "S", notes: "x" }, times: { t: {}, ok: true }, at: NaN }, 10_000), null, "an unreadable upload time lets no field without a time win");
  assert.equal(newerInBackup(file, { data: { title: "S", notes: "n" }, times: { t: { title: 2500 }, ok: true }, at: 9000 }, 10_000), null, "the server's own later time");
  assert.equal(newerInBackup({ ...file, times: { t: { title: 50_000 }, ok: true } }, { data: { title: "S", notes: "n" }, times: { t: { title: 20_000 }, ok: true }, at: 30_000 }, 10_000), null, "a time past now counts as now");
});

/** A save by Master 1.89 (no change times) of the server's copy: it spreads the record, so the three keys stay as they
 *  were, but it cannot update the check value, so none of the copy's times is trusted any more. */
async function edit189(id: string, patch: Record<string, unknown>) {
  const r = srv.s.records.get(id)!;
  const o = await C.decryptJson<{ kind: string; data: Record<string, unknown> }>(vk, String(r.ct), C.aad.record(id, null));
  const ct = await C.encryptJson(vk, { kind: o.kind, data: { ...o.data, ...patch } }, C.aad.record(id, null));
  srv.s.records.set(id, { ...r, ct, updated_at: srv.stamp() });
}
/** The server copy's change times as a timed build reads them. */
async function serverTimes(id: string) {
  const r = srv.s.records.get(id)!;
  const o = await C.decryptJson<{ kind: string; data: Record<string, unknown> }>(vk, String(r.ct), C.aad.record(id, null));
  return splitTimes(o.data).times;
}
/** A lost Mac: a synced task changed offline with `patch`, then exported (the change never reached the server). */
async function lostMacChange(fields: Record<string, unknown>, patch: Record<string, unknown>) {
  const lost = device(), l = open(lost);
  await signIn(l);
  const id = await l.page.addTodo({ due: null, type: "once", ...fields });
  assert.ok(await settle(l, () => pendingOf(l) === 0 && srv.s.records.has(id), 10, 1000), "synced first");
  assert.ok(await settle(ph, () => docsOf(ph).get(id)?.data.title === fields.title, 10, 1000), "the phone has it");
  lost.net.onLine = false;
  clock += 60_000;
  await l.v.put("todo", { ...docsOf(l).get(id)!.data, ...patch }, { id });
  const { text } = await l.page.exportBackup(FILE_PASS);
  l.stop();
  return { id, text };
}
for (const [field, inBackup, by189, later] of [
  ["title", { title: "Fictional mixed title from the backup" }, { title: "Fictional mixed title a 1.89 device wrote" }, { due: "2026-02-03" }],
  ["due", { due: "2026-02-01" }, { due: "2026-02-09" }, { title: "Fictional mixed due renamed on 1.90" }],
] as const) {
  await check(`1.90 Gate 2 r1 finding 1: a 1.90 backup, a 1.89 change of the ${field}, then a 1.90 save of another field: the backup's older ${field} never goes over it`, async () => {
    const { id, text } = await lostMacChange({ title: `Fictional mixed ${field}`, due: "2026-01-20" }, inBackup);   // 09:00 in the reviewer's words
    clock += 60_000;
    await edit189(id, by189);   // 10:00: a Stardust device
    assert.ok(await settle(ph, () => docsOf(ph).get(id)?.data[field] === (by189 as Record<string, unknown>)[field], 10, 1000), "the phone has the 1.89 change");
    clock += 60_000;
    await ph.v.put("todo", { ...docsOf(ph).get(id)!.data, ...later }, { id });   // 11:00: a Nebula device changes only another field
    assert.ok(await settle(ph, () => pendingOf(ph) === 0, 10, 1000), "saved");
    const t = await serverTimes(id);
    assert.ok(t?.ok && typeof t.t[Object.keys(later)[0]] === "number" && t.t[field] === undefined, `the reviewer's server copy: a valid check, a time for the other field, none for the ${field} (${JSON.stringify(t)})`);
    await importIt(ph, text);
    assert.ok(await settle(ph, () => pendingOf(ph) === 0, 10, 1000), "settled");
    const s = await onServer(id);
    assert.equal(s[field], (by189 as Record<string, unknown>)[field], `the 1.89 ${field} stays on the server`);
    assert.equal(s[Object.keys(later)[0]], Object.values(later)[0], "the 1.90 change stays");
    assert.equal(docsOf(ph).get(id)?.data[field], (by189 as Record<string, unknown>)[field], "and on the phone");
  });
}
await check("1.90 Gate 2 r1 finding 2: a backup never replaces the mini task list: another device's added mini task stays", async () => {
  const A = { id: "sub-a-fixture", title: "Fictional mini A", done: false };
  const lost = device(), l = open(lost);
  await signIn(l);
  const id = await l.page.addTodo({ title: "Fictional with mini tasks", due: null, type: "once" });
  await l.v.put("todo", { ...docsOf(l).get(id)!.data, subtasks: [A] }, { id });
  assert.ok(await settle(l, () => pendingOf(l) === 0, 10, 1000), "synced first");
  assert.ok(await settle(ph, () => docsOf(ph).get(id)?.data.subtasks?.length === 1, 10, 1000), "the phone has mini task A");
  lost.net.onLine = false;   // the second device, still offline
  clock += 60_000;
  const B = { id: "sub-b-fixture", title: "Fictional mini B added on the phone", done: false };
  await ph.v.put("todo", { ...docsOf(ph).get(id)!.data, subtasks: [...docsOf(ph).get(id)!.data.subtasks, B] }, { id });   // 10:00
  assert.ok(await settle(ph, () => pendingOf(ph) === 0, 10, 1000), "B synced");
  clock += 60_000;
  await l.v.put("todo", { ...docsOf(l).get(id)!.data, subtasks: [{ ...A, title: "Fictional mini A renamed offline" }] }, { id });   // 11:00
  const { text } = await l.page.exportBackup(FILE_PASS);
  l.stop();
  const inFile = (await openBackup(text, FILE_PASS)).records.find((r) => r.id === id)!;
  assert.equal(((inFile.data as Record<string, unknown>)._t as Record<string, number>).subtasks > 0, true, "the backup stamps the list itself, later than the phone's");
  await importIt(ph, text);
  assert.ok(await settle(ph, () => pendingOf(ph) === 0, 10, 1000), "settled");
  const s = await onServer(id);
  assert.deepEqual(s.subtasks.map((x: { id: string }) => x.id), [A.id, B.id], "B stays on the server");
  assert.equal(s.subtasks[0].title, "Fictional mini A", "mini tasks are not recovered from a backup (the server's list stays)");
  assert.deepEqual(docsOf(ph).get(id)?.data.subtasks.map((x: { id: string }) => x.id), [A.id, B.id], "and on the phone");
});
await check("1.90 Gate 2 r1 finding 2: the rule itself: a list of items with ids is never taken from a backup", async () => {
  const file = { data: { title: "B", subtasks: [{ id: "a", title: "A2" }] }, times: { t: { title: 2000, subtasks: 3000 }, ok: true } };
  const m2 = newerInBackup(file, { data: { title: "S", subtasks: [{ id: "a", title: "A" }, { id: "b", title: "B" }] }, times: { t: { subtasks: 1000 }, ok: true }, at: 1000 }, 10_000);
  assert.deepEqual(m2?.data, { title: "B", subtasks: [{ id: "a", title: "A" }, { id: "b", title: "B" }] }, "the title is recovered, the list stays the server's");
  assert.equal(m2?.times.t.subtasks, 1000, "with the server's time");
  assert.equal(newerInBackup({ data: { subtasks: [{ id: "a", title: "A2" }] }, times: { t: { subtasks: 3000 }, ok: true } }, { data: {}, times: { t: {}, ok: true }, at: 1000 }, 10_000), null, "not even where the server has none");
});

await check("review 2 M3: a change still waiting here is kept as it is", async () => {
  const { id, text } = await lostMacExport("Fictional title five", "Fictional title renamed offline five");
  phone.net.onLine = false;
  clock += 60_000;
  await ph.v.put("todo", { ...docsOf(ph).get(id)!.data, title: "Fictional title typed on the phone" }, { id });
  phone.net.onLine = true;
  await importIt(ph, text);
  assert.ok(await settle(ph, () => pendingOf(ph) === 0, 10, 1000));
  assert.equal((await onServer(id)).title, "Fictional title typed on the phone");
});

await check("offline: nothing is added and the note says Offline", async () => {
  const id = newId();
  const file = await backup(m, [{ id, data: task("Fictional offline") }]);
  mac.net.onLine = false;
  await importIt(m, file);
  mac.net.onLine = true;
  assert.equal(noteOf(m), "Offline");
  assert.equal(docsOf(m).has(id), false);
});

await check("source: the import has no flag on the outbox; conflicts are decided in settleImport only", async () => {
  const v = readFileSync(root + "src/core/vault.ts", "utf8");
  assert.doesNotMatch(v, /\binsert\?: |\bedited\?: |(opts|mine|m|row|r)\.(insert|edited)\b/, "no Row.insert, Row.edited or PutOptions.insert");
  assert.match(v, /upsert\(b, \{ onConflict: "id", ignoreDuplicates: true \}\)/, "insert only (since review 2 High 1 every upsert is)");
  assert.match(v, /if \(outbox\.get\(r\.id\)\?\.updated_at === IMPORT_BASE\) \{ await settleImport\(r, current\)/, "a download decides through settleImport");
  assert.match(v, /if \(declined\.size\) await settleDeclined\(/, "a declined upload too");
  assert.match(v, /if \(forGood \|\| isQuotaRefusal\(e2\)\) \{ if \(outbox\.get\(row\.id\) !== row\) continue;/, "a refusal holds only the copy it answered");
});

clearInterval(keepAlive);
for (const p of pages) p.stop();
console.log(`import189: ${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
