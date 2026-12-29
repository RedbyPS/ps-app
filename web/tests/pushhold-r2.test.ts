// Master 1.88 Gate 2 r2 (Astra 8): the iPhone's held reminder pushes, through the page's real flow (sleepmode/lullaby.ts
// startLullaby with sleepmode/pushhold.ts), on the website or iOS web app page:
//  - a hold that did not reach the server (the connection dropped) is tried again, and goes, once it is back;
//  - a put back that did not reach the server at the wake is tried again too (the phone stays quiet only while asleep);
//  - a page that opens after a sleep ended (every page was closed at the wake) puts back what the sleep held;
//  - a held push for a reminder answered Done during the sleep is never put back at an early wake (Done's push_clear in
//    040_web_push.sql passes over held rows; supabase/migrations/043_push_clear_held.sql, prepared and NOT deployed, lets
//    it take them too).
// The page's neighbours (the shells, the fitness store, the vault) are small stand ins; the Lullaby rules, the push rules,
// the session and the reminder record rules are the real ones. FICTIONAL data only. Silent: no audio, no network.
// Run: node --experimental-strip-types tests/pushhold-r2.test.ts
// PUSH_ROOT=<another web tree> runs it against that tree (the 1.88 tip before this fix fails).
import assert from "node:assert/strict";
import { build, type Plugin } from "esbuild";
import { existsSync, readFileSync } from "node:fs";
import vm from "node:vm";

const slash = (p: string) => p.replace(/\/?$/, "/");
const here = new URL("..", import.meta.url).pathname;
const root = process.env.PUSH_ROOT ? slash(process.env.PUSH_ROOT) : here;
const HELD_AT = "1970-01-01T00:00:00.000Z";
const MIN = 60_000, H = 3_600_000;
const iso = (t: number) => new Date(t).toISOString();

// The stand ins, by file. Everything else is the tree's own code.
const T = "globalThis.__t";
const stand: Record<string, string> = {
  "src/core/vault.ts": `export const vaultStore = { get: () => ${T}.snap, subscribe: (l) => { ${T}.subs.push(l); return () => {}; } }; export const sb = null;`,
  "src/core/actions.ts": `export const saveSettings = async () => {};`,
  "src/core/lowpower.ts": `export const lpInterval = (_k, f) => { ${T}.ticks.push(f); return 0; }; export const lowPower = () => false;`,
  "src/sleepmode/engine.ts": `export const WHERE = "web"; export const openSleep = () => ${T}.open; export const sleepLog = (m) => ${T}.log.push(m);
    export const lullEnd = async () => {}; export const lullBegin = async () => {}; export const onLullWoke = () => {}; export const goToSleep = async () => {};
    export const wokeUp = async () => {}; export const currentPlan = () => ({}); export const sleepMasterBase = () => null; export const sleepState = () => ({ asking: false }); export const phoneStartBusy = () => false;`,
  "src/sleepmode/hush.ts": ``,
  "src/sleepmode/pushhold-db.ts": `export const supabasePushDb = { pending: (n) => ${T}.db.pending(n), held: () => ${T}.db.held(), hold: (i) => ${T}.db.hold(i), release: (i) => ${T}.db.release(i), drop: (i) => ${T}.db.drop(i) };`,
  "src/master.ts": `export const masterPost = () => {}; export const masterLullSidNow = () => null;`,   // the Mac bridge (only "web" here)
  "src/remweb.ts": `export const resyncPush = () => {};`,
  "src/meetingreminders.ts": `export const meetingEventsFor = () => [];`,
  "src/fitness/store.ts": `export const fitnessNow = () => ({ prefs: { sleepOpen: ${T}.open, sleepTarget: 420 } });`,
  "src/fitness/sleep-store.ts": `export const sleepNow = () => ({ days: new Map() });`,
};
const standIns: Plugin = { name: "stand-ins", setup(b) {
  b.onLoad({ filter: /\.(ts|tsx)$/ }, (a) => {
    const rel = a.path.startsWith(root) ? a.path.slice(root.length) : null;
    if (rel && rel in stand) return { contents: stand[rel], loader: "js" };
    return null;
  });
} };
const { outputFiles } = await build({ absWorkingDir: root, nodePaths: [here + "node_modules"], stdin: { resolveDir: root, contents: `export { startLullaby } from "./src/sleepmode/lullaby";` },
  bundle: true, format: "cjs", platform: "browser", write: false, logLevel: "silent", jsx: "automatic", plugins: [standIns],
  loader: { ".css": "empty", ".png": "empty", ".svg": "empty", ".webp": "empty", ".mp3": "empty", ".wav": "empty" },
  define: { "process.env.NODE_ENV": '"production"', "import.meta.env": JSON.stringify({ MODE: "web", DEV: false, BASE_URL: "/client/" }),
    __MASTER_VERSION__: JSON.stringify({ name: "V1.88", build: "fixture" }), __MASTER_WHATSNEW__: '""', __WEB_SRC__: '""', __WEB_BUILT__: '""',
    __MASTER_BUILD__: JSON.stringify({ flavour: null, core: null, profile: null, features: JSON.parse(readFileSync(root + (existsSync(root + "core-root/features.json") ? "core-root/features.json" : "../features.json"), "utf8")).features, own: null }) } });
const code = new vm.Script(outputFiles[0].text, { filename: "pushhold-flow.cjs" });

type Row = { id: number; sub_id: string; rem_id: string; fire_at: string; sent_at: string | null };
/** The owner's push_queue (040_web_push.sql) with the sender's rule; `down`: requests fail as with no connection. */
function queue(rows: Row[]) {
  const q = { rows, down: 0, calls: [] as string[], /** Gate 2 r3 (Astra 4): the next requests answer with this server error. */ err: [] as object[] };
  const net = () => {
    if (q.down > 0) { q.down--; throw new TypeError("Load failed"); }
    const e = q.err.shift(); if (e) throw e;
  };
  return Object.assign(q, { db: {
    async pending(now: number) { q.calls.push("pending"); net(); return rows.filter((r) => r.sent_at === null && Date.parse(r.fire_at) >= now).map((r) => ({ ...r })); },
    async held() { q.calls.push("held"); net(); return rows.filter((r) => r.sent_at === HELD_AT).map((r) => ({ ...r })); },
    async hold(ids: number[]) { q.calls.push("hold"); net(); for (const r of rows) if (ids.includes(r.id) && r.sent_at === null) r.sent_at = HELD_AT; },
    async release(ids: number[]) { q.calls.push("release"); net(); for (const r of rows) if (ids.includes(r.id) && r.sent_at === HELD_AT) r.sent_at = null; },
    async drop(ids: number[]) { q.calls.push("drop"); net(); for (let i = rows.length - 1; i >= 0; i--) if (ids.includes(rows[i].id) && rows[i].sent_at === HELD_AT) rows.splice(i, 1); },
  } });
}
const state = (q: ReturnType<typeof queue>) => q.rows.map((r) => `${r.rem_id}:${r.sent_at === HELD_AT ? "held" : r.sent_at === null ? "queued" : "sent"}`).join(" ");

/** One page (the website or the iOS web app), its clock at `now`, owner A unlocked, the reminders record `remind`. */
function page(q: ReturnType<typeof queue>, now: number, remind: unknown = null) {
  const docs = new Map<string, unknown>();
  if (remind) docs.set("rem-record-1", { id: "rem-record-1", ws: null, kind: "remind", data: remind, author: "owner-a", updatedAt: iso(now) });
  const t = { snap: { status: "unlocked", role: "owner", red: false, userId: "owner-a", lastSync: iso(now), local: null, docs, pendingCount: 0 } as Record<string, unknown>,
    subs: [] as (() => void)[], ticks: [] as (() => void)[], log: [] as string[], open: null as unknown, db: q.db };
  let clock = now;
  class PageDate extends Date {
    constructor(...a: unknown[]) { if (a.length === 0) super(clock); else super(...(a as [string])); }
    static now() { return clock; }
  }
  const ev = new EventTarget();
  const values = new Map<string, string>();
  const ctx = vm.createContext({ module: { exports: {} as Record<string, any> }, __t: t, console: { ...console, log() {}, warn() {}, error() {}, info() {} },
    Date: PageDate, Math, JSON, Promise, Map, Set, URL, Intl, Number, String, Boolean, Array, Object, Error, TypeError, RegExp, Symbol, crypto, queueMicrotask, structuredClone,
    setTimeout: (f: () => void, ms: number) => setTimeout(f, ms).unref(), clearTimeout, setInterval: () => 0, clearInterval: () => {},
    navigator: { onLine: true, userAgent: "iPhone" }, location: new URL("https://example.test/todolist-mobile/"),
    localStorage: { getItem: (k: string) => values.get(k) ?? null, setItem: (k: string, v: string) => values.set(k, v), removeItem: (k: string) => values.delete(k) },
    document: Object.assign(new EventTarget(), { visibilityState: "visible", querySelector: () => null }),
    addEventListener: ev.addEventListener.bind(ev), removeEventListener: ev.removeEventListener.bind(ev), dispatchEvent: ev.dispatchEvent.bind(ev), Event, EventTarget,
  });
  ctx.window = ctx; ctx.globalThis = ctx; ctx.self = ctx;
  code.runInContext(ctx);
  (ctx.module as { exports: Record<string, any> }).exports.startLullaby(null);
  const settle = () => new Promise<void>((r) => setTimeout(r, 20));
  return {
    t, ctx,
    async at(ms: number) { clock = ms; (t.snap as { lastSync: string }).lastSync = iso(ms); for (const f of t.ticks) f(); await settle(); },
    async vault() { t.snap = { ...t.snap }; for (const f of t.subs) f(); await settle(); },
    async online() { ev.dispatchEvent(new Event("online")); await settle(); },
    sleep(until: number, mode: "quiet" | "night" = "night", started = clock) { t.open = { at: iso(started), tz: "UTC", lull: { v: 1, mode, until: iso(until), ai: false, skip: [], from: "mac" } }; },
    wake(at: number) { t.open = { ...(t.open as object), woke: iso(at) }; },
  };
}

let passed = 0, failed = 0;
const check = async (name: string, f: () => Promise<void>) => {
  try { await f(); passed++; console.log(`ok - ${name}`); }
  catch (e) { failed++; console.log(`not ok - ${name}\n    ${String((e as Error).message || e).split("\n")[0]}`); }
};
const t0 = Date.parse("2026-12-11T23:00:00Z"), wakeAt = Date.parse("2026-12-12T07:00:00Z");

await check("a hold that did not reach the server is tried again once the connection is back: the iPhone stays quiet", async () => {
  const q = queue([{ id: 1, sub_id: "phone-a", rem_id: "r1", fire_at: iso(t0 + 2 * H), sent_at: null }]);
  const p = page(q, t0 - MIN);
  await p.at(t0 - MIN);
  p.sleep(wakeAt);
  q.down = 1;                       // the sleep starts while the connection is down
  await p.vault();
  assert.equal(state(q), "r1:queued", "the first try failed");
  await p.online();                 // back
  await p.at(t0 + MIN);             // and the next half minute
  assert.equal(state(q), "r1:held", "held on the next try");
});

await check("a put back that did not reach the server at the wake is tried again: the reminder rings after all", async () => {
  const q = queue([{ id: 1, sub_id: "phone-a", rem_id: "r1", fire_at: iso(t0 + 5 * H), sent_at: null }]);
  const p = page(q, t0);
  p.sleep(wakeAt);
  await p.at(t0);
  assert.equal(state(q), "r1:held");
  const early = t0 + 2 * H;
  p.wake(early);
  q.down = 2;                       // woken early with no connection
  await p.at(early);
  assert.equal(state(q), "r1:held", "the first try failed");
  await p.at(early + MIN);
  await p.at(early + 2 * MIN);
  assert.equal(state(q), "r1:queued", "back in the queue for its time");
});

await check("a page opening after the sleep ended (no page saw the wake) puts back what the sleep held", async () => {
  const q = queue([
    { id: 1, sub_id: "phone-a", rem_id: "r1", fire_at: iso(t0 + 5 * H), sent_at: HELD_AT },
    { id: 2, sub_id: "phone-a", rem_id: "r2", fire_at: iso(t0 + H), sent_at: HELD_AT },
  ]);
  const later = t0 + 3 * H;         // woken at 01:30 on another device that closed at once; this page opens at 02:00
  const p = page(q, later);
  p.t.open = null;
  await p.at(later);
  assert.equal(state(q), "r1:queued", "r1 back for 04:00, r2 (past) dropped");
  const asked = q.calls.length;
  await p.at(later + MIN); await p.vault();
  assert.equal(q.calls.length, asked, "asked once, not on every tick");
});

await check("a held push for a reminder answered Done during the sleep is not put back at an early wake", async () => {
  const fire = t0 + 6 * H;          // 05:00 UTC: inside the sleep and its window
  const remind = { v: 1, at: t0, gone: {}, state: {} as Record<string, unknown>,
    list: [{ id: "r1", on: true, label: "", text: "Fictional reminder", at: "04:30", until: "06:00", days: [0, 1, 2, 3, 4, 5, 6], tz: "UTC", snooze: 15, later: "", yes: "", word: "", click: true, bg: "#101010", accent: "#ff3b30", sound: "none", vol: 0.5, edited: t0 }] };
  const q = queue([{ id: 1, sub_id: "phone-a", rem_id: "r1", fire_at: iso(fire), sent_at: null }]);
  const p = page(q, t0, remind);
  p.sleep(wakeAt);
  await p.at(t0);
  assert.equal(state(q), "r1:held");
  // Done on the Mac at 04:40 (its window): push_clear drops only rows with sent_at null, so the held row stays.
  remind.state.r1 = { done: "2026-12-12", at: t0 + 5 * H + 40 * MIN, by: "mac" };
  remind.at = t0 + 5 * H + 40 * MIN;
  q.rows.filter((r) => r.rem_id === "r1" && r.sent_at === null && Date.parse(r.fire_at) <= wakeAt).forEach((r) => q.rows.splice(q.rows.indexOf(r), 1));
  await p.vault();
  const early = t0 + 5 * H + 45 * MIN;
  p.wake(early);
  await p.at(early);
  assert.equal(state(q), "", "dropped, not put back to ring at 05:00");
});

await check("a reminder not answered still comes back at an early wake (unchanged)", async () => {
  const remind = { v: 1, at: t0, gone: {}, state: {},
    list: [{ id: "r1", on: true, label: "", text: "Fictional reminder", at: "04:30", until: "06:00", days: [0, 1, 2, 3, 4, 5, 6], tz: "UTC", snooze: 15, later: "", yes: "", word: "", click: true, bg: "#101010", accent: "#ff3b30", sound: "none", vol: 0.5, edited: t0 }] };
  const q = queue([{ id: 1, sub_id: "phone-a", rem_id: "r1", fire_at: iso(t0 + 6 * H), sent_at: null }]);
  const p = page(q, t0, remind);
  p.sleep(wakeAt);
  await p.at(t0);
  const early = t0 + 5 * H + 45 * MIN;
  p.wake(early);
  await p.at(early);
  assert.equal(state(q), "r1:queued");
});

// ---------- Gate 2 r3 (Astra 4): only a success confirms; a missing table is told apart; other failures retry, spaced out ----------
// supabase-js hands back a gateway's answer as { message: its status text }, and PostgREST's own errors with a code.
const unavailable = { message: "Service Unavailable", code: "", details: null, hint: null };
const gateway = { message: "Bad Gateway", code: "", details: null, hint: null };
const noTable = { code: "PGRST205", details: null, hint: null, message: "Could not find the table 'public.push_queue' in the schema cache" };
for (const [name, e] of [["Service Unavailable", unavailable], ["Bad Gateway", gateway]] as const) {
  await check(`a hold whose first read answered ${name} is tried again and goes: the iPhone stays quiet`, async () => {
    const q = queue([{ id: 1, sub_id: "phone-a", rem_id: "r1", fire_at: iso(t0 + 2 * H), sent_at: null }]);
    const p = page(q, t0);
    p.sleep(wakeAt);
    q.err.push(e);
    await p.vault();
    assert.equal(state(q), "r1:queued", "the first try failed");
    await p.at(t0 + MIN);
    await p.at(t0 + 2 * MIN);
    assert.equal(state(q), "r1:held", "held on a later try");
  });
}
await check("a put back that answered Service Unavailable is tried again: the reminder rings after all", async () => {
  const q = queue([{ id: 1, sub_id: "phone-a", rem_id: "r1", fire_at: iso(t0 + 5 * H), sent_at: null }]);
  const p = page(q, t0);
  p.sleep(wakeAt);
  await p.at(t0);
  assert.equal(state(q), "r1:held");
  const early = t0 + 2 * H;
  p.wake(early);
  q.err.push(unavailable, unavailable);
  await p.at(early);
  await p.at(early + MIN);
  await p.at(early + 3 * MIN);
  assert.equal(state(q), "r1:queued", "back in the queue for its time");
});
await check("a project with no push table counts as done: asked once, not on every tick", async () => {
  const q = queue([]);
  const p = page(q, t0);
  p.sleep(wakeAt);
  q.err.push(noTable);
  await p.vault();
  const asked = q.calls.length;
  for (let i = 1; i <= 10; i++) await p.at(t0 + i * MIN);
  assert.equal(q.calls.length, asked, "not asked again");
});
await check("a server that keeps failing is asked less and less often, never more than every ten minutes apart", async () => {
  const q = queue([{ id: 1, sub_id: "phone-a", rem_id: "r1", fire_at: iso(t0 + 4 * H), sent_at: null }]);
  const p = page(q, t0);
  p.sleep(wakeAt);
  const tries: number[] = [];
  for (let i = 0; i <= 120; i++) {   // an hour of half minute ticks, every answer an error
    const before = q.calls.length;
    q.err.length = 0; for (let k = 0; k < 4; k++) q.err.push(unavailable);
    await p.at(t0 + i * 30_000);
    if (q.calls.length > before) tries.push(i * 30_000);
  }
  assert.ok(tries.length >= 4 && tries.length <= 12, `${tries.length} tries in an hour`);
  const gaps = tries.slice(1).map((t, i) => t - tries[i]);
  assert.ok(gaps.every((g, i) => i === 0 || g >= gaps[i - 1]), `gaps grow: ${gaps.map((g) => g / 1000).join(" ")}`);
  assert.ok(Math.max(...gaps) <= 10 * MIN, "never more than ten minutes apart");
  q.err.length = 0;
  await p.at(t0 + 70 * MIN);
  await p.at(t0 + 80 * MIN);
  assert.equal(state(q), "r1:held", "held once the server answers");
});

console.log(`pushhold-r2: ${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
