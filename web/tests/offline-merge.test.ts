// Master 1.88 offline1 (the developer, 11 Dec 2026): any change made on one device while another is offline, signed out or on another
// version is kept on disk and merged when that device next syncs, so the Mac and the phone never show two different lists.
// Two simulated devices: a Mac (the Master build) and a phone (the Master GOS build), each with its own IndexedDB and network, one
// fictional project. Real vault, real actions and REAL supabase-js; only fetch is fictional (a small PostgREST and GoTrue
// with the records rules: author only, server times, upsert, insert only, a refusal switch). The update check opens a store
// the 1.87 Hush build wrote (~/Projects/.worktrees/ps187-int/web, skipped with a note when that tree is missing).
// FICTIONAL data only. Silent: no audio, no browser, no Mac or phone app, nothing left running.
// Run: node --experimental-strip-types tests/offline-merge.test.ts
// OFFLINE_ROOT=<another web tree> runs the same checks on that tree (the 1.88 tip before offline1 fails some).
import assert from "node:assert/strict";
import { build } from "esbuild";
import { existsSync, readFileSync } from "node:fs";
import { createRequire } from "node:module";
import vm from "node:vm";
import * as C from "../src/core/crypto.ts";
import { RED_PROJECT_URL } from "../src/core/project.ts";

const here = new URL("..", import.meta.url).pathname;
const root = process.env.OFFLINE_ROOT ? process.env.OFFLINE_ROOT.replace(/\/?$/, "/") : here;
const root187 = process.env.OFFLINE_187 ?? `${process.env.HOME}/Projects/.worktrees/ps187-int/web/`;
const KEY = "sb_publishable_fictional_offline_fixture_key";
const BASE = Date.parse("2026-03-02T09:00:00.000Z");

async function bundle(tree: string, mode: "ps" | "gos") {
  const { outputFiles } = await build({ absWorkingDir: tree, nodePaths: [here + "node_modules"], stdin: { resolveDir: tree, contents: `
    export * as vault from "./src/core/vault";
    export { addTodo, updateTodo, setTodoDone, deleteTodo } from "./src/core/actions";
  ` }, bundle: true, format: "cjs", platform: "browser", write: false, logLevel: "silent", jsx: "automatic",
    loader: { ".css": "empty", ".png": "empty", ".svg": "empty", ".webp": "empty", ".mp3": "empty", ".wav": "empty" },
    define: { "process.env.NODE_ENV": '"production"', "import.meta.env": JSON.stringify({ MODE: mode, DEV: false, BASE_URL: "/client/", VITE_SUPABASE_URL: RED_PROJECT_URL, VITE_SUPABASE_KEY: KEY }),
      __MASTER_VERSION__: JSON.stringify({ name: "V1.88", build: "fixture" }),
      __MASTER_BUILD__: JSON.stringify({ flavour: null, core: null, profile: null, features: JSON.parse(readFileSync(tree + (existsSync(tree + "core-root/features.json") ? "core-root/features.json" : "../features.json"), "utf8")).features, own: null }),
      __MASTER_WHATSNEW__: '""', __WEB_SRC__: '""', __WEB_BUILT__: '""' },
  });
  return new vm.Script(outputFiles[0].text, { filename: `offline-${mode}.cjs` });
}

/** One device's IndexedDB, in memory. `strict` lists the keys written with durability "strict". */
function database() {
  const stores = new Map<string, Map<string, unknown>>();
  const strict = new Set<string>();
  const map = (name: string) => { if (!stores.has(name)) stores.set(name, new Map()); return stores.get(name)!; };
  return { map, strict, open(name: string) {
    const m = map(name);
    const request = { onsuccess: () => {}, onupgradeneeded: null, result: { close() {}, objectStoreNames: { contains: () => true }, createObjectStore() {}, transaction(_s: string, _mode?: string, opts?: { durability?: string }) {
      const tx = { oncomplete: () => {}, onerror: () => {}, objectStore: () => ({
        get(key: string) { const q = { onsuccess: () => {}, result: structuredClone(m.get(key)) }; queueMicrotask(() => q.onsuccess()); return q; },
        put(value: unknown, key: string) { m.set(key, structuredClone(value)); if (opts?.durability === "strict") strict.add(key); return {}; },
        delete(key: string) { m.delete(key); },
      }) };
      queueMicrotask(() => tx.oncomplete());
      return tx;
    } } };
    queueMicrotask(() => request.onsuccess());
    return request;
  } };
}

type Account = { user: string; pass: string; email: string; authPassword: string; raw: string; keys: Record<string, unknown> };
async function account(user: string): Promise<Account> {
  const pass = "fixture only, opens no account " + user.slice(0, 4);
  const email = await C.loginEmail(user);
  const { authPassword, kek } = await C.deriveFromPassphrase(pass, user, undefined, true);
  const raw = C.b64url(new Uint8Array(await crypto.subtle.exportKey("raw", kek)));
  const vk = await C.newAesKey();
  const kp = await C.newInboxKeypair();
  const keys = { user_id: user, wrapped_vk: await C.wrapKey(kek, vk, C.aad.vk), wrapped_vk_prev: null, public_key: kp.publicKey, wrapped_private_key: await C.encryptBytes(vk, kp.privatePkcs8, C.aad.priv) };
  return { user, pass, email, authPassword, raw, keys };
}

type Rec = { id: string; workspace_id: null; author_id: string; ct: string; deleted: boolean; updated_at: string };
/** The fictional project: GoTrue sign in, records with the 001/025 rules (author only, server times), the probe. */
function project(accounts: Account[]) {
  const s = { records: new Map<string, Rec>(), tokens: new Map<string, string>(), tick: 0, refuse: new Set<string>(),
    log: [] as { path: string; method: string; user: string | null; status: number; ids?: string[] }[] };
  const json = (status: number, body: unknown) => new Response(status === 204 ? null : JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
  const b64u = (o: unknown) => Buffer.from(JSON.stringify(o)).toString("base64url");
  // Master 1.89 syncmerge: the server's clock runs with the devices' (it was an hour ahead and a second a write, which the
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
  const context = vm.createContext({ module, exports: module.exports, require: createRequire(import.meta.url), console: quiet,
    URL, URLSearchParams, TextEncoder, TextDecoder, ArrayBuffer, Uint8Array, Event, EventTarget, structuredClone, crypto, atob, btoa, performance, Date: FixtureDate,
    Headers, Request, Response, AbortController, AbortSignal, Blob, FormData, ReadableStream, WebSocket: NoSocket, queueMicrotask,
    navigator: net, indexedDB: idb, localStorage: storage, sessionStorage: storage, location: new URL("ps://app/client/"), document: doc,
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

const A = await account("11111111-2222-4333-8444-555555555555");
const B = await account("66666666-7777-4888-9999-aaaaaaaaaaaa");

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

await check("offline Mac and phone adds and ticks merge in the order they were made; both show the same list", async () => {
  const { p, mac, phone, s1, s2, stop } = await pair();
  mac.offline(); phone.offline();
  const a = await mac.page.addTodo({ title: "Fictional Mac add", type: "once", due: null }); step();
  await mac.page.setTodoDone(s1, true); step();
  const b = await phone.page.addTodo({ title: "Fictional phone add", type: "once", due: null }); step();
  await phone.page.setTodoDone(s2, true); step();
  const a2 = await mac.page.addTodo({ title: "Fictional Mac add later", type: "once", due: null }); step();
  await wait(500);
  assert.equal(p.s.records.has(a) || p.s.records.has(b), false, "nothing reached the server while offline");
  assert.ok(mac.v.vaultStore.get().pendingCount >= 3 && phone.v.vaultStore.get().pendingCount >= 2, "both queues hold their changes");
  await phone.online(); await mac.online(); await settle(phone);
  for (const d of [mac, phone]) {
    const t = d.todos();
    for (const id of [a, b, a2, s1, s2]) assert.ok(t.has(id), `${d.name} has ${id.slice(0, 6)}`);
    assert.equal(t.get(s1)!.done, true, `${d.name}: the Mac's tick`);
    assert.equal(t.get(s2)!.done, true, `${d.name}: the phone's tick`);
    assert.equal(d.v.vaultStore.get().pendingCount, 0, `${d.name} sent everything`);
  }
  sameList(mac, phone);
  const made = (d: Device, id: string) => d.v.vaultStore.get().docs.get(id).data.createdAt;
  assert.ok(made(phone, a) < made(phone, b) && made(phone, b) < made(phone, a2), "each add keeps the time it was made, in that order on both devices");
  stop();
});

await check("a tick on one device and an edit of the same task on the other are both kept", async () => {
  const { mac, phone, s1, stop } = await pair();
  mac.offline(); phone.offline();
  await phone.page.setTodoDone(s1, true); step();
  await mac.page.updateTodo(s1, { title: "Fictional shared one, renamed on the Mac" }); step();
  await mac.online(); await phone.online(); await settle(mac);
  for (const d of [mac, phone]) assert.deepEqual(d.todos().get(s1), { title: "Fictional shared one, renamed on the Mac", done: true }, `${d.name} keeps both`);
  sameList(mac, phone);
  // The other way round, the edit uploading first.
  mac.offline(); phone.offline();
  await mac.page.setTodoDone(s1, false); step();
  await phone.page.updateTodo(s1, { title: "Fictional shared one, renamed on the phone" }); step();
  await phone.online(); await mac.online(); await settle(phone);
  for (const d of [mac, phone]) assert.deepEqual(d.todos().get(s1), { title: "Fictional shared one, renamed on the phone", done: false }, `${d.name} keeps both again`);
  sameList(mac, phone);
  stop();
});

await check("a delete versus an older edit: the delete wins on both devices", async () => {
  const { mac, phone, s1, stop } = await pair();
  mac.offline(); phone.offline();
  await phone.page.updateTodo(s1, { title: "Fictional edit made before the delete" }); step();
  await mac.page.deleteTodo(s1); step();
  await mac.online(); await phone.online(); await settle(mac);
  for (const d of [mac, phone]) assert.equal(d.todos().has(s1), false, `${d.name}: gone`);
  sameList(mac, phone);
  stop();
});

// Master 1.89 syncmerge (core/fieldtimes.ts): 1.88 kept the delete here. Now the newer edit wins and the task is back on both
// devices with that edit, whichever device uploads first (tests/sync-merge.test.ts has the full set).
await check("a delete versus a newer edit: the task comes back with the edit on both devices, never two lists", async () => {
  for (const first of ["phone", "mac"] as const) {
    const { mac, phone, s1, s2, stop } = await pair();
    mac.offline(); phone.offline();
    await mac.page.deleteTodo(s1); step();
    await phone.page.updateTodo(s1, { title: "Fictional edit made after the delete" }); step();
    if (first === "phone") { await phone.online(); await mac.online(); await settle(phone); }
    else { await mac.online(); await phone.online(); await settle(mac); await settle(phone); await settle(mac); }
    for (const d of [mac, phone]) { assert.equal(titleOf(d, s1), "Fictional edit made after the delete", `${d.name}: back with the edit (${first} first)`); assert.ok(d.todos().has(s2), `${d.name}: the rest stays`); }
    sameList(mac, phone);
    stop();
  }
});

await check("a refused upload is never dropped: it stays on disk, survives a restart and goes up after the next sign in", async () => {
  const { p, mac, phone, stop } = await pair();
  mac.offline();
  const id = await mac.page.addTodo({ title: "Fictional task the server refuses", type: "once", due: null }); step();
  p.s.refuse.add(id);
  await mac.online();
  assert.ok(p.s.log.some((r) => r.status === 403 && r.ids?.includes(id) && r.user === A.user), "the server refused it with the login");
  assert.equal(p.s.records.has(id), false);
  assert.ok(mac.todos().has(id), "still on the Mac");
  assert.ok(mac.v.vaultStore.get().pendingCount >= 1, "still waiting to sync");
  const saved = mac.idb.map("cincee-vault").get(`${A.email}:outbox`) as Record<string, unknown>;
  assert.ok(saved && id in saved, "still in the outbox on disk");
  mac.kill();   // quit, crash or an update's relaunch
  p.s.refuse.delete(id);   // the reason went away (the account was fixed on the server)
  const again = await device("Mac after restart", "ps", p, mac.idb);
  await again.open(A); await settle(again);
  assert.ok(p.s.records.has(id), "it went up after the restart and sign in");
  assert.equal(again.v.vaultStore.get().pendingCount, 0);
  await settle(phone);
  assert.equal(titleOf(phone, id), "Fictional task the server refuses", "and the phone has it");
  sameList(again, phone);
  again.kill(); stop();
});

await check("a refused upload in a running vault is tried again later, never thrown away, and the rest still go up", async () => {
  const { p, mac, stop } = await pair();
  mac.offline();
  const bad = await mac.page.addTodo({ title: "Fictional refused", type: "once", due: null }); step();
  const good = await mac.page.addTodo({ title: "Fictional accepted", type: "once", due: null }); step();
  p.s.refuse.add(bad);
  await mac.online();
  assert.ok(p.s.records.has(good), "the other change went up");
  assert.ok(!p.s.records.has(bad) && mac.todos().has(bad), "the refused one waits on the Mac");
  assert.ok(!mac.warns.some((w) => /dropped/.test(w)), "nothing logged as dropped");
  stop();
});

await check("an update with a pending outbox loses nothing: a store the 1.87 build wrote offline is sent by 1.88", async () => {
  if (!existsSync(root187 + "src/core/vault.ts")) { console.log("    (skipped: no 1.87 tree at " + root187 + ")"); return; }
  const { p, mac, phone, s1, s2, stop } = await pair();
  mac.kill();
  // The same disk, the 1.87 Hush build: offline it adds, edits, ticks and deletes, then Master updates (killed mid queue).
  const old = await device("Mac on 1.87", "ps", p, mac.idb, root187);
  old.net.onLine = false;
  await old.open(A);
  const n = await old.page.addTodo({ title: "Fictional made on 1.87 offline", type: "once", due: null }); step();
  await old.page.updateTodo(s1, { title: "Fictional renamed on 1.87 offline" }); step();
  await old.page.setTodoDone(s1, true); step();
  await old.page.deleteTodo(s2); step();
  await wait(500);
  assert.ok(old.v.vaultStore.get().pendingCount >= 3, "1.87 queued them");
  old.kill();
  const upd = await device("Mac on 1.88", "ps", p, mac.idb);
  await upd.open(A); await settle(upd);
  assert.equal(upd.v.vaultStore.get().pendingCount, 0, "1.88 sent the whole 1.87 queue");
  assert.ok(p.s.records.has(n) && p.s.records.get(s2)!.deleted, "the add and the delete reached the server");
  await settle(phone);
  assert.deepEqual(phone.todos().get(s1), { title: "Fictional renamed on 1.87 offline", done: true }, "the phone has the edit and the tick");
  assert.ok(phone.todos().has(n) && !phone.todos().has(s2));
  sameList(upd, phone);
  upd.kill(); stop();
});

await check("same account only: another account on the same Mac never sends or shows the first one's queue", async () => {
  const p = project([A, B]);
  const mac = await device("Mac", "ps", p);
  await mac.open(A); await settle(mac);
  mac.offline();
  const mine = await mac.page.addTodo({ title: "Fictional of account A", type: "once", due: null }); step();
  await wait(500);
  mac.v.lock();
  mac.net.onLine = true;
  await mac.open(B); await settle(mac);
  assert.equal(mac.todos().has(mine), false, "B does not see A's change");
  assert.equal(p.s.records.has(mine), false, "B never sent it");
  assert.ok(!p.s.log.some((r) => r.user === B.user && r.ids?.includes(mine)), "no request as B carried it");
  const bt = await mac.page.addTodo({ title: "Fictional of account B", type: "once", due: null }); step();
  await settle(mac);
  mac.v.lock();
  await mac.open(A); await settle(mac);
  assert.equal(p.s.records.get(mine)?.author_id, A.user, "A's change went up as A");
  assert.equal(mac.todos().has(bt), false, "A does not see B's task");
  const phoneB = await device("phone of B", "gos", p);
  await phoneB.open(B); await settle(phoneB);
  assert.ok(phoneB.todos().has(bt) && !phoneB.todos().has(mine), "B's phone has B's task only");
  mac.kill(); phoneB.kill();
});

await check("a wake catches up at once for an account without a Realtime channel", async () => {
  const { mac, phone, stop } = await pair();
  const id = await phone.page.addTodo({ title: "Fictional added on the phone", type: "once", due: null }); step();
  await settle(phone);
  assert.equal(mac.todos().has(id), false, "the Mac has not looked yet");
  mac.v.reconnect();   // Master's "wake" message (src/master.ts)
  for (let i = 0; i < 200 && !mac.todos().has(id); i++) await wait(5);
  assert.ok(mac.todos().has(id), "the Mac caught up on wake");
  stop();
});

await check("the outbox is written with a strict disk flush", async () => {
  const { mac, stop } = await pair();
  assert.ok(mac.idb.strict.has(`${A.email}:outbox`), "outbox writes ask for durability strict");
  // 1.93 Grace (design C1, Fable review 6): the downloaded copy is written only when it changed, and then in the outbox's
  // own strict transaction (one commit), so it is never newer or older on disk than the outbox it belongs with.
  stop();
});

console.log(`offline-merge: ${passed} passed, ${failed} failed`);
if (failed) process.exit(1);
process.exit(0);
