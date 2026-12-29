// Master 1.88 Gate 2 round 3 (Astra 2): a Mac wake card and a sleep record never cross an owner switch.
//  1. An unattended Night light break saved by owner A runs out on the Mac. The Tab list asks the Mac for its idle time (up
//     to 2.5 s). If A locks and B unlocks before the answer comes, A's old sleep must not reach B: no wake card naming B's
//     unlock, no Sleep log card on B's screen, and no write of A's sleep into B's Fitness settings record.
//  2. Sleep confirmed in the chooser while last night still waits for its Save: that night is saved first (an await). If the
//     owner changes during that save, neither the rest of last night nor the new Lullaby sleep is written into the other
//     owner's vault, and the Night light screen is not started for them.
//  3. The same for a sleep screen coming up (recordAsleep): last night's save, then "went to sleep".
//  4. The ordinary cases (no switch) still send the card with A's unlock and save into A.
// The real engine (sleepmode/engine.ts), the real Lullaby flow (sleepmode/lullaby.ts) and the real Fitness store
// (fitness/store.ts, fitness/sleep-store.ts), in the Master (Mac) build. The neighbours are small stand ins: the vault (two
// fictional owners, one open at a time; its put refuses exactly as core/vault.ts put does, on its expectedAccount and current
// guards), the Mac bridge (records what the page posts), the Fitness push (runs the save at once). FICTIONAL data only.
// Silent: no audio, no network, no window, nothing left running.
// Run: node --experimental-strip-types tests/sleep-origin.test.ts
// ORIGIN_ROOT=<another web tree> runs it against that tree (the 1.88 tip before this fix fails).
import assert from "node:assert/strict";
import { build, type Plugin } from "esbuild";
import { existsSync, readFileSync } from "node:fs";
import vm from "node:vm";

const slash = (p: string) => p.replace(/\/?$/, "/");
const here = new URL("..", import.meta.url).pathname;
const root = process.env.ORIGIN_ROOT ? slash(process.env.ORIGIN_ROOT) : here;
const MIN = 60_000, H = 3_600_000;
const iso = (t: number) => new Date(t).toISOString();

const T = "globalThis.__t";
const stand: Record<string, string> = {
  // The vault: the open owner's snapshot. put refuses as core/vault.ts putRecord does (its checkAccount), then lands in the
  // vault open at that moment (on the Mac's Tab list: the main page's, through fitOp).
  "src/core/vault.ts": `export const vaultStore = { get: () => ${T}.snap(), subscribe: (l) => { ${T}.subs.push(l); return () => {}; } };
    export const sb = null; export const setMerger = () => {}; export const listenFitPoke = () => () => {}; export const sync = async () => {};
    export async function put(kind, data, opts = {}) { return ${T}.put(kind, data, opts); }
    export async function remove(id) { return ${T}.remove(id); }`,
  "src/fitness/sync.ts": `export const fitPush = { write: (f) => f(), kick() {}, force: async () => true };`,
  "src/core/actions.ts": `export const saveSettings = async (f, who) => { ${T}.settings.push({ who, open: ${T}.owner }); };`,
  "src/core/lowpower.ts": `export const lpInterval = (k, f) => { ${T}.ticks.push(f); return 0; }; export const lowPower = () => false; export const lpClear = () => {};`,
  "src/master.ts": `export const Master = true; export const masterInOverlay = () => ${T}.overlay; export const masterPost = (m) => ${T}.posts.push(JSON.parse(JSON.stringify(m)));
    export const masterLullSidNow = () => ${T}.mirrorSid(); export const masterSleepAccountNow = () => ${T}.mirrorAccount();
    export const masterSettingsNow = () => null; export const onMasterSettings = () => {};`,
  "src/gos/bridge.ts": `export const GOS = false; export const gosPost = () => {}; export const onShell = () => {};`,
  "src/sleepmode/squad.ts": `export const onSleepSquad = () => {}; export const sleepSquadNow = () => null;`,
  "src/sleepmode/once.ts": `export const cancelMacOnceEdits = () => {}; export const clearSpentOnce = () => {}; export const macOnceResult = () => {};
    export const onceAuthAnswer = () => {}; export const onceFromShell = () => {}; export const onceOn = () => false;`,
  "src/sleepmode/hush.ts": ``,
  "src/sleepmode/pushhold-db.ts": `export const supabasePushDb = { pending: async () => [], held: async () => [], hold: async () => {}, release: async () => {}, drop: async () => {} };`,
  "src/remweb.ts": `export const resyncPush = () => {};`,
  "src/meetingreminders.ts": `export const meetingEventsFor = () => [];`,
};
const standIns: Plugin = { name: "stand-ins", setup(b) {
  b.onLoad({ filter: /\.(ts|tsx)$/ }, (a) => {
    const rel = a.path.startsWith(root) ? a.path.slice(root.length) : null;
    if (rel && rel in stand) return { contents: stand[rel], loader: "js" };
    return null;
  });
} };
// Gate 2 r6 (Astra 4): the same page in the phone build (MODE gos), its shell's sleep:state reaching the engine's onShell.
const phoneBridge = `export const GOS = true; export const gosPost = (m) => ${T}.posts.push(JSON.parse(JSON.stringify(m))); export const onShell = (f) => { ${T}.shell = f; };`;
async function bundle(mode: "ps" | "gos") {
  const plugin: Plugin = mode === "ps" ? standIns : { name: "stand-ins-gos", setup(b) {
    b.onLoad({ filter: /\.(ts|tsx)$/ }, (a) => {
      const rel = a.path.startsWith(root) ? a.path.slice(root.length) : null;
      if (rel === "src/gos/bridge.ts") return { contents: phoneBridge, loader: "js" };
      if (rel && rel in stand) return { contents: stand[rel], loader: "js" };
      return null;
    });
  } };
  const { outputFiles } = await build({ absWorkingDir: root, nodePaths: [here + "node_modules"], stdin: { resolveDir: root, contents: `
  export * as engine from "./src/sleepmode/engine";
  export * as lullaby from "./src/sleepmode/lullaby";
  export * as store from "./src/fitness/store";
` }, bundle: true, format: "cjs", platform: "browser", write: false, logLevel: "silent", jsx: "automatic", plugins: [plugin],
  loader: { ".css": "empty", ".png": "empty", ".svg": "empty", ".webp": "empty", ".mp3": "empty", ".wav": "empty" },
  define: { "process.env.NODE_ENV": '"production"', "import.meta.env": JSON.stringify({ MODE: mode, DEV: false, BASE_URL: "/client/" }),
    __MASTER_VERSION__: JSON.stringify({ name: "V1.88", build: "fixture" }), __MASTER_WHATSNEW__: '""', __WEB_SRC__: '""', __WEB_BUILT__: '""',
    __MASTER_BUILD__: JSON.stringify({ flavour: null, core: null, profile: null, features: JSON.parse(readFileSync(root + (existsSync(root + "core-root/features.json") ? "core-root/features.json" : "../features.json"), "utf8")).features, own: null }) } });
  return new vm.Script(outputFiles[0].text, { filename: `sleep-origin-${mode}.cjs` });
}
const code = await bundle("ps");
const phoneCode = await bundle("gos");

type Doc = { id: string; ws: null; kind: string; data: any; author: string; updatedAt: string };
type Owner = { id: string; sid: string; docs: Map<string, Doc> };
const fitDoc = (id: string, owner: string, prefs: object): Doc => ({ id, ws: null, kind: "fit", data: prefs, author: owner, updatedAt: iso(0) });

/** One Mac page: the Tab list (overlay true: its vault is a mirror named "ps-overlay", its unlock is the session the main page
 *  named in the mirror) or the main page (it holds the vault: its userId is the owner's). Two fictional owners, A and B. */
function page(overlay: boolean, now: number, script: vm.Script = code) {
  const owners: Record<string, Owner> = {
    A: { id: "owner-a-fictional", sid: "sidA0000", docs: new Map() },
    B: { id: "owner-b-fictional", sid: "sidB0000", docs: new Map() },
  };
  let clock = now;
  let snapCache: any = null;
  const t = {
    overlay, owner: "A" as "A" | "B" | null, subs: [] as (() => void)[], ticks: [] as (() => void)[], posts: [] as any[],
    settings: [] as { who: string; open: string | null }[], writes: [] as { owner: string | null; kind: string; data: any }[],
    refused: 0, onPut: null as null | ((kind: string) => void), gate: null as null | Promise<void>,
    snap() {
      if (snapCache) return snapCache;
      const o = t.owner ? owners[t.owner] : null;
      snapCache = o ? { status: "unlocked", role: "owner", red: false, primary: false, userId: overlay ? "ps-overlay" : o.id, username: null, online: true, syncing: false,
        pendingCount: 0, lastSync: iso(clock), syncError: null, local: null, docs: new Map(o.docs), version: 1 }
        : { status: "locked", role: null, red: false, primary: false, userId: null, username: null, online: true, syncing: false, pendingCount: 0, lastSync: null, syncError: null, local: null, docs: new Map(), version: 1 };
      return snapCache;
    },
    mirrorSid: () => (t.owner ? owners[t.owner].sid : null),
    mirrorAccount: () => (t.owner ? owners[t.owner].id : null),
    async put(kind: string, data: any, opts: any) {
      const s = t.snap();
      // core/vault.ts putRecord's checkAccount, as written there
      if (opts.current?.() === false || (opts.expectedAccount != null && (s.status !== "unlocked" || s.userId !== opts.expectedAccount))) { t.refused++; throw new Error("Vault changed."); }
      if (!t.owner) throw new Error("Vault is locked.");
      const o = owners[t.owner];
      const id = opts.id ?? `${kind}-${t.owner}-${o.docs.size}`;
      o.docs.set(id, { id, ws: null, kind, data: structuredClone(data), author: o.id, updatedAt: iso(clock) });
      t.writes.push({ owner: t.owner, kind, data: structuredClone(data) });
      snapCache = null;
      const hook = t.onPut; t.onPut = null; hook?.(kind);
      if (t.gate) await t.gate;   // this write is still on its way (encrypting, persisting): the Fitness lane waits
      await Promise.resolve();
      for (const f of t.subs) f();
      return id;
    },
    async remove(id: string) { if (t.owner) owners[t.owner].docs.delete(id); snapCache = null; },
  };
  class PageDate extends Date {
    constructor(...a: unknown[]) { if (a.length === 0) super(clock); else super(...(a as [string])); }
    static now() { return clock; }
  }
  const ev = new EventTarget();
  const values = new Map<string, string>();
  const askTimers: (() => void)[] = [];
  const ctx = vm.createContext({ module: { exports: {} as Record<string, any> }, __t: t, console: { ...console, log() {}, warn() {}, error() {}, info() {} },
    Date: PageDate, Math, JSON, Promise, Map, Set, WeakMap, URL, Intl, Number, String, Boolean, Array, Object, Error, TypeError, RegExp, Symbol, crypto, queueMicrotask, structuredClone, Uint8Array,
    // Gate 2 r11: the phone or Mac ask's 2.5 s "no answer" runs only when a test says the time has passed (askTimeout).
    setTimeout: (f: () => void, ms: number) => (ms === 2500 ? (askTimers.push(f), 0) : setTimeout(f, Math.min(ms, 50)).unref()), clearTimeout, setInterval: () => 0, clearInterval: () => {},
    navigator: { onLine: true, userAgent: "Macintosh" }, location: new URL("https://example.test/client/"),
    localStorage: { getItem: (k: string) => values.get(k) ?? null, setItem: (k: string, v: string) => values.set(k, v), removeItem: (k: string) => values.delete(k) },
    document: Object.assign(new EventTarget(), { visibilityState: "visible", querySelector: () => null, documentElement: {} }),
    getComputedStyle: () => ({ getPropertyValue: () => "" }),
    addEventListener: ev.addEventListener.bind(ev), removeEventListener: ev.removeEventListener.bind(ev), dispatchEvent: ev.dispatchEvent.bind(ev), Event, EventTarget,
  });
  ctx.window = ctx; ctx.globalThis = ctx; ctx.self = ctx;
  script.runInContext(ctx);
  const m = (ctx.module as { exports: Record<string, any> }).exports;
  const settle = (ms = 30) => new Promise<void>((r) => setTimeout(r, ms));
  return {
    t, m, owners,
    /** A locks, then `to` unlocks (a new unlock: the main page mints a new session). */
    switchTo(to: "A" | "B" | null) { t.owner = null; snapCache = null; for (const f of t.subs) f(); t.owner = to; if (to) owners[to].sid = `${owners[to].sid.slice(0, 4)}${Math.random().toString(16).slice(2, 6)}`; snapCache = null; for (const f of t.subs) f(); },
    seed(who: "A" | "B", prefs: object) { owners[who].docs.set(`fit-${who}`, fitDoc(`fit-${who}`, owners[who].id, prefs)); snapCache = null; },
    at(ms: number) { clock = ms; snapCache = null; },
    settle,
    tick() { for (const f of t.ticks) f(); },
    idleAnswer(ms: number) { (ctx as any).__psSleep({ idleMs: ms }); },
    shell(m: object) { (ctx as any).__psSleep(m); },
    /** Gate 2 r6 (Astra 1): what the Mac's evaluateJavaScript does in each page, "window.__psSleep && window.__psSleep(...)":
     *  true when this page had a receiver. */
    deliver(m: object) { const f = (ctx as any).__psSleep; if (f) f(m); return !!f; },
    /** The phone's sleep:state (WebHost.post), into the engine's onShell (phone build only). */
    phone(m: object) { (t as any).shell(m); },
    /** Holds the Fitness write lane: an earlier write of A's is still on its way; returns its release. */
    hold() { let open!: () => void; t.gate = new Promise<void>((r) => { open = r; }); void m.store.savePrefs({ sleepTarget: 400 }).catch(() => {}); return () => { t.gate = null; open(); }; },
    sleepOpen(who: "A" | "B") { return owners[who].docs.get(`fit-${who}`)?.data?.sleepOpen ?? null; },
    /** Gate 2 r11: the 2.5 seconds of every ask out now have passed. */
    askTimeout() { for (const f of askTimers.splice(0)) f(); },
  };
}

let passed = 0, failed = 0;
const check = async (name: string, f: () => Promise<void>) => {
  try { await f(); passed++; console.log(`ok - ${name}`); }
  catch (e) { failed++; console.log(`not ok - ${name}\n    ${String((e as Error).message || e).split("\n")[0]}`); }
};
const bed = Date.parse("2026-12-11T23:00:00Z");
// A Night light sleep of A's, on a break taken on this Mac that ended long ago: its asks are all over, it ends by itself.
const brokenNight = (now: number) => ({ sleepOpen: { at: iso(bed), tz: "UTC", lull: { v: 1, mode: "night", until: iso(bed + 8 * H), ai: false, skip: [], from: "mac" },
  paused: iso(now - 40 * MIN), brk: { from: iso(now - 40 * MIN), until: iso(now - 30 * MIN), dev: "mac" } } });
const lullCards = (p: ReturnType<typeof page>) => p.t.posts.filter((x) => x.type === "lull:woke");

await check("Astra 2: A's break runs out, B unlocks while the Tab list waits for the Mac's idle time: nothing of A's reaches B", async () => {
  const now = bed + 5 * H;
  const p = page(true, now);
  p.seed("A", brokenNight(now));
  p.m.engine.startSleepEngine();
  p.m.lullaby.startLullaby(null);
  await p.settle();
  p.t.posts.length = 0;
  p.tick();
  await p.settle(5);
  assert.ok(p.t.posts.some((x) => x.type === "sleep:idle"), "the page asked the Mac for its idle time");
  p.switchTo("B");
  p.idleAnswer(10 * MIN);
  await p.settle(120);
  assert.deepEqual(lullCards(p).map((x) => x.sid), [], "no wake card is sent (A's card naming B's unlock passes the island's check)");
  assert.equal(p.m.engine.sleepState().woke, null, "no Sleep log card of A's on B's screen");
  assert.deepEqual(p.t.writes.filter((w) => w.owner === "B"), [], "nothing written into B's vault");
  assert.equal(p.sleepOpen("B"), null, "B has no open sleep of A's");
});

await check("Astra 2: the same timeout with no switch still ends A's sleep, sends A's card and saves into A", async () => {
  const now = bed + 5 * H;
  const p = page(true, now);
  p.seed("A", brokenNight(now));
  p.m.engine.startSleepEngine();
  p.m.lullaby.startLullaby(null);
  await p.settle();
  p.t.posts.length = 0;
  p.tick();
  await p.settle(5);
  p.idleAnswer(10 * MIN);
  await p.settle(120);
  assert.deepEqual(lullCards(p).map((x) => x.sid), [p.owners.A.sid], "A's card, naming A's unlock");
  const o = p.sleepOpen("A");
  assert.ok(o?.woke, "A's sleep ended (woke saved into A)");
  assert.equal(p.t.writes.every((w) => w.owner === "A"), true);
});

await check("Astra 2: the idle answer never comes (2.5 s) and B unlocks meanwhile: nothing of A's reaches B", async () => {
  const now = bed + 5 * H;
  const p = page(true, now);
  p.seed("A", brokenNight(now));
  p.m.engine.startSleepEngine();
  p.m.lullaby.startLullaby(null);
  await p.settle();
  p.t.posts.length = 0;
  p.tick();
  await p.settle(5);
  p.switchTo("B");
  await p.settle(150);   // the page's own 2.5 s wait (the stand in timer runs it sooner)
  assert.deepEqual(lullCards(p), []);
  assert.deepEqual(p.t.writes.filter((w) => w.owner === "B"), []);
  assert.equal(p.m.engine.sleepState().woke, null);
});

await check("Astra 2: A locks and opens again during the wait (a new unlock of the same owner): the old wait is dropped too", async () => {
  const now = bed + 5 * H;
  const p = page(true, now);
  p.seed("A", brokenNight(now));
  p.m.engine.startSleepEngine();
  p.m.lullaby.startLullaby(null);
  await p.settle();
  p.t.posts.length = 0;
  p.tick();
  await p.settle(5);
  const before = p.owners.A.sid;
  p.switchTo("A");
  assert.notEqual(p.owners.A.sid, before);
  p.idleAnswer(10 * MIN);
  await p.settle(120);
  assert.deepEqual(lullCards(p).filter((x) => x.sid !== before), [], "no card naming the new unlock");
  assert.deepEqual(p.t.writes, [], "no write from the old wait");
});

// Last night, woken and never saved (it waits for its Save), then Lullaby confirmed: that night is saved first.
const unsaved = (now: number) => ({ sleepOpen: { at: iso(now - 30 * H), tz: "UTC", woke: iso(now - 22 * H) } });
const lull = (now: number) => ({ v: 1, mode: "night", until: iso(now + 8 * H), ai: false, skip: [], from: "mac" });
const timer = (now: number) => ({ at: iso(now + 8 * H), mins: 480, style: "gentle" });

await check("Astra 2: B unlocks during the awaited save of A's last night: the new Lullaby sleep is not started in B's vault", async () => {
  const now = bed + 24 * H;
  const p = page(false, now);
  p.seed("A", unsaved(now));
  p.m.lullaby.startLullaby((m: object) => p.t.posts.push(JSON.parse(JSON.stringify(m))));
  await p.settle();
  p.t.posts.length = 0;
  p.t.onPut = () => p.switchTo("B");   // A's last night lands, then B unlocks before the rest
  await p.m.engine.lullBegin(lull(now), timer(now), now);
  await p.settle();
  assert.deepEqual(p.t.writes.filter((w) => w.owner === "B"), [], "nothing written into B's vault");
  assert.equal(p.sleepOpen("B"), null, "B has no Lullaby sleep it never started");
});

await check("Astra 2: a confirmed chooser whose last-night save crosses a switch does not start the Night light screen for B", async () => {
  const now = bed + 24 * H;
  const p = page(false, now);
  p.seed("A", unsaved(now));
  p.m.lullaby.startLullaby((m: object) => p.t.posts.push(JSON.parse(JSON.stringify(m))));
  await p.settle();
  // the island's Sleep now from A's chooser (main page: its own session names the card)
  const ses = p.t.posts.filter((x) => x.type === "lull:close" && x.sid).pop()?.sid;
  assert.ok(ses, "the main page named its session");
  p.t.posts.length = 0;
  p.t.onPut = () => p.switchTo("B");
  p.m.lullaby.lullIslandAction(`go|${JSON.stringify({ mode: "night", until: now + 8 * H, ai: false, skip: [], sid: ses })}`);
  await p.settle(80);
  assert.deepEqual(p.t.writes.filter((w) => w.owner === "B"), [], "nothing written into B's vault");
  assert.deepEqual(p.t.posts.filter((x) => x.type === "sleep:start"), [], "no Night light screen started for B");
});

await check("Astra 2: no switch: last night is saved, then A's Lullaby sleep starts in A", async () => {
  const now = bed + 24 * H;
  const p = page(false, now);
  p.seed("A", unsaved(now));
  p.m.lullaby.startLullaby((m: object) => p.t.posts.push(JSON.parse(JSON.stringify(m))));
  await p.settle();
  await p.m.engine.lullBegin(lull(now), timer(now), now);
  await p.settle();
  const o = p.sleepOpen("A");
  assert.ok(o?.lull && !o.woke, "A's new Lullaby sleep is open");
  assert.ok(p.t.writes.some((w) => w.owner === "A" && w.kind === "fsleep"), "last night went into A's Sleep log");
});

await check("Astra 2: the Mac's screen comes up, B unlocks during the save of A's last night: no went-to-sleep in B", async () => {
  const now = bed + 24 * H;
  const p = page(true, now);
  p.seed("A", unsaved(now));
  p.m.engine.startSleepEngine();
  p.m.lullaby.startLullaby(null);
  await p.settle();
  p.t.onPut = () => p.switchTo("B");   // A's last night lands, then B unlocks before "went to sleep"
  p.shell({ running: true, since: now });   // the Mac says its sleep screen is up (A pressed Sleep)
  await p.settle(80);
  assert.deepEqual(p.t.writes.filter((x) => x.owner === "B"), [], "nothing written into B's vault");
  assert.equal(p.sleepOpen("B"), null);
});

// ---------- Gate 2 round 3 follow up: the single writes and the Tab list's fitOp ----------
const liveNight = () => ({ sleepOpen: { at: iso(bed), tz: "UTC" } });
const sleepWrites = (p: ReturnType<typeof page>, who: "A" | "B") => p.t.writes.filter((w) => w.owner === who && w.kind === "fit" && "sleepOpen" in w.data);

for (const [name, setup, act] of [
  ["Wake up", (_p: ReturnType<typeof page>) => liveNight(), (p: ReturnType<typeof page>, now: number) => p.m.engine.wokeUp(now)],
  ["a break", (_p: ReturnType<typeof page>) => liveNight(), async (p: ReturnType<typeof page>) => p.m.engine.chooseBreak(15)],
  ["5 more minutes", (_p: ReturnType<typeof page>) => ({ sleepOpen: { at: iso(bed), tz: "UTC", paused: iso(bed + 4 * H), brk: { from: iso(bed + 4 * H), until: iso(bed + 4 * H + 10 * MIN), dev: "mac" } } }),
    async (p: ReturnType<typeof page>) => p.m.engine.breakMore()],
] as const) {
  await check(`Astra 2 follow up: ${name} pressed for A, its write waits in the Fitness lane, B unlocks: nothing goes into B`, async () => {
    const now = bed + 4 * H + 5 * MIN;
    const p = page(true, now);
    p.seed("A", setup(p));
    p.m.engine.startSleepEngine();
    p.m.lullaby.startLullaby(null);
    await p.settle();
    if (name === "a break") { await p.m.engine.wokeUp(now); await p.settle(); assert.ok(p.m.engine.sleepState().choose, "the chooser is up"); }
    const release = p.hold();
    void act(p, now);
    await p.settle(5);
    p.switchTo("B");
    release();
    await p.settle(80);
    assert.deepEqual(sleepWrites(p, "B"), [], "no sleep of A's written into B's vault");
    assert.equal(p.sleepOpen("B"), null);
  });
}

await check("Astra 2 follow up: the same Wake up with no switch still keeps the wake time in A", async () => {
  const now = bed + 4 * H;
  const p = page(true, now);
  p.seed("A", liveNight());
  p.m.engine.startSleepEngine();
  p.m.lullaby.startLullaby(null);
  await p.settle();
  const release = p.hold();
  void p.m.engine.wokeUp(now);
  await p.settle(5);
  release();
  await p.settle(80);
  assert.ok(p.sleepOpen("A")?.paused, "A's sleep waits for Up or a break");
});

// ---------- the Fitness lane itself (fitness/store.ts queue): every queued write, whoever wrote it ----------
for (const [name, act] of [
  ["Fitness settings (no guard of its own)", (p: ReturnType<typeof page>) => p.m.store.savePrefs({ sleepTarget: 300 })],
  ["a program (Gym)", (p: ReturnType<typeof page>) => p.m.store.saveProgram({ name: "fixture program", days: [], createdAt: iso(0), updatedAt: iso(0) } as never, "prog-fixture-a")],
  ["Wake me up in (setWakeIn)", (p: ReturnType<typeof page>) => p.m.engine.setWakeIn(30)],
  ["Don't log (discardSleep)", (p: ReturnType<typeof page>) => p.m.engine.discardSleep()],
  ["Sleep pressed with Wake me up in (goToSleep)", (p: ReturnType<typeof page>) => p.m.engine.goToSleep({ wakeIn: 20 })],
] as const) {
  await check(`Astra 2 lane: ${name} queued under A runs after B unlocks: dropped, B's vault untouched`, async () => {
    const now = bed + 4 * H;
    const p = page(true, now);
    p.seed("A", liveNight());
    p.seed("B", { sleepOpen: { at: iso(bed + 30 * MIN), tz: "UTC" } });   // B's own sleep, which must stay as it is
    p.m.engine.startSleepEngine();
    p.m.lullaby.startLullaby(null);
    await p.settle();
    const bBefore = JSON.stringify(p.sleepOpen("B"));
    const release = p.hold();          // an earlier write of A's is still on its way
    void Promise.resolve(act(p)).catch(() => {});
    await p.settle(5);
    p.switchTo("B");
    release();
    await p.settle(80);
    assert.deepEqual(p.t.writes.filter((w) => w.owner === "B"), [], "nothing written into B's vault");
    assert.equal(JSON.stringify(p.sleepOpen("B")), bBefore, "B's own sleep unchanged");
    assert.ok(p.t.posts.some((x) => x.type === "log" && /queued Fitness write from another unlock was dropped/.test(x.text)) || p.t.refused > 0, "dropped (and logged)");
  });
}

await check("Astra 2 lane: the drop is logged by the lane itself (a Fitness write with no guard of its own)", async () => {
  const p = page(true, bed);
  p.seed("A", liveNight());
  p.m.lullaby.startLullaby(null);
  await p.settle();
  const release = p.hold();
  const w = p.m.store.savePrefs({ sleepTarget: 300 });
  p.switchTo("B");
  release();
  await assert.rejects(w, /Vault changed/);
  assert.ok(p.t.posts.some((x) => x.type === "log" && x.text === "sleep: a queued Fitness write from another unlock was dropped"));
  assert.equal(p.t.refused, 0, "dropped by the lane, before put");
});

await check("Astra 2 lane: no switch: queued writes still land in A, in order", async () => {
  const p = page(true, bed);
  p.seed("A", liveNight());
  p.m.lullaby.startLullaby(null);
  await p.settle();
  const release = p.hold();
  const a = p.m.store.savePrefs({ sleepTarget: 300 });
  const b = p.m.store.savePrefs({ sleepTarget: 310 });
  release();
  await a; await b;
  assert.equal(p.owners.A.docs.get("fit-A")?.data.sleepTarget, 310);
  assert.ok(p.t.writes.every((x) => x.owner === "A"));
});

await check("Astra 2 lane: A locks and opens again (a new unlock) while a write waits: dropped too", async () => {
  const p = page(true, bed);
  p.seed("A", liveNight());
  p.m.lullaby.startLullaby(null);
  await p.settle();
  const release = p.hold();
  const w = p.m.store.savePrefs({ sleepTarget: 300 });
  p.switchTo("A");
  release();
  await assert.rejects(w, /Vault changed/);
  assert.notEqual(p.owners.A.docs.get("fit-A")?.data.sleepTarget, 300);
});

await check("Astra 2 follow up: the main page saves a Tab list fitOp only from its own current unlock", async () => {
  const now = bed;
  const p = page(false, now);
  p.m.lullaby.startLullaby((m: object) => p.t.posts.push(JSON.parse(JSON.stringify(m))));
  await p.settle();
  const sidA = p.m.lullaby.lullSidNow();
  assert.ok(sidA, "the main page has a session for A");
  assert.equal(p.m.lullaby.fitOpInUnlock(sidA), true, "A's write, A's unlock: saved");
  assert.equal(p.m.lullaby.fitOpInUnlock(undefined), false, "a write naming no unlock while an owner is open: refused");
  assert.equal(p.m.lullaby.fitOpInUnlock("not a session!"), false);
  p.switchTo("B");
  const sidB = p.m.lullaby.lullSidNow();
  assert.ok(sidB && sidB !== sidA);
  assert.equal(p.m.lullaby.fitOpInUnlock(sidA), false, "A's write arriving after B unlocked: refused");
  assert.equal(p.m.lullaby.fitOpInUnlock(sidB), true);
  p.switchTo("A");
  assert.equal(p.m.lullaby.fitOpInUnlock(sidA), false, "A's write from before a lock and a new unlock of A: refused");
});

await check("Astra 2 follow up: master.ts names the unlock on every Tab list fitOp and checks it before any write", async () => {
  const ps = readFileSync(root + "src/master.ts", "utf8");
  assert.match(ps, /masterPost\(\{ type: "looks", patch: \{ fitOp: \{ \.\.\.w, sid: mirrorLullSid \} \} \}\)/, "the Tab list sends the mirror's session with the write");
  assert.doesNotMatch(ps, /patch: \{ fitOp: w \}/, "no fitOp without its unlock");
  const i = ps.indexOf("async function runFitOp(");
  const body = ps.slice(i, ps.indexOf("\n}\n", i));
  const check = body.indexOf("if (!fitOpInUnlock(w.sid))");
  assert.ok(check > 0, "runFitOp checks the unlock");
  assert.ok(check < body.indexOf("put("), "before it writes");
  assert.ok(check < body.indexOf("remove"), "before it removes");
  assert.equal(body.slice(check, body.indexOf("await put(")).includes("await"), false, "no wait between the check and the write");
});

// ---------- Gate 2 round 4 (Astra 2): Save on the wake card and a Night light refusal never close another owner's sleep ----------
// A's sleep, woken and waiting on its card; B's own sleep, still going (it must stay exactly as it is).
const wokenA = () => ({ sleepOpen: { at: iso(bed), tz: "UTC", woke: iso(bed + 7 * H) } });
const runningB = () => ({ sleepOpen: { at: iso(bed + 30 * MIN), tz: "UTC" } });
const logA = (now: number) => ({ day: "2026-12-12", start: iso(bed), end: iso(bed + 7 * H), tz: "UTC", src: "sleepmode", at: iso(now) });

await check("Astra r4 2: Save on A's wake card, B unlocks after A's Sleep log write: B's running sleep is not closed", async () => {
  const now = bed + 7 * H + 5 * MIN;
  const p = page(true, now);
  p.seed("A", wokenA());
  p.seed("B", runningB());
  p.m.engine.startSleepEngine();
  p.m.lullaby.startLullaby(null);
  await p.settle();
  const bBefore = JSON.stringify(p.sleepOpen("B"));
  p.t.onPut = (kind) => { if (kind === "fsleep") p.switchTo("B"); };   // A's Sleep log lands, then B unlocks
  await p.m.engine.confirmSleep(logA(now)).catch(() => {});
  await p.settle(80);
  assert.ok(p.t.writes.some((w) => w.owner === "A" && w.kind === "fsleep"), "A's Sleep log went into A");
  assert.deepEqual(p.t.writes.filter((w) => w.owner === "B"), [], "nothing written into B's vault");
  assert.equal(JSON.stringify(p.sleepOpen("B")), bBefore, "B's running sleep unchanged");
});

await check("Astra r4 2: Save on A's wake card with no switch: the Sleep log and the closed sleep both land in A", async () => {
  const now = bed + 7 * H + 5 * MIN;
  const p = page(true, now);
  p.seed("A", wokenA());
  p.m.engine.startSleepEngine();
  p.m.lullaby.startLullaby(null);
  await p.settle();
  await p.m.engine.confirmSleep(logA(now));
  await p.settle(40);
  assert.ok(p.t.writes.some((w) => w.owner === "A" && w.kind === "fsleep"));
  assert.equal(p.sleepOpen("A"), null, "A's sleep closed");
});

await check("Astra r4 2: Save on A's card after another sleep replaced it in A (same unlock): the new sleep stays open", async () => {
  const now = bed + 7 * H + 5 * MIN;
  const p = page(true, now);
  p.seed("A", wokenA());
  p.m.engine.startSleepEngine();
  p.m.lullaby.startLullaby(null);
  await p.settle();
  // A's card is pressed; while its Sleep log is written another device of A's starts a new sleep
  p.t.onPut = (kind) => { if (kind === "fsleep") { const d = p.owners.A.docs.get("fit-A")!; d.data = { ...d.data, sleepOpen: { at: iso(now), tz: "UTC" } }; p.at(now); } };
  await p.m.engine.confirmSleep(logA(now)).catch(() => {});
  await p.settle(40);
  assert.equal(p.sleepOpen("A")?.at, iso(now), "the newer sleep is still open");
});

const nightB = () => ({ sleepOpen: { at: iso(bed + 20 * MIN), tz: "UTC", lull: { v: 1, mode: "night", until: iso(bed + 8 * H), ai: false, skip: [], from: "mac" }, timer: { at: iso(bed + 8 * H), mins: 460, style: "gentle" } } });

await check("Astra r4 2: Night light started for A, B unlocks with its own Night light sleep, A's late refusal arrives: B's sleep stays", async () => {
  const now = bed + 10 * MIN;
  const p = page(true, now);
  p.seed("A", {});
  p.seed("B", nightB());
  p.m.engine.startSleepEngine();
  p.m.lullaby.startLullaby(null);
  await p.settle();
  assert.equal(await p.m.engine.lullBegin(lull(now), timer(now), now), true, "A's Night light sleep started");
  await p.settle();
  assert.ok(p.sleepOpen("A")?.lull, "A's Lullaby sleep is open");
  p.switchTo("B");
  await p.settle();
  const bBefore = JSON.stringify(p.sleepOpen("B"));
  p.shell({ running: false, refused: "protected" });   // the Mac's refusal of A's screen, delivered late
  await p.settle(80);
  assert.deepEqual(p.t.writes.filter((w) => w.owner === "B"), [], "nothing written into B's vault");
  assert.equal(JSON.stringify(p.sleepOpen("B")), bBefore, "B's Night light sleep unchanged");
});

await check("Astra r4 2: Night light started for A, A locks and opens again, the old refusal arrives: nothing is taken back", async () => {
  const now = bed + 10 * MIN;
  const p = page(true, now);
  p.seed("A", {});
  p.m.engine.startSleepEngine();
  p.m.lullaby.startLullaby(null);
  await p.settle();
  await p.m.engine.lullBegin(lull(now), timer(now), now);
  await p.settle();
  const before = JSON.stringify(p.sleepOpen("A"));
  const n = p.t.writes.length;
  p.switchTo("A");
  await p.settle();
  p.shell({ running: false, refused: "protected" });
  await p.settle(80);
  assert.equal(p.t.writes.length, n, "no write from the old unlock's rollback");
  assert.equal(JSON.stringify(p.sleepOpen("A")), before);
});

await check("Astra r4 2: Night light refused with no switch: A's new sleep is taken back, in A", async () => {
  const now = bed + 10 * MIN;
  const p = page(true, now);
  p.seed("A", {});
  p.m.engine.startSleepEngine();
  p.m.lullaby.startLullaby(null);
  await p.settle();
  await p.m.engine.lullBegin(lull(now), timer(now), now);
  await p.settle();
  assert.ok(p.sleepOpen("A")?.lull);
  p.shell({ running: false, refused: "protected" });
  await p.settle(80);
  assert.equal(p.sleepOpen("A"), null, "the new sleep is taken back");
  assert.ok(p.t.writes.every((w) => w.owner === "A"));
});

await check("Astra r4 2: Night light kept on A's earlier sleep, refused with no switch: only its Lull and timer go", async () => {
  const now = bed + 10 * MIN;
  const p = page(true, now);
  p.seed("A", { sleepOpen: { at: iso(bed), tz: "UTC" } });
  p.m.engine.startSleepEngine();
  p.m.lullaby.startLullaby(null);
  await p.settle();
  await p.m.engine.lullBegin(lull(now), timer(now), now);
  await p.settle();
  p.shell({ running: false, refused: "protected" });
  await p.settle(80);
  const o = p.sleepOpen("A");
  assert.equal(o?.at, iso(bed), "the earlier sleep stays");
  assert.equal(o?.lull, null);
  assert.equal(o?.timer ?? null, null);
});

// Gate 2 r5 (Astra 6): a refusal carries no start of its own, so one that may belong to an earlier start changes nothing.
await check("Astra r5 6: A starts Night light, B unlocks and starts its own, A's late refusal arrives: B keeps its sleep", async () => {
  const now = bed + 10 * MIN;
  const p = page(true, now);
  p.seed("A", {});
  p.seed("B", {});
  p.m.engine.startSleepEngine();
  p.m.lullaby.startLullaby(null);
  await p.settle();
  assert.equal(await p.m.engine.lullBegin(lull(now), timer(now), now), true, "A's Night light sleep started");
  await p.settle();
  assert.ok(p.sleepOpen("A")?.lull, "A's Lullaby sleep is open");
  p.switchTo("B");
  await p.settle();
  const later = now + MIN;
  p.at(later);
  assert.equal(await p.m.engine.lullBegin(lull(later), timer(later), later), true, "B's Night light sleep started");
  await p.settle();
  const bBefore = JSON.stringify(p.sleepOpen("B"));
  assert.ok(p.sleepOpen("B")?.lull, "B's Lullaby sleep is open");
  const n = p.t.writes.length;
  p.shell({ running: false, refused: "protected" });   // the Mac's refusal of A's screen, delivered late
  await p.settle(80);
  assert.equal(p.t.writes.length, n, "no rollback write");
  assert.equal(JSON.stringify(p.sleepOpen("B")), bBefore, "B keeps its Night light sleep");
});

await check("Astra r5 6: the same two starts of one owner, then one refusal: neither sleep is taken back (it cannot tell which start it answers)", async () => {
  const now = bed + 10 * MIN;
  const p = page(true, now);
  p.seed("A", {});
  p.m.engine.startSleepEngine();
  p.m.lullaby.startLullaby(null);
  await p.settle();
  await p.m.engine.lullBegin(lull(now), timer(now), now);
  await p.settle();
  p.at(now + MIN);
  await p.m.engine.lullBegin(lull(now + MIN), timer(now + MIN), now + MIN);
  await p.settle();
  const before = JSON.stringify(p.sleepOpen("A"));
  p.shell({ running: false, refused: "protected" });
  await p.settle(80);
  assert.equal(JSON.stringify(p.sleepOpen("A")), before, "the open sleep stays");
});

// ---------- Gate 2 r6 (Astra 1): the island's Go lands in the Mac's main page, which keeps the rollback ----------
// Both pages, each with its own modules (as the Mac's two WebViews): the main page (it holds the vault, its island answer
// starts the sleep) and the Tab list (it runs the engine and mirrors the main page's records). The Mac sends the state to
// both with "window.__psSleep && window.__psSleep(...)".
async function twoPages(now: number, seedA: object = {}) {
  const main = page(false, now); main.seed("A", seedA); main.seed("B", {});
  main.m.engine.startSleepEngine(); main.m.lullaby.startLullaby((x: object) => main.t.posts.push(JSON.parse(JSON.stringify(x))));
  const list = page(true, now); list.seed("A", seedA);
  list.m.engine.startSleepEngine(); list.m.lullaby.startLullaby(null);
  await main.settle();
  return { main, list };
}
async function islandGo(main: ReturnType<typeof page>, now: number) {
  const sid = main.m.lullaby.lullSidNow();
  main.m.lullaby.lullIslandAction("go|" + JSON.stringify({ mode: "night", until: now + 8 * H, ai: false, skip: [], sid }));
  await main.settle(100);
}
await check("Astra r6 1: one Night light refused on the Mac, through both pages: the main page takes its new sleep back, once", async () => {
  const now = bed + 10 * MIN;
  const { main, list } = await twoPages(now);
  await islandGo(main, now);
  assert.equal(main.sleepOpen("A")?.lull?.mode, "night", "the island's Go started Night light in the main page");
  assert.ok(main.t.posts.some((x) => x.type === "sleep:start"), "and asked the Mac for the screen");
  list.seed("A", { sleepOpen: structuredClone(main.sleepOpen("A")) });   // the Tab list's mirror
  const mainWrites = main.t.writes.length, listWrites = list.t.writes.length;
  const refusal = { running: false, since: null, onBattery: true, pct: 12, refused: "battery" };
  const inList = list.deliver(refusal), inMain = main.deliver(refusal);
  await main.settle(100);
  assert.equal(inList, true, "the Tab list hears it (its note)");
  assert.equal(inMain, true, "the main page hears it too");
  assert.equal(main.sleepOpen("A"), null, "the refused sleep is taken back");
  assert.equal(main.t.writes.length - mainWrites, 1, "one rollback write, in the main page");
  assert.equal(list.t.writes.length - listWrites, 0, "none from the Tab list (never a second rollback)");
  assert.ok(main.t.writes.every((w) => w.owner === "A"));
});
await check("Astra r6 1: Night light on an earlier sleep, refused on the Mac through both pages: only its Lull and timer go", async () => {
  const now = bed + 10 * MIN;
  const { main, list } = await twoPages(now, { sleepOpen: { at: iso(bed), tz: "UTC" } });
  await islandGo(main, now);
  assert.equal(main.sleepOpen("A")?.lull?.mode, "night");
  list.seed("A", { sleepOpen: structuredClone(main.sleepOpen("A")) });
  const refusal = { running: false, since: null, refused: "protected" };
  list.deliver(refusal); main.deliver(refusal);
  await main.settle(100);
  const o = main.sleepOpen("A");
  assert.equal(o?.at, iso(bed), "the earlier sleep stays");
  assert.equal(o?.lull, null);
  assert.equal(o?.timer ?? null, null);
});
await check("Astra r6 1: the main page's receiver acts only on a refusal: the screen coming up changes nothing there", async () => {
  const now = bed + 10 * MIN;
  const { main } = await twoPages(now);
  await islandGo(main, now);
  const before = JSON.stringify(main.sleepOpen("A")), n = main.t.writes.length, posts = main.t.posts.length;
  assert.equal(main.deliver({ running: true, since: Date.parse(main.sleepOpen("A").at), onBattery: false, pct: 90 }), true);
  await main.settle(100);
  assert.equal(main.t.writes.length, n, "no write");
  assert.equal(JSON.stringify(main.sleepOpen("A")), before, "the sleep stays");
  assert.equal(main.t.posts.filter((x, i) => i >= posts && x.type !== "log").length, 0, "nothing posted to the Mac");
});

// ---------- Gate 2 r6 (Astra 4): a refusal names the start it answers (the phone's since); an older one changes nothing ----------
await check("Astra r6 4: A's Night light, B's Quiet mode then B's Night light, A's late phone refusal arrives: B keeps its Night light", async () => {
  const now = bed + 10 * MIN;
  const p = page(false, now, phoneCode); p.seed("A", {}); p.seed("B", {});
  p.m.engine.startSleepEngine(); p.m.lullaby.startLullaby(null); await p.settle();
  await p.m.engine.lullBegin(lull(now), timer(now), now);
  p.switchTo("B"); p.at(now + 5000); await p.settle();
  await p.m.engine.lullBegin({ ...lull(now + 5000), mode: "quiet" }, null, now + 5000);
  await p.m.engine.lullEnd(now + 10000); await p.settle();
  p.at(now + 15000);
  await p.m.engine.lullBegin(lull(now + 15000), timer(now + 15000), now + 15000);
  await p.settle();
  const before = JSON.stringify(p.sleepOpen("B"));
  assert.equal(p.sleepOpen("B")?.lull?.mode, "night");
  const n = p.t.writes.length;
  p.phone({ type: "sleep:state", running: true, since: now, refused: "exactAlarm" });   // A's start, as Sleep.kt sendState names it
  await p.settle(80);
  assert.equal(p.t.writes.length, n, "no rollback write");
  assert.equal(JSON.stringify(p.sleepOpen("B")), before, "B's Night light stays");
});
await check("Astra r6 4: a phone refusal naming no start never clears a sleep", async () => {
  const now = bed + 10 * MIN;
  const p = page(false, now, phoneCode); p.seed("A", {});
  p.m.engine.startSleepEngine(); p.m.lullaby.startLullaby(null); await p.settle();
  await p.m.engine.lullBegin(lull(now), timer(now), now);
  await p.settle();
  const before = JSON.stringify(p.sleepOpen("A"));
  p.phone({ type: "sleep:state", running: false, since: null, refused: "exactAlarm" });
  await p.settle(80);
  assert.equal(JSON.stringify(p.sleepOpen("A")), before, "the sleep stays");
});

// ---------- Gate 2 r7 (Astra 2, 3): the phone's refusal (Sleep.kt start: running, the plan's since, "exactAlarm") ----------
// The phone's only refusal comes after its clock screen and service are already up (Sleep.kt start stores the plan, starts
// the service and the screen, then reports exactAlarm with running=true and the plan's since). WebHost.post queues it while
// no page is ready, so it can reach a later unlock. The real chooser flow (lullaby.ts sleepPressed, then lullGo, which on the
// phone goes to goToSleep with the Night light waiting for the reply; Gate 2 r9) in the phone build.
const ALARM_NOTE = "Allow Alarms and reminders for Master so alarms ring on time.";
async function phonePage(now: number) {
  const p = page(false, now, phoneCode); p.seed("A", {}); p.seed("B", {});
  p.m.engine.startSleepEngine(); p.m.lullaby.startLullaby(null); await p.settle();
  return p;
}
/** This page's chooser, Night light confirmed: returns the start the phone's plan names (sleep:start's plan.since). */
async function phoneNight(p: ReturnType<typeof page>, now: number): Promise<number> {
  p.at(now);
  p.m.lullaby.sleepPressed(null);
  assert.ok(p.m.lullaby.lullUi().card, "the chooser opened");
  const n = p.t.posts.length;
  await p.m.lullaby.lullGo({ mode: "night", until: now + 8 * H, ai: false, skip: [] }, null);
  const start = p.t.posts.slice(n).filter((x) => x.type === "sleep:start").pop();
  assert.ok(start, "the phone was asked for the Night light screen");
  return start.plan.since;
}
// Gate 2 r9 (coordinator): the phone gets 1.87's order back. The guards r7 and r8 added for these sequences are gone; each
// sequence is now 1.87's (tests/phone-order-187.test.ts runs every one of them through the 1.87 engine and checks the same
// outcome) or harmless. What 1.88 itself adds is checked here: a Night light chosen on the phone writes nothing before the
// phone answers, its Lull goes in only with the reply to its own ask in the unlock that chose it (its timer is 1.87's
// pendingTimer, Gate 2 r10), and 1.88 sends no
// sleep:stop of its own (nothing cancels the phone's alarm).
const stops = (p: ReturnType<typeof page>, from: number) => p.t.posts.slice(from).filter((x) => x.type === "sleep:stop").length;
await check("Astra r7 2 (1.87 order): A's Night light, B unlocks (empty vault), A's late refusal arrives: none of A's Night light reaches B", async () => {
  const now = bed + 10 * MIN;
  const p = await phonePage(now);
  const sinceA = await phoneNight(p, now);
  assert.equal(p.sleepOpen("A"), null, "nothing written before the phone answers");
  p.switchTo("B"); await p.settle();
  p.phone({ type: "sleep:state", running: true, since: sinceA, refused: "exactAlarm" });
  await p.settle(80);
  // The reply itself is handled as 1.87 handles a late reply (phone-order-187: the same bedtime write as a classic press).
  assert.equal(p.sleepOpen("B")?.lull ?? null, null, "A's Lull never reaches B");
  // Gate 2 r10 (coordinator, Astra r10 1 and 2): the Night light's timer waits as 1.87's pendingTimer, so this late reply
  // writes 1.87's bedtime with that timer, exactly as after a classic Sleep press with "Wake me up in" (phone-order-187).
  assert.equal(p.sleepOpen("B")?.timer?.mins ?? null, 480, "the timer as 1.87 carries it");
  assert.equal(p.t.writes.some((w) => w.owner === "A"), false, "nothing written into A");
});
await check("Astra r7 2 (1.87 order): B's own confirmed Night light, A's late refusal arrives: B's sleep stays as it is", async () => {
  const now = bed + 10 * MIN;
  const p = await phonePage(now);
  const sinceA = await phoneNight(p, now);
  p.switchTo("B"); await p.settle(80);
  p.askTimeout(); await p.settle();   // A's ask had no answer for 2.5 s when B pressed Sleep
  const sinceB = await phoneNight(p, now + 15_000);
  assert.notEqual(sinceB, sinceA);
  p.phone({ type: "sleep:state", running: true, since: sinceB });   // B's screen is up: B's Night light goes in
  await p.settle(80);
  assert.equal(p.sleepOpen("B")?.at, iso(sinceB));
  assert.equal(p.sleepOpen("B")?.lull?.mode, "night", "B's own Lull");
  assert.deepEqual(p.sleepOpen("B")?.timer?.at, iso(now + 15_000 + 8 * H), "B's own timer");
  const before = JSON.stringify(p.sleepOpen("B")), n = p.t.writes.length;
  p.phone({ type: "sleep:state", running: true, since: sinceA, refused: "exactAlarm" });
  await p.settle(80);
  assert.equal(p.t.writes.length, n, "no write");
  assert.equal(JSON.stringify(p.sleepOpen("B")), before, "B's Night light stays as it was");
  assert.equal(p.m.engine.sleepState().here, true);
});
await check("Astra r7 2 (1.87 order): the same owner locks and unlocks again before the refusal: the old unlock's Lull is dropped, its timer kept as 1.87", async () => {
  const now = bed + 10 * MIN;
  const p = await phonePage(now);
  const sinceA = await phoneNight(p, now);
  p.switchTo("A"); await p.settle();
  p.phone({ type: "sleep:state", running: true, since: sinceA, refused: "exactAlarm" });
  await p.settle(80);
  assert.equal(p.sleepOpen("A")?.lull ?? null, null, "the Night light chosen in the old unlock is not written into the new one");
  // Gate 2 r10 (Astra r10 1): the armed timer is kept as 1.87 keeps it (pendingTimer survives the lock), never dropped.
  assert.equal(p.sleepOpen("A")?.timer?.at ?? null, iso(now + 8 * H), "the timer as 1.87 keeps it");
});
await check("Astra r7 3 (1.87 order): the matching exactAlarm reply is only a note: the Night light goes in with the phone's screen and stays", async () => {
  const now = bed + 10 * MIN;
  const p = await phonePage(now);
  const sinceA = await phoneNight(p, now);
  assert.equal(p.sleepOpen("A"), null, "nothing written before the phone answers");
  const posts = p.t.posts.length;
  p.phone({ type: "sleep:state", running: true, since: sinceA, refused: "exactAlarm" });
  await p.settle(80);
  assert.equal(p.sleepOpen("A")?.at, iso(sinceA), "went to sleep, once the phone's screen is up");
  assert.equal(p.sleepOpen("A")?.lull?.mode, "night", "with the chooser's Lull");
  assert.equal(p.sleepOpen("A")?.timer?.at, iso(now + 8 * H), "and its timer");
  assert.equal(p.m.engine.sleepState().here, true, "the page knows the phone's screen is running");
  assert.equal(p.m.engine.sleepState().since, sinceA);
  assert.equal(p.m.engine.sleepState().note, ALARM_NOTE, "the note as before");
  assert.deepEqual(p.t.posts.slice(posts).filter((x) => x.type === "sleep:stop" || x.type === "sleep:start"), [], "nothing stopped or started on the phone");
  assert.equal(p.m.lullaby.lullNow()?.mode, "night", "Sleep pressed again finds the running Lullaby sleep (Wake up), never a second start");
});
await check("Astra r7 3: a classic Sleep press on the phone with the matching exactAlarm refusal still records the sleep and shows the note", async () => {
  const now = bed + 10 * MIN;
  const p = await phonePage(now);
  const n = p.t.posts.length;
  await p.m.engine.goToSleep();
  const start = p.t.posts.slice(n).find((x) => x.type === "sleep:start");
  assert.ok(start);
  p.phone({ type: "sleep:state", running: true, since: start.plan.since, refused: "exactAlarm" });
  await p.settle(80);
  assert.equal(p.sleepOpen("A")?.at, iso(start.plan.since), "the sleep is recorded in A, as 1.87");
  assert.equal(p.m.engine.sleepState().here, true);
  assert.equal(p.m.engine.sleepState().note, ALARM_NOTE);
});
await check("Astra r7 3: a break's Back to sleep on the phone's notification, refused for exactAlarm: the screen state and the note as before", async () => {
  const now = bed + 10 * MIN;
  const p = await phonePage(now);
  const n = p.t.posts.length;
  await p.m.engine.goToSleep();
  const since = p.t.posts.slice(n).find((x) => x.type === "sleep:start").plan.since;
  p.phone({ type: "sleep:state", running: true, since });
  await p.settle(80);
  p.at(now + H);
  await p.m.engine.wokeUp(now + H);
  await p.m.engine.chooseBreak(10);
  await p.settle();
  const brk = p.t.posts.filter((x) => x.type === "sleep:break").pop();
  assert.equal(brk?.plan?.since, since, "the break's plan names the same start");
  assert.equal(p.m.engine.sleepState().here, false);
  p.at(now + H + 11 * MIN);
  p.phone({ type: "sleep:state", running: true, since, refused: "exactAlarm" });   // Sleep.kt answerBreak "back": start(c, brkPlan)
  await p.settle(80);
  assert.equal(p.m.engine.sleepState().here, true, "the page knows the phone's screen is up again");
  assert.equal(p.m.engine.sleepState().note, ALARM_NOTE);
  assert.equal(p.sleepOpen("A")?.at, iso(since), "the same sleep stays open");
});

// ---------- Astra r8 1 and its follow up, in the 1.87 order: no sleep exists before the phone answers ----------
// Before the reply there is no Night light sleep to end, not log or close elsewhere (the chooser writes nothing), so a reply
// never reopens or recreates one: it records the sleep the phone's screen is really running, as 1.87 does for a Sleep press.
await check("Astra r8 1 (1.87 order): Night light, Wake up and I'm up a second later, then the phone's reply: nothing ended is reopened, no stop", async () => {
  const now = bed + 10 * MIN;
  const p = await phonePage(now);
  const sinceA = await phoneNight(p, now);
  const posts = p.t.posts.length;
  p.at(now + 1000);
  p.m.lullaby.sleepPressed(null); await p.settle();   // no Lullaby sleep exists yet: the button only opens the chooser again
  p.m.lullaby.closeChooser();
  await p.m.engine.chooseUp(); await p.settle();
  assert.equal(p.sleepOpen("A"), null, "no sleep was written, so none was ended");
  p.phone({ type: "sleep:state", running: true, since: sinceA, refused: "exactAlarm" });
  await p.settle(80);
  assert.equal(p.sleepOpen("A")?.at, iso(sinceA), "the sleep the phone runs is recorded");
  assert.equal(p.sleepOpen("A")?.woke ?? null, null);
  assert.equal(p.sleepOpen("A")?.lull?.mode, "night");
  assert.equal(p.m.engine.sleepState().here, true, "the page and the phone agree: the screen is up");
  assert.equal(stops(p, posts), 0, "1.88 sends no stop of its own");
});
await check("Astra r8 1 (1.87 order): Night light, Wake up, I'm up, Don't log, then the phone's reply: nothing discarded is recreated", async () => {
  const now = bed + 10 * MIN;
  const p = await phonePage(now);
  const sinceA = await phoneNight(p, now);
  p.at(now + 1000);
  await p.m.engine.wokeUp(now + 1000); await p.settle();
  await p.m.engine.chooseUp(); await p.settle();
  await p.m.engine.discardSleep(); await p.settle();
  assert.equal(p.t.writes.filter((w) => w.data?.sleepOpen).length, 0, "no sleep was ever written, so none was discarded");
  p.phone({ type: "sleep:state", running: true, since: sinceA, refused: "exactAlarm" });
  await p.settle(80);
  assert.equal(p.sleepOpen("A")?.at, iso(sinceA), "the sleep the phone runs is recorded, as 1.87 records a Sleep press");
  assert.equal(p.m.engine.sleepState().here, true);
  assert.equal(p.m.engine.sleepState().note, ALARM_NOTE);
});
await check("Astra r8 1 (1.87 order): Night light answered with a plain reply, then ended on another device: one stop takes the screen down", async () => {
  const now = bed + 10 * MIN;
  const p = await phonePage(now);
  const sinceA = await phoneNight(p, now);
  const posts = p.t.posts.length;
  assert.equal(p.sleepOpen("A"), null, "nothing synced before the reply, so nothing another device could close");
  p.phone({ type: "sleep:state", running: true, since: sinceA });
  await p.settle(80);
  const o = p.sleepOpen("A");
  assert.equal(o?.lull?.mode, "night");
  p.at(now + 30 * MIN);
  p.seed("A", { sleepOpen: { ...o, woke: iso(now + 30 * MIN) } }); for (const f of p.t.subs) f(); await p.settle(80);
  assert.equal(stops(p, posts), 1, "the existing remote wake cleanup (endIfWokeElsewhere): one sleep:stop");
  assert.equal(p.m.engine.sleepState().here, false);
});

// ---------- Gate 2 r8 (Astra 2): a classic phone start that replaces an expired unfinished sleep, as run 10 ----------
await check("Astra r8 2: a timer Sleep over a 22 hour old unfinished sleep, the matching exactAlarm reply: the new sleep and timer, running, the note", async () => {
  const now = bed + 10 * MIN;
  const p = await phonePage(now);
  p.seed("A", { sleepOpen: { at: iso(now - 22 * H), tz: "UTC" } });   // expired, never finished
  const n = p.t.posts.length;
  await p.m.engine.goToSleep({ wakeIn: 60 });
  const start = p.t.posts.slice(n).find((x) => x.type === "sleep:start");
  assert.ok(start);
  assert.equal(start.plan.since, now, "the plan names the new bedtime");
  p.phone({ type: "sleep:state", running: true, since: start.plan.since, refused: "exactAlarm" });
  await p.settle(80);
  assert.equal(p.sleepOpen("A")?.at, iso(now), "the new bedtime is recorded");
  assert.equal(p.sleepOpen("A")?.timer?.mins, 60, "with its timer");
  assert.equal(p.m.engine.sleepState().here, true, "the phone shows as running");
  assert.equal(p.m.engine.sleepState().since, now);
  assert.equal(p.m.engine.sleepState().note, ALARM_NOTE, "the alarm permission note, not the update Master note");
});

// ---------- Gate 2 r8 follow up: the same for a reply that is not a refusal; a screen asked for and let go of is taken down ----------
await check("r8 follow up (a) (1.87 order): Night light, Wake up and I'm up before the phone answers, then its plain running reply: recorded, no stop", async () => {
  const now = bed + 10 * MIN;
  const p = await phonePage(now);
  const sinceA = await phoneNight(p, now);
  const posts = p.t.posts.length;
  p.at(now + 1000);
  await p.m.engine.wokeUp(now + 1000); await p.settle();
  assert.equal(stops(p, posts), 0, "as 1.87: Wake up with no screen known up sends no stop (the phone's alarm stays armed)");
  await p.m.engine.chooseUp(); await p.settle();
  p.phone({ type: "sleep:state", running: true, since: sinceA });
  await p.settle(80);
  assert.equal(p.sleepOpen("A")?.at, iso(sinceA), "the screen the phone runs is recorded with its Lull");
  assert.equal(p.sleepOpen("A")?.lull?.mode, "night");
  assert.equal(p.m.engine.sleepState().here, true);
});
await check("r8 follow up (a) (1.87 order): Night light, Wake up, I'm up, Don't log, then the plain running reply: recorded as the running screen", async () => {
  const now = bed + 10 * MIN;
  const p = await phonePage(now);
  const sinceA = await phoneNight(p, now);
  p.at(now + 1000);
  await p.m.engine.wokeUp(now + 1000); await p.settle();
  await p.m.engine.chooseUp(); await p.settle();
  await p.m.engine.discardSleep(); await p.settle();
  p.phone({ type: "sleep:state", running: true, since: sinceA });
  await p.settle(80);
  assert.equal(p.sleepOpen("A")?.at, iso(sinceA));
  assert.equal(p.sleepOpen("A")?.woke ?? null, null);
  assert.equal(p.m.engine.sleepState().here, true);
});
await check("r8 follow up (b) (1.87 order): a classic Sleep press, Wake up before the phone answers: no stop, the late reply records the running screen", async () => {
  const now = bed + 10 * MIN;
  const p = await phonePage(now);
  const n0 = p.t.posts.length;
  await p.m.engine.goToSleep();
  const since = p.t.posts.slice(n0).find((x) => x.type === "sleep:start").plan.since;
  const posts = p.t.posts.length;
  p.at(now + 1000);
  await p.m.engine.wokeUp(now + 1000);
  assert.equal(stops(p, posts), 0, "as 1.87");
  p.phone({ type: "sleep:state", running: true, since });
  await p.settle(80);
  assert.equal(p.sleepOpen("A")?.at, iso(since), "as 1.87");
  assert.equal(p.m.engine.sleepState().here, true);
});
await check("r8 follow up guard: Night light answered by the phone, then Wake up: recorded with its Lull, one sleep:stop (the existing one)", async () => {
  const now = bed + 10 * MIN;
  const p = await phonePage(now);
  const sinceA = await phoneNight(p, now);
  const n = p.t.writes.length;
  p.phone({ type: "sleep:state", running: true, since: sinceA });
  await p.settle(80);
  assert.equal(p.m.engine.sleepState().here, true, "the page knows the screen is up");
  assert.equal(p.m.engine.sleepState().since, sinceA);
  assert.equal(p.t.writes.length, n + 1, "one write: went to sleep, with the Lull and timer");
  assert.equal(p.sleepOpen("A")?.lull?.mode, "night");
  const posts = p.t.posts.length;
  p.at(now + H);
  p.m.lullaby.sleepPressed(null); await p.settle();
  assert.equal(stops(p, posts), 1, "exactly one sleep:stop");
  assert.ok(p.sleepOpen("A")?.paused || p.sleepOpen("A")?.woke, "the wake time is kept");
});
await check("r8 follow up guard: a classic Sleep press answered by the phone: recorded as before", async () => {
  const now = bed + 10 * MIN;
  const p = await phonePage(now);
  const n0 = p.t.posts.length;
  await p.m.engine.goToSleep();
  const since = p.t.posts.slice(n0).find((x) => x.type === "sleep:start").plan.since;
  p.phone({ type: "sleep:state", running: true, since });
  await p.settle(80);
  assert.equal(p.sleepOpen("A")?.at, iso(since));
  assert.equal(p.m.engine.sleepState().here, true);
});


// ---------- Gate 2 r9 (Astra 1 to 4; coordinator: the phone gets 1.87's order back) ----------
// A Night light chosen on the phone writes nothing before the phone answers. Its Lull and timer wait in memory for that one
// ask, in the unlock that chose it, and go into the open sleep only when the phone says its screen is really up (1.87's
// recordAsleep). The phone's sleep:state is handled exactly as 1.87 handled it: no refusal rollback, no sleep:stop of its own.
const subsNow = (p: ReturnType<typeof page>) => { for (const f of p.t.subs) f(); };
await check("Astra r9 1: Night light, the vault locks before the phone's plain running reply, the same owner opens again: no sleep:stop (the alarm stays armed)", async () => {
  const now = bed + 10 * MIN;
  const p = await phonePage(now);
  const posts = p.t.posts.length;
  const sinceA = await phoneNight(p, now);
  const start = p.t.posts.slice(posts).filter((x) => x.type === "sleep:start").pop();
  assert.deepEqual(start.plan.timer, { at: now + 8 * H, mins: 480 }, "the phone's plan carries the Night light timer");
  p.switchTo(null); await p.settle();
  p.phone({ type: "sleep:state", running: true, since: sinceA });   // the ordinary success reply, while locked
  await p.settle(80);
  p.switchTo("A"); await p.settle(80);
  assert.equal(stops(p, posts), 0, "nothing stops the phone's screen or cancels its alarm");
  assert.equal(p.m.engine.sleepState().here, true, "the page knows the phone's screen is up");
});
await check("Astra r9 2: A's Night light let go of before the phone answers, B starts a 60 minute timer: none of A's Night light reaches B, nothing is cancelled", async () => {
  const now = bed + 10 * MIN;   // 23:10:00 UTC
  const p = await phonePage(now);
  const posts = p.t.posts.length;
  const sinceA = await phoneNight(p, now);
  assert.equal(p.sleepOpen("A"), null, "nothing is written for A's Night light before the phone answers (no bedtime to discard and recreate)");
  p.at(now + 1000);
  await p.m.engine.wokeUp(now + 1000); await p.settle();   // Wake up, I'm up and Don't log, before the phone's reply
  await p.m.engine.chooseUp(); await p.settle();
  await p.m.engine.discardSleep(); await p.settle();
  p.at(now + 30_000);
  p.switchTo("B"); await p.settle(80);
  const n0 = p.t.posts.length;
  await p.m.engine.goToSleep({ wakeIn: 60 });
  const sinceB = p.t.posts.slice(n0).find((x) => x.type === "sleep:start").plan.since;
  assert.equal(sinceB, now + 30_000);
  p.phone({ type: "sleep:state", running: true, since: sinceA });   // the native replies in their original order (no stop was asked for)
  await p.settle(80);
  p.phone({ type: "sleep:state", running: true, since: sinceB });
  await p.settle(80);
  const b = p.sleepOpen("B");
  assert.equal(b?.lull ?? null, null, "A's Lull never reaches B");
  assert.equal(b?.timer?.mins, 60, "B's record has B's own 60 minute timer, never A's Night light timer");
  assert.equal(stops(p, posts), 0, "nothing stops a phone screen (1.87: Wake up with no screen known up sends no stop)");
  assert.equal(p.sleepOpen("A"), null, "A's vault holds nothing of the let go Night light");
});
await check("Astra r9 3: Night light, Wake up and a break before the first reply, then the phone's replies in order: the page shows the phone running and the alarm note", async () => {
  const now = bed + 10 * MIN;
  const p = await phonePage(now);
  const sinceA = await phoneNight(p, now);
  p.at(now + 1000);
  await p.m.engine.wokeUp(now + 1000); await p.settle();
  await p.m.engine.chooseBreak(10); await p.settle();
  p.phone({ type: "sleep:state", running: true, since: sinceA });    // the original running reply
  await p.settle(80);
  p.phone({ type: "sleep:state", running: false, since: null });     // a stop acknowledgement
  await p.settle(80);
  p.at(now + 12 * MIN);
  p.phone({ type: "sleep:state", running: true, since: sinceA, refused: "exactAlarm" });   // Back to sleep: the screen is up again
  p.phone({ type: "sleep:breakAnswer", answer: "back", at: now + 12 * MIN });
  await p.settle(80);
  assert.equal(p.m.engine.sleepState().here, true, "the page knows the phone's screen is up");
  assert.equal(p.m.engine.sleepState().since, sinceA);
  assert.equal(p.m.engine.sleepState().note, ALARM_NOTE, "the alarm permission note shows");
  const o = p.sleepOpen("A");
  assert.equal(o?.at, iso(sinceA), "the sleep the phone runs is open");
  assert.equal(o?.woke ?? null, null);
  assert.equal(o?.lull?.mode, "night", "with its Lull");
});
await check("Astra r9 4: Night light with the phone's exactAlarm reply, then ended on another device: the page knew the screen was up, one sleep:stop takes it down", async () => {
  const now = bed + 10 * MIN;
  const p = await phonePage(now);
  const posts = p.t.posts.length;
  const sinceA = await phoneNight(p, now);
  assert.equal(p.sleepOpen("A"), null, "no synced sleep before the phone answers: no other device can end one the phone has not started");
  p.phone({ type: "sleep:state", running: true, since: sinceA, refused: "exactAlarm" });
  await p.settle(80);
  const o = p.sleepOpen("A");
  assert.equal(o?.at, iso(sinceA), "recorded once the phone says its screen is up");
  assert.equal(o?.lull?.mode, "night", "with the chooser's Lull");
  assert.equal(o?.timer?.at, iso(now + 8 * H), "and its timer");
  assert.equal(o?.timer?.mins, 480);
  assert.equal(p.m.engine.sleepState().here, true);
  assert.equal(p.m.engine.sleepState().note, ALARM_NOTE, "the permission note, as 1.87");
  p.at(now + 20 * MIN);
  p.seed("A", { sleepOpen: { ...o, woke: iso(now + 20 * MIN) } }); subsNow(p); await p.settle(80);   // ended on another device
  assert.equal(stops(p, posts), 1, "one sleep:stop: the phone's screen and service go");
  assert.equal(p.m.engine.sleepState().here, false);
});

console.log(`\n${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
