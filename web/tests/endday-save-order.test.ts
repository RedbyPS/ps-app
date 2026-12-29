// Run: node --import ./tests/silent-preload.mjs --experimental-strip-types tests/endday-save-order.test.ts
// Master (the developer, 23 Dec 2026: end the day smoothly): the End day screens changed, the saves did not. The REAL vault, End day, countdown
// and supabase-js of a tree run the same FICTIONAL day, and every step that matters is written down in the order it happens: what is
// sealed (its words), what goes to the disk (which records, in which transaction) and what is asked of the server until the close
// answers. The same day on 1.93 Grace (c09b709d) is kept in tests/fixtures/endday-save-order.grace.json; this tree must match it line
// for line: a normal close, its Undo, the countdown's Yes, and a close whose disk fills up at each change in turn (with what is left).
// One more: the vault uploads by itself 0.4 s after its last save. On a Mac that freezes for longer than that in the middle of a close, the
// upload starts before the close is done, on Grace too. Left to the real clock that made this test fail about once in many runs
// (23 Dec 2026), so that timer waits for the test now, and a run of its own starts the upload in the middle on purpose.
// A fixed clock, counted ids, a disk in memory. No browser, no network, no sound.
//   LOG=<file> keeps every step, answer, list, history and what the server holds, for every case, and any error in full.
//   ENDDAY_ROOT=<tree> runs another tree; RECORD=1 writes the fixture (done once, from Grace).
import assert from "node:assert/strict";
import { build } from "esbuild";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import vm from "node:vm";
import * as C from "../src/core/crypto.ts";
import { RED_PROJECT_URL } from "../src/core/project.ts";

const LOG = process.env.LOG || "", story: string[] = [];
const tell = (x: string) => { story.push(x); console.log(x); };
process.on("exit", (c) => { if (LOG) writeFileSync(LOG, `${story.join("\n")}\nexit ${c}\n`); });
// A crash always says what it was, in full: never just "Node.js v26".
for (const k of ["uncaughtException", "unhandledRejection"] as const) process.on(k, (e: any) => { tell(`CRASH ${k}: ${e?.stack ?? e}\n${e?.actual !== undefined ? `now:    ${JSON.stringify(e.actual)}\nrecord: ${JSON.stringify(e.expected)}` : ""}`); process.exit(1); });
const here = new URL("..", import.meta.url).pathname;
const root = process.env.ENDDAY_ROOT ? process.env.ENDDAY_ROOT.replace(/\/?$/, "/") : here;
const FIXTURE = here + "tests/fixtures/endday-save-order.grace.json";
const user = "11111111-2222-4333-8444-555555555555", pass = "fixture only, opens no account";
const NOW = Date.parse("2026-12-02T09:30:00Z");   // 13:30 in the developer's city: the day ended at 12:00 and the countdown asks
const KEY = "2026-12-02T08:00:00.000Z";
const at = "2026-12-01T00:00:00.000Z";

async function bundle() {
  const reg = existsSync(root + "core-root/features.json") ? "core-root/features.json" : "../features.json";
  const { outputFiles } = await build({ absWorkingDir: root, nodePaths: [here + "node_modules"], stdin: { resolveDir: root, contents: `
    export * as vault from "./src/core/vault";
    export { closeDay, undoEndDay, endKeyNow } from "./src/endday";
    export { dayAnswer } from "./src/daycount";
    export { setFeatureContext } from "./src/core/features";
  ` }, bundle: true, format: "cjs", platform: "browser", write: false, logLevel: "silent", jsx: "automatic",
    loader: { ".css": "empty", ".png": "empty", ".svg": "empty", ".webp": "empty", ".mp3": "empty", ".wav": "empty" },
    define: { "process.env.NODE_ENV": '"production"', "import.meta.env": JSON.stringify({ MODE: "ps", DEV: false, BASE_URL: "/client/", VITE_SUPABASE_URL: RED_PROJECT_URL, VITE_SUPABASE_KEY: "sb_publishable_fictional_fixture_key" }),
      __MASTER_VERSION__: JSON.stringify({ name: "V1.93", build: "fixture" }),
      __MASTER_BUILD__: JSON.stringify({ flavour: null, core: null, profile: null, features: JSON.parse(readFileSync(root + reg, "utf8")).features, own: null }),
      __MASTER_WHATSNEW__: '""', __WEB_SRC__: '""', __WEB_BUILT__: '""' },
  });
  return new vm.Script(outputFiles[0].text, { filename: "endday.cjs" });
}

type Disk = { slow?: number; map: Map<string, unknown>; refuse: ((keys: string[], tx: Map<string, unknown>) => boolean) | null; said: (keys: string[], ok: boolean, tx: Map<string, unknown>) => void };
/** A disk in memory: a transaction's writes land together when it completes, or not at all when it is refused. */
function indexedDb(disk: Disk) {
  const request = <T>(run: () => T) => { const q: any = { onsuccess: null, onerror: null, result: undefined, error: null }; queueMicrotask(() => { q.result = run(); q.onsuccess?.({ target: q }); }); return q; };
  const db = { close() {}, objectStoreNames: { contains: () => true }, createObjectStore() {}, transaction() {
    const w = new Map<string, unknown>(); let open = 0, over = false, aborted = false;
    const GONE = Symbol("gone");
    const t: any = { oncomplete: null, onerror: null, onabort: null, error: null, abort() { aborted = true; finish(); } };
    const finish = () => {
      if (over || (open && !aborted)) return;
      over = true;
      const keys = [...w.keys()];
      const ok = !aborted && !(keys.length && disk.refuse?.(keys, w));
      if (ok) for (const [k, v] of w) if (v === GONE) disk.map.delete(k); else disk.map.set(k, v);
      if (keys.length) disk.said(keys, ok, w);
      (disk.slow ? (f: () => void) => setTimeout(f, disk.slow) : setImmediate)(() => { if (ok) t.oncomplete?.({ target: t }); else { t.error = new Error("The fixture's disk refused it."); t.onerror?.({ target: t }); t.onabort?.({ target: t }); } });
    };
    const step = <T>(run: () => T) => { open++; const q = request(run); setImmediate(() => { open--; setImmediate(finish); }); return q; };
    setImmediate(() => setImmediate(finish));
    const see = (k: string) => (w.has(k) ? (w.get(k) === GONE ? undefined : w.get(k)) : disk.map.get(k));
    t.objectStore = () => ({ get: (k: string) => step(() => structuredClone(see(k))), put: (v: unknown, k: string) => { const c = structuredClone(v); return step(() => { w.set(k, c); return k; }); },
      delete: (k: string) => step(() => { w.set(k, GONE); }), getAllKeys: (r?: { lower: string; upper: string }) => step(() => [...new Set([...disk.map.keys(), ...w.keys()])].filter((k) => see(k) !== undefined && (!r || (k >= r.lower && k <= r.upper))).sort()), getKey: (k: string) => step(() => (see(k) === undefined ? undefined : k)) });
    return t;
  } };
  return { open() { const q: any = { onsuccess: null, onupgradeneeded: null, onerror: null, result: db }; queueMicrotask(() => q.onsuccess?.({ target: q })); return q; } };
}

const b64u = (o: unknown) => Buffer.from(JSON.stringify(o)).toString("base64url");
const code = await bundle();
class FixedDate extends Date {
  constructor(...a: unknown[]) { if (a.length === 0) super(NOW); else super(...(a as [string])); }
  static now() { return NOW; }
}
/** The changes waiting in one write of the outbox. */
const rowsOf = (key: string, v: any): any[] | null => (v && typeof v === "object" && key.endsWith(":outbox") ? (Array.isArray(v) ? v : v instanceof Map ? [...v.values()] : Object.values(v.rows ?? v)) : null);
const wait = (ms = 0) => new Promise<void>((r) => setTimeout(r, ms));

// ---------- the fictional day: 9 tasks ticked, 2 open ----------
const T = (id: string, o: Record<string, unknown>) => ({ id, kind: "todo", data: { title: `Fictional ${id}`, type: "once", done: false, order: 0, createdAt: "2026-11-20T00:00:00Z", ...o } });
const done = (h: number) => ({ done: true, doneAt: `2026-12-01T${String(h).padStart(2, "0")}:00:00Z` });
const DAY = [
  { id: "settings-1", kind: "settings", data: { tmHomeTz: "Asia/Dubai", countdown: { on: true, mode: "daily", at: "12:00", tz: "Asia/Dubai" }, autoReset: "off", taskHistory: true, rules: [], assistant: { on: true, pop: false }, fieldFromTheFuture: { kept: 1 } } },
  T("p1-daily", { type: "daily", p1: true, order: 1, streak: 4, bestStreak: 6, ...done(9) }),
  T("p1-weekdays", { type: "daily", p1: true, order: 2, repeat: { every: 1, unit: "week", from: "2026-11-30", days: [1, 2, 3, 4, 5] }, due: "2026-12-01", ...done(10) }),
  T("daily-mini", { type: "daily", order: 3, subtasks: [{ id: "m1", title: "Fictional mini", done: true }, { id: "m2", title: "Fictional mini two", done: false }], ...done(11) }),
  T("daily-a", { type: "daily", order: 4, ...done(12) }), T("daily-b", { type: "daily", order: 5, ...done(13) }), T("daily-c", { type: "daily", order: 6, ...done(14) }),
  T("weekly", { type: "daily", order: 7, repeat: { every: 1, unit: "week", from: "2026-11-30" }, due: "2026-11-30", ...done(8) }),
  T("once-a", { order: 8, ...done(15) }), T("once-b", { order: 9, ...done(16) }),
  T("daily-open", { type: "daily", order: 10 }), T("once-open", { order: 11, p1: true }),
];

async function mac() {
  const login = await C.loginEmail(user);
  const { authPassword, kek } = await C.deriveFromPassphrase(pass, user, undefined, true);
  const raw = C.b64url(new Uint8Array(await crypto.subtle.exportKey("raw", kek)));
  const vk = await C.newAesKey(), kp = await C.newInboxKeypair();
  const keys = { user_id: user, wrapped_vk: await C.wrapKey(kek, vk, C.aad.vk), wrapped_vk_prev: null, public_key: kp.publicKey, wrapped_private_key: await C.encryptBytes(vk, kp.privatePkcs8, C.aad.priv) };
  const steps: unknown[] = [];
  let on = false, uuid = 0;
  const names = new Map<string, string>();   // a counted id, however many were taken before the day closed
  // `_d` is the device's own random tag, made new for every fixture Mac.
  const tidy = (s: string) => s.replace(/"_d":"[a-z0-9]+"/g, '"_d":"device"').replace(/[0-9a-f]{8}-0000-4000-8000-000000000000/g, (m) => { if (!names.has(m)) names.set(m, `id-${names.size + 1}`); return names.get(m)!; });
  const disk: Disk = { map: new Map(), refuse: null, said(k, ok, w) {
    if (!on) return;
    for (const key of k) {
      const v = w.get(key) as Record<string, any> | undefined;
      const short = key.replace(login, "login");
      const rows = rowsOf(key, v);
      steps.push(tidy(JSON.stringify(["disk", ok ? "ok" : "refused", short, rows ? rows.map((r: any) => (r && typeof r === "object" ? [r.id ?? r.row?.id, r.kind ?? r.row?.kind, r.deleted ?? r.row?.deleted ?? false] : r)) : null])));
    }
  } };
  const tokens = new Set<string>();
  const json = (status: number, body: unknown) => new Response(status === 204 ? null : JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
  const records = new Map<string, Record<string, unknown>>(); let stamp = 1;
  const seal = async (d: { id: string; kind: string; data: unknown }) => ({ id: d.id, workspace_id: null, author_id: user, ct: await C.encryptJson(vk, { kind: d.kind, data: d.data }, C.aad.record(d.id, null)), deleted: false, updated_at: at });
  const net = { onLine: true, userAgent: "Macintosh", language: "en-GB" };
  async function fetchIt(input: string | URL, init: RequestInit = {}): Promise<Response> {
    const url = new URL(String(input)), method = (init.method || "GET").toUpperCase(), h = new Headers(init.headers), path = url.pathname;
    if (on) steps.push(JSON.stringify(["net", method, path.replace("/rest/v1/", "")]));
    if (path === "/auth/v1/token") {
      const exp = Math.floor(NOW / 1000) + 3600, token = `${b64u({ alg: "HS256", typ: "JWT" })}.${b64u({ sub: user, role: "authenticated", aud: "authenticated", exp, iat: exp - 3600 })}.c2ln`;
      tokens.add(token);
      return json(200, { access_token: token, token_type: "bearer", expires_in: 3600, expires_at: exp, refresh_token: "fixture", user: { id: user, aud: "authenticated", role: "authenticated", email: login, app_metadata: {}, user_metadata: {}, created_at: at } });
    }
    if (path.startsWith("/auth/v1/")) return json(204, null);
    if (!path.startsWith("/rest/v1/")) return json(404, {});
    const table = path.slice("/rest/v1/".length), single = (h.get("Accept") || "").includes("vnd.pgrst.object");
    const out = (r: unknown[]) => (single ? (r.length ? json(200, r[0]) : json(406, { code: "PGRST116", message: "no rows" })) : json(200, r));
    if (table === "rpc/vault_probe") return json(200, { r: String(records.size), rfp: String(records.size), i: "0", k: "0" });
    if (table === "rpc/vault_role") return json(200, "red");
    if (table.startsWith("rpc/")) return json(200, null);
    if (table === "user_keys") return out([keys]);
    if (table === "records") {
      if (method === "POST") { const b = JSON.parse(String(init.body)) as Record<string, unknown>[]; return out(b.map((r) => { const row = { ...r, author_id: user, updated_at: new Date(NOW + 1).toISOString() }; records.set(String(r.id), row); const { ct: _c, ...rest } = row as Record<string, unknown>; return rest; })); }
      if (method === "PATCH") {   // a change goes up only on the very copy it was made from, as the real server decides it
        const r = records.get((url.searchParams.get("id") ?? "").replace("eq.", ""));
        if (!r || r.updated_at !== (url.searchParams.get("updated_at") ?? "").replace("eq.", "")) return out([]);
        Object.assign(r, JSON.parse(String(init.body)), { updated_at: new Date(NOW + ++stamp).toISOString() }); const { ct: _c, ...rest } = r; void _c; return out([rest]);
      }
      if (Number(url.searchParams.get("offset") || 0) > 0) return out([]);
      const id = url.searchParams.get("id"), want = id ? id.replace(/^(in\.\(|eq\.)|\)$/g, "").split(",").map((x) => x.replace(/"/g, "")) : null;
      return out([...records.values()].filter((r) => !want || want.includes(String(r.id))));
    }
    return out([]);
  }
  for (const d of DAY) records.set(d.id, await seal(d));
  // What is sealed, read as it goes in: only records (JSON objects), so keys and the like are never written down.
  const subtle = new Proxy(crypto.subtle, { get(t, p) {
    if (p !== "encrypt") { const v = (t as any)[p]; return typeof v === "function" ? v.bind(t) : v; }
    return (a: any, k: CryptoKey, data: BufferSource) => {
      if (on) { const s = new TextDecoder().decode(data as ArrayBuffer); if (s.startsWith("{")) { try { steps.push(tidy(JSON.stringify(["seal", JSON.parse(s)]))); } catch { /* not a record */ } } }
      return t.encrypt(a, k, data);
    };
  } });
  const count = { subtle, getRandomValues: crypto.getRandomValues.bind(crypto), randomUUID: () => `${(++uuid).toString(16).padStart(8, "0")}-0000-4000-8000-000000000000` };
  const values = new Map<string, string>([["ps-cd-since", String(Date.parse("2026-01-01T00:00:00Z"))]]);
  const storage = { getItem: (k: string) => values.get(k) ?? null, setItem: (k: string, v: string) => values.set(k, v), removeItem: (k: string) => values.delete(k), key: () => null, length: 0, clear: () => values.clear() };
  const ev = new EventTarget();
  const el = () => ({ style: {}, classList: { add() {}, remove() {}, contains: () => false, toggle() {} }, dataset: {}, setAttribute() {}, appendChild() {}, remove() {}, addEventListener() {} });
  const doc = Object.assign(new EventTarget(), { visibilityState: "visible", hidden: false, querySelector: () => null, querySelectorAll: () => [], createElement: el, head: el(), body: el(), documentElement: el() });
  class NoSocket { static CONNECTING = 0; static OPEN = 1; static CLOSING = 2; static CLOSED = 3; readyState = 0; send() {} close() {} addEventListener() {} removeEventListener() {} }
  const module = { exports: {} as Record<string, any> }, timers = new Set<ReturnType<typeof setTimeout>>();
  // During a run nothing that the vault does by itself later (300 ms or more: its upload, a new look at the server) starts by the clock.
  let hold = false, early = false; const held = new Map<object, () => void>();
  const context: Record<string, unknown> = vm.createContext({ module, exports: module.exports, require: createRequire(import.meta.url), console: { ...console, warn() {}, error() {} },
    URL, URLSearchParams, TextEncoder, TextDecoder, ArrayBuffer, Uint8Array, Event, EventTarget, structuredClone, crypto: count, atob, btoa, performance, Date: FixedDate,
    Headers, Request, Response, AbortController, AbortSignal, Blob, FormData, ReadableStream, WebSocket: NoSocket, queueMicrotask,
    navigator: net, indexedDB: indexedDb(disk), localStorage: storage, sessionStorage: storage, location: new URL("ps://app/client/"), document: doc, webkit: { messageHandlers: {} },
    setTimeout: (f: () => void, ms: number) => { if (hold && ms >= 300) { const h = {}; held.set(h, f); return h; } const t = setTimeout(f, early && ms === 400 ? 0 : ms); timers.add(t); return t; },
    clearTimeout: (t: any) => { if (!held.delete(t)) clearTimeout(t); }, setInterval: () => 0, clearInterval: () => {}, requestAnimationFrame: () => 0, cancelAnimationFrame: () => {},
    addEventListener: ev.addEventListener.bind(ev), removeEventListener: ev.removeEventListener.bind(ev), dispatchEvent: ev.dispatchEvent.bind(ev),
    matchMedia: () => ({ matches: false, addEventListener() {}, removeEventListener() {} }), fetch: fetchIt });
  context.window = context; context.globalThis = context; context.self = context;
  code.runInContext(context as vm.Context);
  const page = module.exports;
  page.setFeatureContext("red", {});
  disk.map.set(`${login}:meta`, { login, userId: user, role: "owner", primary: true, red: true, keys, wsKeys: [], cursor: "2026-01-01T00:00:00.000Z", lastSync: "2026-01-01T00:00:00.000Z" });
  disk.map.set(`${login}:rows`, {});
  await page.vault.unlockRemembered(user, authPassword, raw);
  await page.vault.sync();
  for (let i = 0; i < 200 && !(page.vault.vaultStore.get().docs.size >= DAY.length && page.vault.allSaved()); i++) await wait(10);
  assert.equal(page.vault.vaultStore.get().docs.size, DAY.length, "the fictional day opened");
  await wait(600);   // everything the unlock itself sends has gone
  const state = () => tidy(JSON.stringify([...page.vault.vaultStore.get().docs.values()].map((d: any) => [d.id, d.kind, d.data]).sort((a: any, b: any) => (tidy(a[0]) < tidy(b[0]) ? -1 : 1))));
  return { page, steps, disk, state, records, start: () => { on = true; hold = true; }, stop: () => { on = false; }, letGo: () => { hold = false; early = true; const f = [...held.values()]; held.clear(); f.forEach((x) => x()); },
    /** What the server holds, opened: once everything has gone up, or after 10 s. */
    server: async () => { early = false; for (let i = 0; i < 1000 && page.vault.vaultStore.get().pendingCount; i++) await wait(10); on = false;
      const rows = await Promise.all([...records.values()].filter((r) => !r.deleted).map(async (r) => { const o = await C.decryptJson<{ kind: string; data: any }>(vk, String(r.ct), C.aad.record(String(r.id), null)); const { _t, _d, _h, ...data } = o.data ?? {}; void _t; void _d; void _h; return [r.id, o.kind, data?.done ?? null, data?.clearedAt ?? null, data?.lastResetDay ?? null, data?.cdAns?.yes ?? null, data?.items?.length ?? null]; }));
      return tidy(JSON.stringify(rows.sort((a, b) => (tidy(String(a[0])) < tidy(String(b[0])) ? -1 : 1)))); }, end: () => timers.forEach(clearTimeout) };
}
/** One run: the steps until the answer, the answer, and the list as it then stands. The upload that follows runs by itself on a timer. */
async function run(act: (p: any) => Promise<any>, refuse?: number) {
  const m = await mac();
  // The disk takes changes until the day's change number `refuse`, then nothing more (the putting back included).
  let full = false;
  if (refuse) m.disk.refuse = (keys, w) => (full ||= keys.some((k) => (rowsOf(k, w.get(k))?.length ?? 0) >= refuse)) && keys.some((k) => k.endsWith(":outbox"));
  m.start();
  const r = await act(m.page);
  m.stop();
  // The vault writes each edit's receipt beside the sealing, on its own: which of the two lands first is up to the machine, on Grace
  // too. The same goes for a sync still finishing in the background. So the saves themselves (sealed, then on the disk) are one strict
  // sequence, the receipts another, and what is asked of the server a third. A refused write leaves nothing, and the vault tries it
  // again by itself on a timer, so those tries are not counted: what is sealed, what lands and what is left are.
  const all = m.steps as string[], isReceipt = (x: string) => x.startsWith('["disk","ok"') && x.includes(":receipt:");
  const isNet = (x: string) => x.startsWith('["net"');
  const landed = all.filter((x) => x.startsWith('["disk","ok"') && x.includes(":outbox"));
  const out = { steps: all.filter((x) => !isReceipt(x) && !isNet(x) && !x.startsWith('["disk","refused"')), net: all.filter(isNet), receipts: all.filter(isReceipt), result: r ? { ok: r.ok, msg: r.msg, via: r.via, skipped: r.skipped ?? false } : null, state: m.state(), changes: landed.length ? (JSON.parse(landed.at(-1)!)[3] as unknown[]).length : 0 };
  // A close that worked: then the upload goes, and what the server holds in the end belongs to the outcome too.
  if (!refuse) { m.letGo(); out.state += `\n${await m.server()}`; }
  m.end();
  return out;
}

/** The upload starts while change `at` lands. What mixes with what is up to the machine then, so the outcome counts: the answer, the words
 *  sealed and their order, the list, and what the server holds in the end. */
async function runWithUpload(at: number) {
  const m = await mac(); let gone = false; const said = m.disk.said;
  m.disk.said = (keys, ok, w) => { said(keys, ok, w); if (!gone && keys.some((k) => (rowsOf(k, w.get(k))?.length ?? 0) >= at)) { gone = true; m.disk.slow = 15; m.letGo(); } };
  m.start(); const r = await m.page.closeDay({ via: "button" }); const seals = (m.steps as string[]).filter((x) => x.startsWith('["seal"')).slice(); if (!gone) throw new Error("the upload never started");
  const posted = (m.steps as string[]).filter((x) => x.startsWith('["net"') && x.includes('"records"')).length;
  const state = m.state(), server = await m.server(); m.end();
  assert.ok(posted > 0, "the upload really started before the close answered");
  return { steps: seals, net: [], receipts: [], result: { ok: r.ok, msg: r.msg, via: r.via, skipped: r.skipped ?? false }, state: `${state}\n${server}`, changes: 0 };
}
const got: Record<string, Awaited<ReturnType<typeof run>>> = {};
got["End day"] = await run((p) => p.closeDay({ via: "button" }));
got["End day, then Undo"] = await run(async (p) => { const r = await p.closeDay({ id: "aaaaaaaa-1111-4111-8111-111111111111", via: "button" }); await p.undoEndDay(r.id); return r; });
got["the countdown's Yes"] = await run((p) => p.dayAnswer("yes", KEY));
got["a second press while it saves"] = await run(async (p) => { const a = p.closeDay({ via: "button" }), b = p.closeDay({ via: "button" }); await b; return a; });
const total = got["End day"].changes;
for (let k = 1; k <= total; k++) got[`the disk is full from change ${k} on`] = await run((p) => p.closeDay({ via: "button" }), k);
for (const k of [2, 4, 6]) got[`the upload starts in the middle, at change ${k}`] = await runWithUpload(k);

for (const [name, g] of Object.entries(got)) story.push(`\n=== ${name}\nanswer ${JSON.stringify(g.result)}\nserver asked ${JSON.stringify(g.net)}\n${g.steps.join("\n")}\nreceipts ${g.receipts.join(" ")}\nthe list and the history, then the server: ${g.state}`);
if (process.env.RECORD === "1") {
  mkdirSync(here + "tests/fixtures", { recursive: true });
  writeFileSync(FIXTURE, JSON.stringify(got, null, 1) + "\n");
  console.log(`recorded ${Object.keys(got).length} runs from ${root} (${total} changes in one End day)`);
} else {
  const want = JSON.parse(readFileSync(FIXTURE, "utf8")) as typeof got;
  assert.deepEqual(Object.keys(got), Object.keys(want));
  // However the upload mixes in, the outcome is that of a quiet close, and the server ends up with the whole ended day.
  const ends = [2, 4, 6].map((k) => got[`the upload starts in the middle, at change ${k}`]);
  for (const e of ends) { assert.equal(e.state, got["End day"].state, "the list, the history and the server as after a quiet close"); assert.doesNotMatch(e.state.split("\n")[1], /"todo",true,null/, "no finished task left ticked on the server"); }
  assert.ok(total >= 10, `a real day of saves (${total})`);
  assert.equal(got["End day"].result?.ok, true);
  // The Settings assistant is gone: its saved switches, and a field no version knows, still survive this version's saves.
  const kept = (JSON.parse(got["End day"].state.split("\n")[0]) as [string, string, any][]).find((d) => d[1] === "settings")![2];
  assert.deepEqual(kept.assistant, { on: true, pop: false }); assert.deepEqual(kept.fieldFromTheFuture, { kept: 1 }); assert.equal(kept.cdAns.yes, true);
  for (const [name, w] of Object.entries(want)) {
    assert.deepEqual(got[name].steps, w.steps, `${name}: the same saves in the same order`);
    // After a refused save the vault looks at the server once more by itself, on a timer: before or after the answer, on Grace too.
    const asked = (l: string[]) => (w.result?.ok ? l : [...new Set(l)]);
    assert.deepEqual(asked(got[name].net), asked(w.net), `${name}: the same questions to the server`);
    assert.deepEqual(got[name].receipts, w.receipts, `${name}: the same receipts in the same order`);
    assert.deepEqual(got[name].result, w.result, `${name}: the same answer`);
    assert.equal(got[name].state, w.state, `${name}: the same list`);
    tell(`ok - ${name}: ${w.steps.length} saves and ${w.receipts.length} receipts the same as Grace`);
  }
  tell(`${Object.keys(want).length} passed, 0 failed`);
}
process.exit(0);
