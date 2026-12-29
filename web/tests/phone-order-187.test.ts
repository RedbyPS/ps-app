// Master 1.88 Gate 2 r9 (coordinator: the phone gets 1.87's order back). The phone's replies (sleep:state) go through the same
// handler as 1.87, and a Night light chosen on the phone writes nothing before the phone answers.
// This runs the Astra round 7, 8 and 9 phone message sequences through:
//  - the 1.87 engine (PS187_ROOT, default ~/Projects/.worktrees/ps187-int/web), started by a classic Sleep press
//    with the same timer, and
//  - this tree's engine, started by the same classic press and by the real chooser's Night light (sleepmode/lullaby.ts).
// It checks (1) the classic runs of 1.87 and 1.88 match exactly (writes, the phone messages, the page's state), and (2) the
// 1.88 Night light run matches them too, except that its open sleep also carries the chooser's Lull, and its timer is
// dropped after a lock (the waiting Night light belongs to the unlock that chose it). So any outcome left is 1.87's.
// The phone build (MODE gos): the shell's sleep:state reaches the engine's onShell, gosPost is recorded. Small stand ins for
// the vault (two fictional owners), the Fitness push (runs at once). FICTIONAL data only. Silent: no audio, no network, no
// window, nothing left running. Run: node --experimental-strip-types tests/phone-order-187.test.ts
import assert from "node:assert/strict";
import { build, type Plugin } from "esbuild";
import { existsSync, readFileSync } from "node:fs";
import vm from "node:vm";

const slash = (p: string) => p.replace(/\/?$/, "/");
const here = new URL("..", import.meta.url).pathname;
const root187 = slash(process.env.PS187_ROOT ?? `${process.env.PS_REAL_HOME ?? "~"}/Projects/.worktrees/ps187-int/web`);
const MIN = 60_000, H = 3_600_000;
const iso = (t: number) => new Date(t).toISOString();
const T = "globalThis.__t";
const stand: Record<string, string> = {
  "src/core/vault.ts": `export const vaultStore = { get: () => ${T}.snap(), subscribe: (l) => { ${T}.subs.push(l); return () => {}; } };
    export const sb = null; export const setMerger = () => {}; export const listenFitPoke = () => () => {}; export const sync = async () => {};
    export async function put(kind, data, opts = {}) { return ${T}.put(kind, data, opts); }
    export async function remove(id) { return ${T}.remove(id); }`,
  "src/fitness/sync.ts": `export const fitPush = { write: (f) => f(), kick() {}, force: async () => true };`,
  "src/core/actions.ts": `export const saveSettings = async () => {};`,
  "src/core/lowpower.ts": `export const lpInterval = (k, f) => { ${T}.ticks.push(f); return 0; }; export const lowPower = () => false; export const lpClear = () => {};`,
  "src/master.ts": `export const Master = false; export const masterInOverlay = () => false; export const masterPost = () => {};
    export const masterLullSidNow = () => null; export const masterSleepAccountNow = () => null; export const masterSettingsNow = () => null; export const onMasterSettings = () => {};`,
  "src/gos/bridge.ts": `export const GOS = true; export const gosPost = (m) => ${T}.posts.push(JSON.parse(JSON.stringify(m))); export const onShell = (f) => { ${T}.shell = f; };`,
  "src/sleepmode/squad.ts": `export const onSleepSquad = () => {}; export const sleepSquadNow = () => null;`,
  "src/sleepmode/once.ts": `export const cancelMacOnceEdits = () => {}; export const clearSpentOnce = () => {}; export const macOnceResult = () => {};
    export const onceAuthAnswer = () => {}; export const onceFromShell = () => {}; export const onceOn = () => false;`,
  "src/sleepmode/hush.ts": ``,
  "src/sleepmode/pushhold-db.ts": `export const supabasePushDb = { pending: async () => [], held: async () => [], hold: async () => {}, release: async () => {}, drop: async () => {} };`,
  "src/remweb.ts": `export const resyncPush = () => {};`,
  "src/meetingreminders.ts": `export const meetingEventsFor = () => [];`,
};
async function bundle(root: string, lullaby: boolean) {
  const plugin: Plugin = { name: "stand-ins", setup(b) {
    b.onLoad({ filter: /\.(ts|tsx)$/ }, (a) => {
      const rel = a.path.startsWith(root) ? a.path.slice(root.length) : null;
      if (rel && rel in stand) return { contents: stand[rel], loader: "js" };
      return null;
    });
  } };
  const { outputFiles } = await build({ absWorkingDir: root, nodePaths: [here + "node_modules"], stdin: { resolveDir: root, contents: `
  export * as engine from "./src/sleepmode/engine";
  ${lullaby ? `export * as lullaby from "./src/sleepmode/lullaby";` : "export const lullaby = null;"}
  export * as store from "./src/fitness/store";
` }, bundle: true, format: "cjs", platform: "browser", write: false, logLevel: "silent", jsx: "automatic", plugins: [plugin],
  loader: { ".css": "empty", ".png": "empty", ".svg": "empty", ".webp": "empty", ".mp3": "empty", ".wav": "empty" },
  define: { "process.env.NODE_ENV": '"production"', "import.meta.env": JSON.stringify({ MODE: "gos", DEV: false, BASE_URL: "/client/" }),
    __MASTER_VERSION__: JSON.stringify({ name: "V1.88", build: "fixture" }), __MASTER_WHATSNEW__: '""', __WEB_SRC__: '""', __WEB_BUILT__: '""',
    __MASTER_BUILD__: JSON.stringify({ flavour: null, core: null, profile: null, features: JSON.parse(readFileSync(root + (existsSync(root + "core-root/features.json") ? "core-root/features.json" : "../features.json"), "utf8")).features, own: null }) } });
  return new vm.Script(outputFiles[0].text, { filename: `phone-order-${lullaby ? "188" : "187"}.cjs` });
}

/** One phone page: its vault has two fictional owners, one open at a time. */
function page(script: vm.Script, now: number) {
  const owners: Record<string, { id: string; docs: Map<string, any> }> = { A: { id: "owner-a-fictional", docs: new Map() }, B: { id: "owner-b-fictional", docs: new Map() } };
  let clock = now, snapCache: any = null;
  const t: any = {
    owner: "A", subs: [], ticks: [], posts: [], writes: [] as { owner: string; open: any }[], shell: null, hold: null as Promise<void> | null,
    holdAfter: null as Promise<void> | null, askTimers: [] as (() => void)[],
    snap() {
      if (snapCache) return snapCache;
      const o = t.owner ? owners[t.owner] : null;
      snapCache = o ? { status: "unlocked", role: "owner", red: false, primary: false, userId: o.id, username: null, online: true, syncing: false,
        pendingCount: 0, lastSync: iso(clock), syncError: null, local: null, docs: new Map(o.docs), version: 1 }
        : { status: "locked", role: null, red: false, primary: false, userId: null, username: null, online: true, syncing: false, pendingCount: 0, lastSync: null, syncError: null, local: null, docs: new Map(), version: 1 };
      return snapCache;
    },
    async put(kind: string, data: any, opts: any) {
      while (t.hold) await t.hold;   // Gate 2 r10: a slow save (last night's), held until the test lets it go
      const s = t.snap();
      if (opts.current?.() === false || (opts.expectedAccount != null && (s.status !== "unlocked" || s.userId !== opts.expectedAccount))) throw new Error("Vault changed.");
      if (!t.owner) throw new Error("Vault is locked.");
      const o = owners[t.owner];
      const id = opts.id ?? `${kind}-${t.owner}-${o.docs.size}`;
      o.docs.set(id, { id, ws: null, kind, data: structuredClone(data), author: o.id, updatedAt: iso(clock) });
      if (kind === "fit") t.writes.push({ owner: t.owner, open: structuredClone(data?.sleepOpen ?? null) });
      snapCache = null;
      await Promise.resolve();
      for (const f of t.subs) f();
      while (t.holdAfter) await t.holdAfter;   // Gate 2 r11 (Astra 1, 2): the write is in the vault, its completion is held
      return id;
    },
    async remove(id: string) { if (t.owner) owners[t.owner].docs.delete(id); snapCache = null; },
  };
  class PageDate extends Date {
    constructor(...a: unknown[]) { if (a.length === 0) super(clock); else super(...(a as [string])); }
    static now() { return clock; }
  }
  const ev = new EventTarget(), values = new Map<string, string>();
  const ctx = vm.createContext({ module: { exports: {} as Record<string, any> }, __t: t, console: { ...console, log() {}, warn() {}, error() {}, info() {} },
    Date: PageDate, Math, JSON, Promise, Map, Set, WeakMap, URL, Intl, Number, String, Boolean, Array, Object, Error, TypeError, RegExp, Symbol, crypto, queueMicrotask, structuredClone, Uint8Array,
    // Gate 2 r11: the phone ask's 2.5 s "no answer" runs only when the test says the time has passed (p.askTimeout()).
    setTimeout: (f: () => void, ms: number) => (ms === 2500 ? (t.askTimers.push(f), 0) : setTimeout(f, Math.min(ms, 50)).unref()), clearTimeout, setInterval: () => 0, clearInterval: () => {},
    navigator: { onLine: true, userAgent: "Android" }, location: new URL("https://example.test/client/"),
    localStorage: { getItem: (k: string) => values.get(k) ?? null, setItem: (k: string, v: string) => values.set(k, v), removeItem: (k: string) => values.delete(k) },
    document: Object.assign(new EventTarget(), { visibilityState: "visible", querySelector: () => null, documentElement: {} }),
    getComputedStyle: () => ({ getPropertyValue: () => "" }),
    addEventListener: ev.addEventListener.bind(ev), removeEventListener: ev.removeEventListener.bind(ev), dispatchEvent: ev.dispatchEvent.bind(ev), Event, EventTarget,
  });
  ctx.window = ctx; ctx.globalThis = ctx; ctx.self = ctx;
  script.runInContext(ctx);
  const m = (ctx.module as { exports: Record<string, any> }).exports;
  const fit = (who: "A" | "B") => owners[who].docs.get(`fit-${who}`);
  return {
    t, m,
    settle: (ms = 30) => new Promise<void>((r) => setTimeout(r, ms)),
    at(ms: number) { clock = ms; snapCache = null; },
    switchTo(to: "A" | "B" | null) { t.owner = null; snapCache = null; for (const f of t.subs) f(); t.owner = to; snapCache = null; for (const f of t.subs) f(); },
    seed(who: "A" | "B", prefs: object) { owners[who].docs.set(`fit-${who}`, { id: `fit-${who}`, ws: null, kind: "fit", data: prefs, author: owners[who].id, updatedAt: iso(0) }); snapCache = null; },
    subsNow() { for (const f of t.subs) f(); },
    phone(msg: object) { t.shell(msg); },
    open(who: "A" | "B") { return fit(who)?.data?.sleepOpen ?? null; },
    /** Gate 2 r10: every vault write waits from now until `release` (Astra r10: last night's save held). */
    hold() { let go = () => {}; t.hold = new Promise<void>((r) => { go = r; }); return () => { t.hold = null; go(); }; },
    /** Gate 2 r11: every vault write lands (the vault shows it) but does not finish until `release`. */
    holdAfter() { let go = () => {}; t.holdAfter = new Promise<void>((r) => { go = r; }); return () => { t.holdAfter = null; go(); }; },
    /** Gate 2 r11: the 2.5 seconds of every phone ask out now have passed. */
    askTimeout() { const fs = t.askTimers.splice(0); for (const f of fs) f(); },
  };
}
type P = ReturnType<typeof page>;
type Start = "classic" | "night";
const bed = Date.parse("2026-12-11T23:00:00Z"), now0 = bed + 10 * MIN;
/** The start: a classic Sleep press with "Wake me up in" 8 h (1.87 and 1.88), or the chooser's Night light until 8 h (1.88). */
async function start(p: P, how: Start, now: number, mins = 480): Promise<number> {
  p.at(now);
  const n = p.t.posts.length;
  if (how === "classic") await p.m.engine.goToSleep({ wakeIn: mins });
  else {
    p.m.lullaby.sleepPressed(null);
    assert.ok(p.m.lullaby.lullUi().card, "the chooser opened");
    await p.m.lullaby.lullGo({ mode: "night", until: now + mins * MIN, ai: false, skip: [] }, null);
  }
  const s = p.t.posts.slice(n).filter((x: any) => x.type === "sleep:start").pop();
  assert.ok(s, "the phone was asked for its screen");
  return s.plan.since;
}
/** Last night's sleep, woken an hour ago and never answered: "went to sleep" saves it into the Sleep log first. */
const lastNight = { at: iso(now0 - 4 * H), tz: "UTC", woke: iso(now0 - H) };
const ALARM_NOTE = "Allow Alarms and reminders for Master so alarms ring on time.";
// The Astra round 7, 8 and 9 phone sequences (verdict-astra-r7.md 2, 3; r8 1, 2 and its follow up; r9 1 to 4).
const scenarios: { name: string; afterLock?: boolean; keepsRing187?: boolean; run: (p: P, how: Start) => Promise<void> }[] = [
  // Astra r10 1 and 2 (verdict-astra-r10.md): last night's unanswered sleep is still being saved when the phone's screen is up.
  { name: "r10 1: last night's save is slow; a vault notification refreshes the plan while it saves", run: async (p, how) => {
    p.seed("A", { sleepOpen: lastNight }); p.subsNow(); await p.settle();
    const a = await start(p, how, now0);
    const release = p.hold();
    p.phone({ type: "sleep:state", running: true, since: a }); await p.settle(30);
    p.subsNow(); await p.settle(120);
    release(); await p.settle(120);
  } },
  { name: "r10 1: lock after the choice, the same owner opens again, then the running reply", afterLock: true, run: async (p, how) => {
    const a = await start(p, how, now0);
    p.switchTo(null); await p.settle();
    p.switchTo("A"); await p.settle(80);
    p.phone({ type: "sleep:state", running: true, since: a }); await p.settle(120);
  } },
  { name: "r10 2: the phone clock's 20 minutes while last night's save is slow", run: async (p, how) => {
    p.seed("A", { sleepOpen: lastNight }); p.subsNow(); await p.settle();
    const a = await start(p, how, now0);
    const release = p.hold();
    p.phone({ type: "sleep:state", running: true, since: a }); await p.settle(30);
    p.at(now0 + MIN);
    p.phone({ type: "sleep:wakeIn", mins: 20, at: now0 + MIN }); await p.settle(120);
    release(); await p.settle(120);
  } },
  { name: "r10 2: No timer on the phone clock while last night's save is slow", run: async (p, how) => {
    p.seed("A", { sleepOpen: lastNight }); p.subsNow(); await p.settle();
    const a = await start(p, how, now0);
    const release = p.hold();
    p.phone({ type: "sleep:state", running: true, since: a }); await p.settle(30);
    p.at(now0 + MIN);
    p.phone({ type: "sleep:wakeIn", mins: 0, at: now0 + MIN }); await p.settle(120);
    release(); await p.settle(120);
  } },
  { name: "r10 2: the phone clock's 20 minutes while the screen is still being asked for", run: async (p, how) => {
    const a = await start(p, how, now0);
    p.at(now0 + 500);
    p.phone({ type: "sleep:wakeIn", mins: 20, at: now0 + 500 }); await p.settle(30);
    p.phone({ type: "sleep:state", running: true, since: a }); await p.settle(120);
  } },
  { name: "r9 1: the vault locks before the plain running reply, the same owner opens again", afterLock: true, keepsRing187: true, run: async (p, how) => {
    const a = await start(p, how, now0);
    p.switchTo(null); await p.settle();
    p.phone({ type: "sleep:state", running: true, since: a }); await p.settle(80);
    p.switchTo("A"); await p.settle(80);
  } },
  { name: "r9 2: Wake up, I'm up, Don't log before the reply; B starts a 60 minute timer; A's then B's replies", afterLock: true, run: async (p, how) => {
    const a = await start(p, how, now0);
    p.at(now0 + 1000); await p.m.engine.wokeUp(now0 + 1000); await p.settle();
    await p.m.engine.chooseUp(); await p.settle();
    await p.m.engine.discardSleep(); await p.settle();
    p.at(now0 + 30_000); p.switchTo("B"); await p.settle(80);
    const b = await start(p, "classic", now0 + 30_000, 60);
    p.phone({ type: "sleep:state", running: true, since: a }); await p.settle(80);
    p.phone({ type: "sleep:state", running: false, since: null }); await p.settle(80);
    p.phone({ type: "sleep:state", running: true, since: b }); await p.settle(80);
  } },
  { name: "r9 3: Wake up and a 10 minute break before the first reply; the reply, a stop acknowledgement, Back to sleep", run: async (p, how) => {
    const a = await start(p, how, now0);
    p.at(now0 + 1000); await p.m.engine.wokeUp(now0 + 1000); await p.settle();
    await p.m.engine.chooseBreak(10); await p.settle();
    p.phone({ type: "sleep:state", running: true, since: a }); await p.settle(80);
    p.phone({ type: "sleep:state", running: false, since: null }); await p.settle(80);
    p.at(now0 + 12 * MIN);
    p.phone({ type: "sleep:state", running: true, since: a, refused: "exactAlarm" });
    p.phone({ type: "sleep:breakAnswer", answer: "back", at: now0 + 12 * MIN }); await p.settle(80);
  } },
  { name: "r9 4: the exactAlarm reply, then the sleep is ended on another device", run: async (p, how) => {
    const a = await start(p, how, now0);
    p.phone({ type: "sleep:state", running: true, since: a, refused: "exactAlarm" }); await p.settle(80);
    p.at(now0 + 20 * MIN);
    p.seed("A", { sleepOpen: { ...p.open("A"), woke: iso(now0 + 20 * MIN) } }); p.subsNow(); await p.settle(80);
  } },
  { name: "r7 2: B unlocks (never pressed Sleep), A's late exactAlarm reply arrives", afterLock: true, run: async (p, how) => {
    const a = await start(p, how, now0);
    p.switchTo("B"); await p.settle();
    p.phone({ type: "sleep:state", running: true, since: a, refused: "exactAlarm" }); await p.settle(80);
  } },
  { name: "r7 2: B's own start answered, then A's late exactAlarm reply", afterLock: true, run: async (p, how) => {
    const a = await start(p, how, now0);
    p.switchTo("B"); await p.settle(80);
    p.askTimeout(); await p.settle();   // A's ask had no answer for 2.5 s when B pressed Sleep
    const b = await start(p, how, now0 + 15_000);
    p.phone({ type: "sleep:state", running: true, since: b }); await p.settle(80);
    p.phone({ type: "sleep:state", running: true, since: a, refused: "exactAlarm" }); await p.settle(80);
  } },
  { name: "r7 2: the same owner locks and opens again before the exactAlarm reply", afterLock: true, run: async (p, how) => {
    const a = await start(p, how, now0);
    p.switchTo("A"); await p.settle();
    p.phone({ type: "sleep:state", running: true, since: a, refused: "exactAlarm" }); await p.settle(80);
  } },
  { name: "r7 3: the matching exactAlarm reply", run: async (p, how) => {
    const a = await start(p, how, now0);
    p.phone({ type: "sleep:state", running: true, since: a, refused: "exactAlarm" }); await p.settle(80);
  } },
  { name: "r8 1: Wake up and I'm up a second later, then the exactAlarm reply", run: async (p, how) => {
    const a = await start(p, how, now0);
    p.at(now0 + 1000); await p.m.engine.wokeUp(now0 + 1000); await p.settle();
    await p.m.engine.chooseUp(); await p.settle();
    p.phone({ type: "sleep:state", running: true, since: a, refused: "exactAlarm" }); await p.settle(80);
  } },
  { name: "r8 1: Wake up, I'm up, Don't log, then the plain running reply", run: async (p, how) => {
    const a = await start(p, how, now0);
    p.at(now0 + 1000); await p.m.engine.wokeUp(now0 + 1000); await p.settle();
    await p.m.engine.chooseUp(); await p.settle();
    await p.m.engine.discardSleep(); await p.settle();
    p.phone({ type: "sleep:state", running: true, since: a }); await p.settle(80);
  } },
  { name: "r8 2: a start over a 22 hour old unfinished sleep, the matching exactAlarm reply", run: async (p, how) => {
    p.seed("A", { sleepOpen: { at: iso(now0 - 22 * H), tz: "UTC" } });
    const a = await start(p, how, now0);
    p.phone({ type: "sleep:state", running: true, since: a, refused: "exactAlarm" }); await p.settle(80);
  } },
  { name: "r8 follow up guard: answered by the phone, then Wake up an hour later", run: async (p, how) => {
    const a = await start(p, how, now0);
    p.phone({ type: "sleep:state", running: true, since: a }); await p.settle(80);
    p.at(now0 + H); await p.m.engine.wokeUp(now0 + H); await p.settle(80);
  } },
];

/** What a run did: every Fitness write (its open sleep), what went to the phone, and the page's state at the end. The open
 *  sleep's Lull is set aside (`lull`), and a timer is compared by its minutes (Night light's wake time is the chooser's). */
/** The app's name in a note is not a difference in behaviour. */
const sameName = (t: unknown) => typeof t === "string" ? t.replace(/\bPS app\b|\bVogel\b|\bMaster\b/g, "{app}").replace(/\bPS\b/g, "{app}") : t;   // old name: PS app in 1.87, Vogel from 1.91
function trace(p: P) {
  const open = (o: any) => (o ? { ...o, lull: undefined, timer: o.timer ? { mins: o.timer.mins } : o.timer } : o);
  const s = p.m.engine.sleepState();
  return {
    writes: p.t.writes.map((w: any) => ({ owner: w.owner, open: open(w.open) })),
    // Gate 2 r10 (Astra 1): every plan to the phone (sleep:plan too), with its timer and the timer's ring.
    phone: p.t.posts.filter((x: any) => /^sleep:(start|stop|break|plan)$/.test(x.type)).map((x: any) => ({ type: x.type, since: x.plan?.since ?? null,
      timer: x.plan?.timer?.mins ?? null, ring: (x.plan?.rings ?? []).filter((r: any) => r.id === "timer").map((r: any) => Math.round((r.at - (x.plan?.since ?? 0)) / MIN)) })),
    state: { here: s.here, since: s.since, note: sameName(s.note), asking: s.asking },
    A: open(p.open("A")), B: open(p.open("B")),
  };
}
const lulls = (p: P) => p.t.writes.map((w: any) => w.open?.lull?.mode ?? null);

async function run(script: vm.Script, lullaby: boolean, how: Start, sc: (typeof scenarios)[number]) {
  const p = page(script, now0);
  p.seed("A", {}); p.seed("B", {});
  p.m.engine.startSleepEngine();
  if (lullaby) p.m.lullaby.startLullaby(null);
  await p.settle();
  p.t.posts.length = 0; p.t.writes.length = 0;
  await sc.run(p, how);
  return p;
}

let passed = 0, failed = 0;
const check = async (name: string, f: () => Promise<void>) => {
  try { await f(); passed++; console.log(`ok - ${name}`); }
  catch (e) { failed++; console.log(`not ok - ${name}\n    ${String((e as Error).message || e).split("\n")[0]}`); }
};
const ours = await bundle(here, true);
const has187 = existsSync(root187 + "src/sleepmode/engine.ts");
const old = has187 ? await bundle(root187, false) : null;
if (!old) console.log(`# 1.87 tree not found at ${root187}: the 1.87 comparison is skipped (set PS187_ROOT)`);

await check("the phone's sleep:state handler is 1.87's, line for line", async () => {
  if (!has187) return;
  // The handler's words name the app; the code is compared line for line.
  const fn = (src: string) => sameName(src.slice(src.indexOf("function fromPhone("), src.indexOf("\n}\n", src.indexOf("function fromPhone(")) + 2));
  assert.equal(fn(readFileSync(here + "src/sleepmode/engine.ts", "utf8")), fn(readFileSync(root187 + "src/sleepmode/engine.ts", "utf8")));
});
for (const sc of scenarios) {
  await check(`${sc.name}: a classic press runs as in 1.87, and the Night light runs as the classic press`, async () => {
    const classic = trace(await run(ours, true, "classic", sc));
    if (old && sc.keepsRing187) {
      // The one known difference (Gate 2 round 3, unchanged here): the reply came while locked, so nothing is saved, and 1.88
      // keeps the waiting timer for this ask where 1.87 dropped it and sent the reopened phone a plan with no ring.
      const r187 = trace(await run(old, false, "classic", sc));
      assert.deepEqual(r187.phone.slice(1), [{ type: "sleep:plan", since: r187.phone[0].since, timer: null, ring: [] }], "1.87 took the ring away");
      assert.deepEqual(classic, { ...r187, phone: r187.phone.slice(0, 1) }, "otherwise 1.88's classic run is 1.87's");
    } else if (old) assert.deepEqual(classic, trace(await run(old, false, "classic", sc)), "1.88's classic run is 1.87's");
    // Gate 2 r10 (Astra 1, 2): the Night light's timer is 1.87's pendingTimer, so every write, plan and ring is the classic
    // run's, after a lock too. Only its Lull (set aside here) belongs to the unlock that chose it.
    const night = trace(await run(ours, true, "night", sc));
    assert.deepEqual(night, classic, "the Night light run is the classic run (plus its Lull)");
  });
}
// The Night light's own data: in the open sleep exactly when the phone answered its ask in the unlock that chose it.
await check("the Night light's Lull goes in only with the reply to its own ask, in its own unlock", async () => {
  const want: Record<string, boolean> = {};
  for (const sc of scenarios) {
    const p = await run(ours, true, "night", sc);
    want[sc.name] = p.t.writes.some((w: any) => w.open?.lull?.mode === "night");
    // Only the owner who chose it, on the start it chose it for (A at 23:10:00, B at 23:10:15), with that choice's wake time.
    for (const w of p.t.writes) if (w.open?.lull) {
      assert.equal(w.owner, Date.parse(w.open.at) === now0 ? "A" : "B", `${sc.name}: a Lull only in the vault of the owner who chose it`);
      assert.equal(Date.parse(w.open.lull.until) - Date.parse(w.open.at), 8 * H, `${sc.name}: the Lull chosen for that start`);
      if (!sc.name.startsWith("r10 2")) assert.equal(w.open.timer?.mins, 480, `${sc.name}: with its own timer`);
    }
  }
  assert.deepEqual(want, {
    "r10 1: last night's save is slow; a vault notification refreshes the plan while it saves": true,
    "r10 1: lock after the choice, the same owner opens again, then the running reply": false,
    "r10 2: the phone clock's 20 minutes while last night's save is slow": true,
    "r10 2: No timer on the phone clock while last night's save is slow": true,
    "r10 2: the phone clock's 20 minutes while the screen is still being asked for": true,
    "r9 1: the vault locks before the plain running reply, the same owner opens again": false,
    "r9 2: Wake up, I'm up, Don't log before the reply; B starts a 60 minute timer; A's then B's replies": false,
    "r9 3: Wake up and a 10 minute break before the first reply; the reply, a stop acknowledgement, Back to sleep": true,
    "r9 4: the exactAlarm reply, then the sleep is ended on another device": true,
    "r7 2: B unlocks (never pressed Sleep), A's late exactAlarm reply arrives": false,
    "r7 2: B's own start answered, then A's late exactAlarm reply": true,
    "r7 2: the same owner locks and opens again before the exactAlarm reply": false,
    "r7 3: the matching exactAlarm reply": true,
    "r8 1: Wake up and I'm up a second later, then the exactAlarm reply": true,
    "r8 1: Wake up, I'm up, Don't log, then the plain running reply": true,
    "r8 2: a start over a 22 hour old unfinished sleep, the matching exactAlarm reply": true,
    "r8 follow up guard: answered by the phone, then Wake up an hour later": true,
  });
});
// Gate 2 r10 (Astra 1, 2): the timer itself, as 1.87 has it: the armed ring stays through every plan while last night saves
// and after a lock, and the latest phone clock choice (20 minutes, or No timer) is the one saved and sent last.
await check("r10: the Night light's timer in every plan and in the saved sleep is 1.87's", async () => {
  const want: Record<string, { stored: number | null; plans: (number | null)[] }> = {
    "r10 1: last night's save is slow; a vault notification refreshes the plan while it saves": { stored: 480, plans: [480] },
    "r10 1: lock after the choice, the same owner opens again, then the running reply": { stored: 480, plans: [480] },
    "r10 2: the phone clock's 20 minutes while last night's save is slow": { stored: 20, plans: [480, 20] },
    "r10 2: No timer on the phone clock while last night's save is slow": { stored: null, plans: [480, null] },
    "r10 2: the phone clock's 20 minutes while the screen is still being asked for": { stored: 20, plans: [480, 20] },
  };
  for (const [name, w] of Object.entries(want)) {
    const sc = scenarios.find((x) => x.name === name)!;
    for (const [tree, script, lull] of [["1.88 night", ours, true], ...(old ? [["1.87 classic", old, false]] : [])] as [string, vm.Script, boolean][]) {
      const p = await run(script, lull, lull ? "night" : "classic", sc);
      const tr = trace(p);
      assert.equal(tr.A?.timer?.mins ?? null, w.stored, `${tree} ${name}: the saved timer`);
      // Every plan sent after the start carries a timer exactly when it has its ring, and the ring is the timer's.
      for (const x of tr.phone) if (x.type !== "sleep:stop") assert.equal(x.ring.length, x.timer == null ? 0 : 1, `${tree} ${name}: ${x.type} ring`);
      assert.deepEqual(tr.phone.filter((x) => x.type === "sleep:start" || x.type === "sleep:plan").map((x) => x.timer), w.plans, `${tree} ${name}: the plans' timers`);
    }
  }
});
await check("1.88 sends no sleep:stop of its own in any of these sequences (only 1.87's remote end and Wake up stops)", async () => {
  for (const sc of scenarios) {
    const night = trace(await run(ours, true, "night", sc)), classic = trace(await run(ours, true, "classic", sc));
    assert.equal(night.phone.filter((x) => x.type === "sleep:stop").length, classic.phone.filter((x) => x.type === "sleep:stop").length, sc.name);
  }
});
await check("the exactAlarm reply is only a note, as 1.87", async () => {
  const p = await run(ours, true, "night", scenarios.find((s) => s.name.startsWith("r7 3"))!);
  assert.equal(p.m.engine.sleepState().note, ALARM_NOTE);
  assert.equal(p.open("A")?.lull?.mode, "night");
});

// Gate 2 r10 (Astra 3): while the phone's Night light ask is out (st.asking, as 1.87's goToSleep returns then), Sleep and the
// chooser do nothing on the phone: no second chooser, no quiet Sleep under the Night light screen. Both outcomes of the ask.
const quietGo = (now: number) => ({ mode: "quiet" as const, until: now + 8 * H, ai: false, skip: [] });
async function nightThenAgain(p: P) {
  const a = await start(p, "night", now0);
  assert.equal(p.m.engine.sleepState().asking, true, "the Night light ask is out");
  p.at(now0 + 1200);
  p.m.lullaby.sleepPressed(null);
  const second = !!p.m.lullaby.lullUi().card;
  await p.m.lullaby.lullGo(quietGo(now0 + 1200), null);
  return { a, second };
}
await check("r10 3: Sleep pressed again while the Night light ask is out, then the phone's screen is up: only the Night light", async () => {
  const p = await run(ours, true, "night", { name: "", run: async () => {} });
  const { a, second } = await nightThenAgain(p);
  assert.equal(second, false, "no second chooser");
  assert.equal(p.t.writes.length, 0, "no quiet sleep written under the ask");
  p.phone({ type: "sleep:state", running: true, since: a }); await p.settle(80);
  assert.equal(p.open("A")?.lull?.mode, "night", "the Night light the phone's screen runs");
  assert.equal(p.open("A")?.at, iso(a));
  assert.deepEqual(lulls(p), ["night"], "one write, the Night light");
  assert.equal(p.m.engine.sleepState().here, true);
  assert.equal(p.t.posts.filter((x: any) => x.type === "sleep:start").length, 1, "one ask");
});
await check("r10 3: Sleep pressed again while the Night light ask is out, then the phone says its screen is not up: nothing, and Sleep works again", async () => {
  const p = await run(ours, true, "night", { name: "", run: async () => {} });
  const { second } = await nightThenAgain(p);
  assert.equal(second, false, "no second chooser");
  p.phone({ type: "sleep:state", running: false, since: null }); await p.settle(80);
  assert.equal(p.m.engine.sleepState().asking, false);
  assert.equal(p.t.writes.length, 0, "nothing written");
  assert.equal(p.open("A"), null);
  p.m.lullaby.sleepPressed(null);
  assert.ok(p.m.lullaby.lullUi().card, "the chooser opens once the ask is answered");
  await p.m.lullaby.lullGo(quietGo(now0 + 2000), null); await p.settle(80);
  assert.equal(p.open("A")?.lull?.mode, "quiet", "quiet Sleep, chosen after the answer");
});
await check("r10 3: the chooser open when another Sleep press asks for the phone's screen: its quiet Sleep does nothing", async () => {
  const p = await run(ours, true, "night", { name: "", run: async () => {} });
  p.m.lullaby.sleepPressed(null);
  assert.ok(p.m.lullaby.lullUi().card, "the chooser opened");
  await p.m.engine.goToSleep({ wakeIn: 480 });
  const a = p.t.posts.filter((x: any) => x.type === "sleep:start").pop().plan.since;
  await p.m.lullaby.lullGo(quietGo(now0), null);
  assert.equal(p.t.writes.length, 0, "no quiet sleep under the ask");
  p.phone({ type: "sleep:state", running: true, since: a }); await p.settle(80);
  assert.deepEqual(lulls(p), [null], "the plain Sleep the phone's screen runs, as 1.87");
  assert.equal(p.open("A")?.timer?.mins, 480);
});

// Gate 2 r11 (Astra 1, verdict-astra-r11.md): one phone sleep start at a time. From the moment quiet Sleep, Night light or a
// classic Sleep is accepted on the phone until its record is written (or the ask has had no answer for 2.5 s), Sleep and the
// chooser do nothing, and a late "screen is up" for a Night light ask that timed out, or for any ask quiet Sleep replaced,
// records nothing, sends no plan and takes that screen down (sleep:stop). Both of Astra's orders and the timeout.
const blank = { name: "", run: async () => {} };
const nightGo = (now: number, mins = 480) => ({ mode: "night" as const, until: now + mins * MIN, ai: false, skip: [] });
const screenMsgs = (p: P, from = 0) => p.t.posts.slice(from).filter((x: any) => /^sleep:(start|plan|stop)$/.test(x.type)).map((x: any) => x.type);
/** Quiet Sleep confirmed while last night's save is held (in the vault, not finished); a second Sleep press and, if a chooser
 *  opens, its Night light; the phone's success before (`successFirst`) or after the save is let go; then a vault notification. */
async function quietThenNight(successFirst: boolean) {
  const p = await run(ours, true, "night", blank);
  p.seed("A", { sleepOpen: lastNight }); p.subsNow(); await p.settle();
  p.t.writes.length = 0;
  const release = p.holdAfter();
  p.m.lullaby.sleepPressed(null);
  assert.ok(p.m.lullaby.lullUi().card, "the chooser opened");
  const quiet = p.m.lullaby.lullGo(quietGo(now0), null);   // waits on last night's save
  await p.settle();
  p.at(now0 + 1000);
  p.m.lullaby.sleepPressed(null);
  const second = !!p.m.lullaby.lullUi().card;
  if (second) await p.m.lullaby.lullGo(nightGo(now0 + 1000), null);
  const ask = p.t.posts.filter((x: any) => x.type === "sleep:start").pop();
  if (!successFirst) { release(); await quiet; await p.settle(80); }
  if (ask) { p.phone({ type: "sleep:state", running: true, since: ask.plan.since }); await p.settle(80); }
  if (successFirst) { release(); await quiet; await p.settle(80); }
  p.subsNow(); await p.settle(120);
  return { p, second };
}
for (const successFirst of [true, false]) {
  await check(`r11 1: quiet Sleep waits on last night's save, Sleep is pressed again (${successFirst ? "the phone's success, then the save" : "the save, then the phone's success"}): only quiet Sleep`, async () => {
    const { p, second } = await quietThenNight(successFirst);
    assert.equal(second, false, "no second chooser while quiet Sleep is being saved");
    assert.deepEqual(screenMsgs(p), [], "the phone is never asked for a screen, and gets no plan");
    assert.equal(p.open("A")?.lull?.mode, "quiet", "the quiet sleep is the one saved");
    assert.equal(p.open("A")?.timer ?? null, null);
    assert.deepEqual(lulls(p).filter(Boolean), ["quiet"], "no Night light written, then erased");
    assert.equal(p.m.engine.sleepState().here, false);
  });
}
await check("r11 1: the Night light's screen is up and last night's save is held: Sleep, the chooser and Sleep with a timer do nothing until it is saved", async () => {
  const p = await run(ours, true, "night", blank);
  p.seed("A", { sleepOpen: lastNight }); p.subsNow(); await p.settle();
  p.t.writes.length = 0;
  const a = await start(p, "night", now0);
  const release = p.holdAfter();
  p.phone({ type: "sleep:state", running: true, since: a }); await p.settle(30);
  const n = p.t.posts.length;
  p.at(now0 + 1000);
  p.m.lullaby.sleepPressed(null);
  assert.equal(p.m.lullaby.lullUi().card, null, "no chooser while the Night light is being saved");
  await p.m.lullaby.lullGo(quietGo(now0 + 1000), null);
  void p.m.engine.goToSleep({ wakeIn: 60 }); await p.settle(30);
  release(); await p.settle(120);
  p.subsNow(); await p.settle(120);
  assert.deepEqual(screenMsgs(p, n).filter((x) => x !== "sleep:plan"), [], "no other start, no stop");
  assert.equal(p.open("A")?.lull?.mode, "night");
  assert.equal(p.open("A")?.timer?.mins, 480, "the Night light keeps its alarm");
  for (const x of p.t.posts.filter((x: any) => x.type === "sleep:plan")) assert.equal(x.plan.timer?.mins, 480, "every plan keeps the alarm");
  p.m.lullaby.sleepPressed(null);
  assert.equal(p.m.lullaby.lullUi().card, null, "once saved, Sleep is the Night light's Wake up, as before");
});
/** A Night light (or classic) ask that has had no answer for 2.5 s: the existing recovery (the note, Sleep works again). */
async function askTimesOut(p: P, how: Start) {
  const a = await start(p, how, now0);
  p.at(now0 + 3000); p.askTimeout(); await p.settle();
  assert.equal(p.m.engine.sleepState().asking, false, "the timeout recovery: Sleep can be pressed again");
  assert.equal(p.m.engine.sleepState().note, "Update Master to use Sleep mode on this device.");
  return a;
}
for (const held of [false, true]) {
  await check(`r11 1: the Night light ask times out, quiet Sleep is chosen, then the late success${held ? " while quiet Sleep is still saving" : ""}: only quiet Sleep, the late screen goes`, async () => {
    const p = await run(ours, true, "night", blank);
    const a = await askTimesOut(p, "night");
    const n = p.t.posts.length;
    p.m.lullaby.sleepPressed(null);
    assert.ok(p.m.lullaby.lullUi().card, "the chooser opens after the timeout");
    const release = held ? p.holdAfter() : () => {};
    const quiet = p.m.lullaby.lullGo(quietGo(now0 + 3000), null);
    if (!held) await quiet;
    await p.settle();
    p.phone({ type: "sleep:state", running: true, since: a }); await p.settle(80);
    release(); await quiet; await p.settle(80);
    p.subsNow(); await p.settle(120);
    assert.deepEqual(screenMsgs(p, n), ["sleep:stop"], "the late screen is taken down; no plan");
    assert.equal(p.m.engine.sleepState().here, false);
    assert.equal(p.open("A")?.lull?.mode, "quiet");
    assert.deepEqual(lulls(p), ["quiet"], "nothing of the timed out Night light written");
  });
}
await check("r11 1: the Night light ask times out, then its late success alone: nothing is written, its screen goes, quiet Sleep works after", async () => {
  const p = await run(ours, true, "night", blank);
  const a = await askTimesOut(p, "night");
  const n = p.t.posts.length;
  p.phone({ type: "sleep:state", running: true, since: a }); await p.settle(80);
  p.subsNow(); await p.settle(120);
  assert.deepEqual(screenMsgs(p, n), ["sleep:stop"]);
  assert.equal(p.t.writes.length, 0, "no record");
  assert.equal(p.m.engine.sleepState().here, false);
  p.phone({ type: "sleep:state", running: false, since: null }); await p.settle(30);   // the stop's acknowledgement
  p.m.lullaby.sleepPressed(null);
  assert.ok(p.m.lullaby.lullUi().card);
  await p.m.lullaby.lullGo(quietGo(now0 + 4000), null); await p.settle(80);
  assert.deepEqual(lulls(p), ["quiet"]);
});
await check("r11 1: a classic ask times out, quiet Sleep is chosen, then the classic late success: only quiet Sleep, the late screen goes", async () => {
  const p = await run(ours, true, "night", blank);
  const a = await askTimesOut(p, "classic");
  const n = p.t.posts.length;
  p.m.lullaby.sleepPressed(null);
  await p.m.lullaby.lullGo(quietGo(now0 + 3000), null); await p.settle(80);
  p.phone({ type: "sleep:state", running: true, since: a }); await p.settle(80);
  p.subsNow(); await p.settle(120);
  assert.deepEqual(screenMsgs(p, n), ["sleep:stop"]);
  assert.equal(p.open("A")?.lull?.mode, "quiet");
  assert.equal(p.open("A")?.timer ?? null, null);
});
await check("r11 1: a classic ask times out and nothing else starts: its late success is recorded as in 1.87", async () => {
  const sc = { name: "", run: async (p: P) => {
    const a = await start(p, "classic", now0);
    p.at(now0 + 3000); p.askTimeout(); await p.settle();
    p.phone({ type: "sleep:state", running: true, since: a }); await p.settle(80);
    p.subsNow(); await p.settle(120);
  } };
  const mine = trace(await run(ours, true, "classic", sc));
  assert.equal(mine.A?.timer?.mins, 480);
  assert.equal(mine.state.here, true);
  if (old) assert.deepEqual(mine, trace(await run(old, false, "classic", sc)));
});

// Gate 2 r11 (Astra 2): the timer of a start the phone has acknowledged, kept for the screen's plan while its record is
// written, belongs to that unlock: after a lock or another owner, wakeInNow (the picker's first value) has none. An ask
// with no answer keeps 1.87's behaviour.
for (const how of ["classic", "night"] as Start[]) {
  await check(`r11 2 (${how}): A's acknowledged 137 minutes, its write held, the phone's Settings, B opens: B's picker starts empty`, async () => {
    const p = await run(ours, true, "night", blank);
    const a = await start(p, how, now0, 137);
    const release = p.holdAfter();
    p.phone({ type: "sleep:state", running: true, since: a }); await p.settle(30);
    assert.equal(p.open("A")?.timer?.mins, 137, "A's sleep is already in the vault");
    assert.equal(p.m.engine.wakeInNow()?.mins, 137, "A sees its timer");
    p.phone({ type: "sleep:settings" }); await p.settle(30);
    p.switchTo("B"); await p.settle(30);
    assert.equal(p.m.engine.wakeInNow(), null, "B's picker gets no timer while A's write finishes");
    release(); await p.settle(120);
    assert.equal(p.m.engine.wakeInNow(), null, "nor after it finished");
    assert.equal(p.t.writes.filter((w: any) => w.owner === "B").length, 0, "nothing in B's vault");
    p.switchTo("A"); await p.settle(30);
    assert.equal(p.m.engine.wakeInNow()?.mins, 137, "A's sleep keeps its timer");
  });
}
await check("r11 2: a timer whose ask has no answer yet is 1.87's after another owner opens", async () => {
  const sc = { name: "", run: async (p: P) => { await start(p, "classic", now0, 137); p.switchTo("B"); await p.settle(30); } };
  const mine = (await run(ours, true, "classic", sc)).m.engine.wakeInNow()?.mins ?? null;
  assert.equal(mine, 137);
  if (old) assert.equal((await run(old, false, "classic", sc)).m.engine.wakeInNow()?.mins ?? null, mine);
});

console.log(`\n${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
