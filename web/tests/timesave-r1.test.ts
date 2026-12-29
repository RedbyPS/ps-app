// Run: node --experimental-strip-types tests/timesave-r1.test.ts
// Master 1.91 Gate 2 round 1 fixes (review items 1, 2 and 3), through the production wiring: the REAL core/timesave.ts lane, the REAL
// core/actions.ts focus write (swapWorkingOn, setWorkingOn, the settings queue), the REAL core/intelpage.ts with core/intelflow.ts,
// core/intelsave.ts and core/intelrec.ts, bundled with esbuild; only the vault's storage is an in memory stand in
// (tests/fakevault-bundle.ts: no keys, no network) and the clock is fixed. Mixed versions: a 1.90 device writes Time spent only
// (no "runs" records). FICTIONAL data only. Silent: no audio, no browser, no Mac.
//  1. A finish keeps a finish another device synced while it was on its way; it never writes into another account or after a
//     relock; it is saved before its spans go (a failed month save leaves the clock running, and the tick is caught up). The same
//     for an untick and its carry.
//  2. An untick marks exactly the finish Time spent took back; a run is left out when Time spent's untick says so (a 1.90 device,
//     the suggestions off at the untick, the run arriving after it). With the suggestions off nothing is recorded.
//  3. Yes on a Next suggestion: Working on and its clock, through the real focus and clock queues; the clock follows only the
//     focus that was written, in the same session.
import assert from "node:assert/strict";
import { bundle, fakeBrowser } from "./fakevault-bundle.ts";

let n = 0;
const ok = async (name: string, fn: () => void | Promise<void>) => { await fn(); n++; console.log("ok -", name); };
const A = "aaaaaaaa-0000-4000-8000-0000000000a1", B = "bbbbbbbb-0000-4000-8000-0000000000b2";

// ---------- a controlled clock (before anything is loaded) ----------
const RealDate = Date;
const MIN = 60_000, H = 60 * MIN, DAY = 24 * H;
const T0 = RealDate.parse("2026-12-10T12:00:00Z");
let NOW = T0;
class FakeDate extends RealDate {
  constructor(...a: unknown[]) { if (a.length === 0) super(NOW); else super(...(a as [string])); }
  static now() { return NOW; }
}
(globalThis as { Date: DateConstructor }).Date = FakeDate as unknown as DateConstructor;

fakeBrowser();
const M = await bundle([
  "export { clockStart, clockFinish, clockUntick, intelOn } from ROOT/src/core/timesave.ts;",
  "export { swapWorkingOn, setWorkingOn } from ROOT/src/core/actions.ts;",
  "export { createIntelPage } from ROOT/src/core/intelpage.ts;",
  "export * as F from ROOT/src/core/intelflow.ts;",
  "export * as R from ROOT/src/core/intelrec.ts;",
  "export * as T from ROOT/src/core/timeest.ts;",
  "export { settingsData } from ROOT/src/core/select.ts;",
  "export { setFeatureContext } from ROOT/src/core/features.ts;",
  "export { setActiveProject, RED_PROJECT_URL } from ROOT/src/core/project.ts;",
]);
M.setActiveProject({ url: M.RED_PROJECT_URL, key: "fixture", custom: false, red: true, ref: "fixture", setupCode: null, schema: "public" });
M.setFeatureContext("red", { "time-estimates": true });   // Time spent on (Settings, From the squad)
const V = M.V, FX = V.F, T = M.T, R = M.R;
const merge = FX.mergers.get("ttime") as (a: unknown, b: unknown) => unknown;

// ---------- fictional fixtures ----------
type D = { id: string; kind: string; ws: null; author: null; updatedAt: null; data: unknown };
const docOf = (id: string, kind: string, data: unknown): D => ({ id, kind, ws: null, author: null, updatedAt: null, data });
const todo = (title: string, extra: Record<string, unknown> = {}) => ({ title, type: "daily", done: false, order: 0, ...extra });
const settingsDoc = (extra: Record<string, unknown> = {}) => docOf("settings-1", "settings", { timeEst: { track: true, est: false }, workingIds: [], ...extra });
const open = (userId: string, list: D[], tok = "tok-0") => V.load(list, { userId, tok });
const snapDocs = () => FX.snap.docs as Map<string, D>;
/** A record changed as a sync would land it (another device's copy merged in by the app's own "ttime" merger). */
const land = (id: string, kind: string, data: unknown) => {
  const m = new Map(snapDocs()), had = m.get(id);
  m.set(id, docOf(id, kind, had && kind === "ttime" ? merge(had.data, data) : data));
  FX.snap = { ...FX.snap, docs: m }; FX.subs.forEach((f: () => void) => f());
};
const setTodo = (id: string, patch: Record<string, unknown>) => { const d = snapDocs().get(id)!; land(id, "todo", { ...(d.data as object), ...patch }); };
const fold = () => T.foldTime([...snapDocs().values()].filter((d) => d.kind === "ttime"));
const monthOf = (account: string, mo = "2026-12") => T.cleanTMonth(snapDocs().get(T.teRecId(account, mo))?.data);
const runsOf = () => [...R.foldRuns([...snapDocs().values()].filter((d) => d.kind === "ttime")).values()].flatMap((x: { rec: { r: Record<string, unknown> } }) => Object.entries(x.rec.r));
const settle = async (k = 12) => { for (let i = 0; i < k; i++) await new Promise((r) => setTimeout(r, 2)); };
/** Holds the next put on its way to storage until release(), so everything queued behind it waits too. */
const holdNext = () => {
  let release = () => {}, caught = false;
  const gate = new Promise<void>((r) => { release = r; });
  FX.hold = async () => { if (caught) return; caught = true; await gate; };
  return { caught: () => caught, release: () => { release(); } };
};
const reset = () => { FX.hold = null; FX.beforePut = null; FX.failPuts = false; FX.failKind = null; FX.opts = []; NOW = T0; };
/** An untick the way core/actions.ts tickTodoNow makes it: the task's doneAt read, the tick cleared, then the clock's untick for
 *  that completion. */
function untick(id: string) {
  // Master 1.91 r3: as core/actions.ts tickTodoNow: the untick and its journal (the completion taken back, the untick's own time) in
  // one todo write, then the timing lane's untick.
  const d = snapDocs().get(id)!.data as { done?: boolean; doneAt?: string | null; tu?: unknown };
  const was = d.done && d.doneAt ? Date.parse(d.doneAt) : Number.NaN;
  setTodo(id, { done: false, doneAt: null, ...(Number.isFinite(was) ? { tu: T.addUntick(d.tu, was, NOW) } : {}) });
  return M.clockUntick(id);
}
/** A task timed for `mins` minutes by a click in Master and ticked by a click, the way the app does it. */
async function timedTick(id: string, mins: number, account = A) {
  await M.clockStart(id, undefined, account, undefined, "t");
  NOW += mins * MIN;
  setTodo(id, { done: true, doneAt: new RealDate(NOW).toISOString() });
  await M.clockFinish(id, undefined, true);
  return NOW;
}

// ---------- review 1: the finish, the untick and the carry ----------
await ok("r1/1: a finish another device synced while this one was on its way is kept (the month is folded right before its put)", async () => {
  reset();
  open(A, [settingsDoc({ intel: { on: false } }), docOf("a1", "todo", todo("Fictional write report")), docOf("b2", "todo", todo("Fictional call supplier"))]);
  await M.clockStart("a1", undefined, A, undefined, "t");
  NOW += 30 * MIN;
  setTodo("a1", { done: true, doneAt: new RealDate(NOW).toISOString() });
  // The other device's finish of b2, in the same month record, lands while this finish waits on its live record write (where
  // 1.91 r2 waited between reading the month and putting it; the stand in has no server merge, so that put wrote over it).
  const bAt = NOW - 2 * MIN, bMonth = T.addDone(null, "2026-12", "b2", { n: "Fictional call supplier", m: 20, e: 0, at: bAt });
  let landed = false;
  FX.beforePut = (_k: string, data: { t?: string }) => { if (!landed && data?.t === "live") { landed = true; land(T.teRecId(A, "2026-12"), "ttime", bMonth); } };
  await M.clockFinish("a1", undefined, true);
  const m = monthOf(A)!;
  assert.ok(m.r[T.doneKey("a1", NOW)], "this finish is saved");
  assert.equal(m.r[T.doneKey("b2", bAt)]?.m, 20, "the other device's finish is still there");
  assert.equal(T.isRunning(fold().live, "a1"), false, "and the clock is cleared");
});

await ok("r1/1: a finish whose account changed on its way writes nothing into the other account (Time spent and its clock)", async () => {
  reset();
  open(A, [settingsDoc({ intel: { on: false } }), docOf("a1", "todo", todo("Fictional private A task"))]);
  await M.clockStart("a1", undefined, A, undefined, "t");
  NOW += 30 * MIN;
  setTodo("a1", { done: true, doneAt: new RealDate(NOW).toISOString() });
  FX.opts = [];
  const h = holdNext();
  const p = M.clockFinish("a1", undefined, true);
  for (let i = 0; i < 50 && !h.caught(); i++) await settle(1);
  assert.ok(h.caught(), "the finish is on its way");
  open(B, [settingsDoc({ intel: { on: false } })]);
  h.release();
  await p; await settle();
  const leaked = [...snapDocs().values()].filter((d) => d.kind === "ttime");
  assert.deepEqual(leaked, [], "nothing of A's is in B's vault");
  assert.ok(!JSON.stringify([...snapDocs().values()]).includes("Fictional private A task"));
  assert.ok(FX.opts.every((o: { expectedAccount: string | null }) => o.expectedAccount === A), "every Time spent write is bound to A");
});

await ok("r1/1: the same after a relock of the same account (a new session): nothing written; the clock still runs for the catch up", async () => {
  reset();
  const list = [settingsDoc({ intel: { on: false } }), docOf("a1", "todo", todo("Fictional relock task"))];
  open(A, list);
  await M.clockStart("a1", undefined, A, undefined, "t");
  NOW += 30 * MIN;
  setTodo("a1", { done: true, doneAt: new RealDate(NOW).toISOString() });
  const before = [...snapDocs().values()];
  const h = holdNext();
  const p = M.clockFinish("a1", undefined, true);
  for (let i = 0; i < 50 && !h.caught(); i++) await settle(1);
  V.load(before, { userId: A, tok: "tok-1" });   // locked and opened again: the same records, a new unlock
  h.release();
  await p; await settle();
  assert.equal(monthOf(A), null, "no month written after the relock");
  assert.equal(T.isRunning(fold().live, "a1"), true, "the clock was not cleared");
});

await ok("r1/1: the finish is saved before its spans go: a failed month save leaves the clock running, and the tick is caught up with the same key", async () => {
  reset();
  open(A, [settingsDoc({ intel: { on: false } }), docOf("a1", "todo", todo("Fictional durable task"))]);
  await M.clockStart("a1", undefined, A, undefined, "t");
  NOW += 30 * MIN;
  const tickAt = NOW;
  setTodo("a1", { done: true, doneAt: new RealDate(NOW).toISOString() });
  FX.beforePut = (_k: string, data: { t?: string }) => { if (data?.t === "month") throw new Error("Saving failed: the fixture refused it."); };
  await M.clockFinish("a1", undefined, true);
  assert.equal(monthOf(A), null);
  assert.equal(T.isRunning(fold().live, "a1"), true, "the spans are still there");
  // Saving works again; the app's own look at ticked tasks with a running clock (core/timesave.ts lookTicked) catches it up with
  // exactly this call (the tick's own time); here it is made directly, so no real timer is waited on.
  FX.beforePut = null;
  NOW += 3 * MIN;
  await M.clockFinish("a1", tickAt);
  const m = monthOf(A)!;
  assert.equal(m?.r[T.doneKey("a1", tickAt)]?.m, 30, "recorded at the tick's own time, 30 minutes");
  assert.equal(T.isRunning(fold().live, "a1"), false);
});

await ok("r1/1: an untick folds its month right before the put, and its carry keeps a clock another device started meanwhile", async () => {
  reset();
  open(A, [settingsDoc({ intel: { on: false } }), docOf("a1", "todo", todo("Fictional untick task")), docOf("c3", "todo", todo("Fictional other device task"))]);
  const at = await timedTick("a1", 30);
  NOW += MIN;
  // The other device starts c3 while the untick writes its month.
  let landed = false;
  FX.beforePut = (_k: string, data: { t?: string }) => {
    if (!landed && data?.t === "month") { landed = true; land(T.teRecId(A, "live"), "ttime", T.startClock(T.emptyLive(), "c3", "Fictional other device task", NOW - MIN)); }
  };
  await untick("a1");
  const l = fold().live;
  assert.equal(monthOf(A)!.r[T.doneKey("a1", at)].x, 1, "the finish is taken back");
  assert.equal(l.carry.a1?.[0], 30, "its minutes carry over");
  assert.equal(T.isRunning(l, "c3"), true, "the other device's clock is kept");
});

await ok("r1/1: an untick whose account changed on its way writes nothing into the other account", async () => {
  reset();
  open(A, [settingsDoc({ intel: { on: false } }), docOf("a1", "todo", todo("Fictional A untick"))]);
  await timedTick("a1", 30);
  const h = holdNext();
  const p = untick("a1");
  for (let i = 0; i < 50 && !h.caught(); i++) await settle(1);
  open(B, [settingsDoc({ intel: { on: false } })]);
  h.release();
  await p; await settle();
  assert.deepEqual([...snapDocs().values()].filter((d) => d.kind === "ttime"), []);
});

// ---------- the retry edge (manager, after r1): one completion, one finish key, on every try ----------
const finishesOf = (id: string) => Object.keys(monthOf(A)?.r ?? {}).filter((k) => k.startsWith(id + "."));
/** Holds the lane with an earlier clock write (b2 starting), so the finish queued behind it runs late. */
async function busyLane() {
  const h = holdNext();
  const busy = M.clockStart("b2", undefined, A, undefined, "t");
  for (let i = 0; i < 50 && !h.caught(); i++) await settle(1);
  assert.ok(h.caught(), "the lane is busy");
  return { release: async () => { h.release(); await busy; } };
}
const retryWorld = async () => {
  reset();
  open(A, [settingsDoc(), docOf("a1", "todo", todo("Fictional retry task")), docOf("b2", "todo", todo("Fictional lane task"))]);
  await M.clockStart("a1", undefined, A, undefined, "t");
  NOW += 30 * MIN;
};

await ok("retry edge: a finish run more than 60 s after its tick, whose month save worked and live clear failed, and its later catch up keep ONE finish, keyed to the tick", async () => {
  await retryWorld();
  const T1 = NOW;
  setTodo("a1", { done: true, doneAt: new RealDate(T1).toISOString() });
  const lane = await busyLane();
  const fin = M.clockFinish("a1", undefined, true);   // the app's own call after the tick (core/actions.ts tickTodoNow)
  NOW += 5 * MIN;                                       // the job runs 5 minutes after the tick
  FX.beforePut = (_k: string, data: { t?: string }) => { if (data?.t === "live") throw new Error("Saving failed: the fixture refused it."); };
  await lane.release(); await fin; await settle();
  assert.deepEqual(finishesOf("a1"), [T.doneKey("a1", T1)], "the month save worked, under the tick's own time");
  assert.equal(T.isRunning(fold().live, "a1"), true, "the live clear failed: the clock still runs");
  // Later the live save works again, and the look at ticked tasks with a running clock (core/timesave.ts lookTicked) catches the
  // tick up: the same call it makes, with the tick it finds.
  FX.beforePut = null;
  NOW += 3 * MIN;
  const found = T.tickedElsewhere(fold().live, (id: string) => (id === "a1" ? T1 : null));
  assert.deepEqual(found, [{ id: "a1", at: T1, how: "finish" }]);
  for (const x of found) await M.clockFinish(x.id, x.at);
  assert.deepEqual(finishesOf("a1"), [T.doneKey("a1", T1)], "exactly one finish");
  assert.equal(monthOf(A)!.r[T.doneKey("a1", T1)].m, 30);
  assert.equal(T.isRunning(fold().live, "a1"), false, "and the clock is cleared");
});

await ok("retry edge: a phone tap's tick (doneAt minutes back) is keyed to the tap, not to when the finish ran", async () => {
  await retryWorld();
  const tap = NOW;
  NOW += 10 * MIN;   // the tap reaches the page 10 minutes later
  setTodo("a1", { done: true, doneAt: new RealDate(tap).toISOString() });
  await M.clockFinish("a1", undefined, false);
  assert.deepEqual(finishesOf("a1"), [T.doneKey("a1", tap)]);
  assert.equal(monthOf(A)!.r[T.doneKey("a1", tap)].m, 30, "timed up to the tap");
});

await ok("retry edge: a finish whose tick was taken back before it ran writes nothing (no new key); the clock runs on", async () => {
  await retryWorld();
  setTodo("a1", { done: true, doneAt: new RealDate(NOW).toISOString() });
  const lane = await busyLane();
  const fin = M.clockFinish("a1", undefined, true);
  NOW += 2 * MIN;
  setTodo("a1", { done: false, doneAt: null });   // unticked while the finish waited
  await lane.release(); await fin; await settle();
  assert.deepEqual(finishesOf("a1"), []);
  assert.equal(T.isRunning(fold().live, "a1"), true);
});

await ok("retry edge: a finish superseded by a newer tick of the same task writes nothing; the newer tick's finish is the one", async () => {
  await retryWorld();
  const T1 = NOW;
  setTodo("a1", { done: true, doneAt: new RealDate(T1).toISOString() });
  const lane = await busyLane();
  const first = M.clockFinish("a1", undefined, true);
  NOW += 2 * MIN;
  setTodo("a1", { done: false, doneAt: null });
  NOW += 3 * MIN;
  const T2 = NOW;
  setTodo("a1", { done: true, doneAt: new RealDate(T2).toISOString() });
  const second = M.clockFinish("a1", undefined, true);
  await lane.release(); await first; await second; await settle();
  assert.deepEqual(finishesOf("a1"), [T.doneKey("a1", T2)], "one finish, the newer tick's");
  assert.equal(monthOf(A)!.r[T.doneKey("a1", T2)].m, 35);
});

// ---------- review 2: the untick and the runs ----------
await ok("r1/2: an untick marks exactly the finish taken back; a later finish with no run never marks the earlier valid run", async () => {
  reset();
  open(A, [settingsDoc(), docOf("a1", "todo", todo("Fictional repeat task"))]);
  const first = await timedTick("a1", 30);
  assert.equal(runsOf().length, 1, "the first finish has its run");
  // Again, but the recorder fails this time (Time spent still saves its finish).
  setTodo("a1", { done: false, doneAt: null });
  NOW += 10 * MIN;
  FX.beforePut = (_k: string, data: { t?: string }) => { if (data?.t === "runs") throw new Error("Saving failed: the fixture refused it."); };
  const second = await timedTick("a1", 20);
  FX.beforePut = null;
  assert.equal(runsOf().length, 1, "no run for the second finish");
  await untick("a1");
  const m = monthOf(A)!;
  assert.equal(m.r[T.doneKey("a1", second)].x, 1, "Time spent took back the second finish");
  assert.equal(m.r[T.doneKey("a1", first)].x, undefined);
  const [[k, run]] = runsOf() as [string, { x?: 1 }][];
  assert.equal(k, R.runKey("a1", first));
  assert.equal(run.x, undefined, "the earlier valid run is not marked");
});

const viewOf = () => { const s = FX.snap; return { status: s.status, role: s.role, userId: s.userId, docs: s.docs, st: M.settingsData(s) }; };
const histRun = (id: string, f: number) => M.F.histOf(viewOf(), NOW, "UTC", "main").runs.find((r: { id: string; f: number }) => r.id === id && r.f === f);

await ok("r1/2: an untick made while the suggestions are off writes no runs, and once they are on the run is left out", async () => {
  reset();
  open(A, [settingsDoc(), docOf("a1", "todo", todo("Fictional off untick"))]);
  const at = await timedTick("a1", 30);
  assert.equal(histRun("a1", at)?.x, undefined);
  land("settings-1", "settings", { ...(snapDocs().get("settings-1")!.data as object), intel: { on: false } });
  FX.opts = [];
  const runsBefore = JSON.stringify(runsOf());
  await untick("a1");
  assert.equal(monthOf(A)!.r[T.doneKey("a1", at)].x, 1);
  assert.equal(JSON.stringify(runsOf()), runsBefore, "the runs record is not touched while off");
  assert.ok(FX.opts.every((o: { id: string }) => o.id !== T.teRecId(A, "runs-2026-12")), "no runs put");
  land("settings-1", "settings", { ...(snapDocs().get("settings-1")!.data as object), intel: { on: true } });
  assert.equal(histRun("a1", at)?.x, 1, "left out once on");
});

await ok("r1/2: mixed versions: a 1.90 device's untick (Time spent only) leaves the run out; so does a run that arrives after the untick", async () => {
  reset();
  open(A, [settingsDoc(), docOf("a1", "todo", todo("Fictional 1.90 untick"))]);
  const at = await timedTick("a1", 30);
  const mo = T.cleanTMonth(snapDocs().get(T.teRecId(A, "2026-12"))!.data)!;
  land(T.teRecId(A, "2026-12"), "ttime", T.undoDone(mo, T.doneKey("a1", at), NOW + MIN));   // the 1.90 device's untick syncs
  assert.equal(histRun("a1", at)?.x, 1);
  // A run of another finish, from another 1.91 device, reaching this one only after Time spent's untick of that finish.
  const late = at - 2 * H, lateMonth = T.undoDone(T.addDone(null, "2026-12", "a1", { n: "x", m: 25, e: 0, at: late }), T.doneKey("a1", late), NOW);
  land(T.teRecId(A, "2026-12"), "ttime", lateMonth);
  const run = { id: "a1", n: "Fictional 1.90 untick", s: late - 25 * MIN, f: late, m: 25, sp: [[late - 25 * MIN, late]], by: "t", tk: "t", d: "2026-12-10", wd: 4, pg: "main" };
  land("other-runs", "ttime", { ...R.emptyRuns("2026-12", NOW), r: { [R.runKey("a1", late)]: run } });
  assert.equal(histRun("a1", late)?.x, 1, "the late run is left out");
});

await ok("r1/2: with the suggestions off a finish records no run (Time spent still does)", async () => {
  reset();
  open(A, [settingsDoc({ intel: { on: false } }), docOf("a1", "todo", todo("Fictional off finish"))]);
  const at = await timedTick("a1", 30);
  assert.ok(monthOf(A)!.r[T.doneKey("a1", at)]);
  assert.equal(runsOf().length, 0);
});

// ---------- review 3: Yes on a Next suggestion, through the real focus and clock queues ----------
const D0 = T0 - 38 * DAY;
const hrun = (title: string, id: string, day: number, h: number, m: number) => { const s = D0 + day * DAY + h * H, f = s + m * MIN, d = new RealDate(D0 + day * DAY); return { id, n: title, s, f, m, sp: [[s, f]], by: "t", tk: "t", d: d.toISOString().slice(0, 10), wd: d.getUTCDay(), pg: "main" }; };
function orderHistory() {
  const m = R.emptyRuns("2026-11");
  for (let i = 0; i < 5; i++) { const a = hrun("Emails", "ta", i, 9, 30), b = hrun("Outreach", "tb", i, 9.5 + 5 / 60, 25); m.r[R.runKey("ta", a.f)] = a; m.r[R.runKey("tb", b.f)] = b; }
  for (let i = 5; i < 10; i++) { const b = hrun("Outreach", "tb", i, 14, 45); m.r[R.runKey("tb", b.f)] = b; }
  return m;
}
function pageWorld() {
  const posts: any[] = [], timers: (() => void)[] = [];
  const page = M.createIntelPage({
    view: viewOf, enabled: () => FX.snap.status === "unlocked" && M.intelOn(FX.snap), dnd: () => false, tz: () => "UTC", now: () => NOW, today: () => "2026-12-10",
    acctHash: (a: string) => `h${a.slice(-4)}`, post: (m: unknown) => posts.push(m),
    later: (f: () => void) => { timers.push(f); return f; }, cancelLater: () => {},
    focus: M.swapWorkingOn, startBreak: async () => false,
  });
  const card = () => posts.filter((m) => m.type === "intelCard").at(-1);
  const answer = (act: string) => page.message({ type: "intelAnswer", v: 1, pid: card().card.pid, acct: card().card.acct, act });
  return { page, posts, card, answer, fire: () => { for (const f of timers.splice(0)) f(); } };
}
const yesWorld = () => {
  reset();
  open(A, [settingsDoc(), docOf("ta", "todo", todo("Emails", { done: true, doneAt: new RealDate(T0).toISOString() })), docOf("tb", "todo", todo("Outreach")),
    docOf("tc", "todo", todo("Fictional other")), docOf("runs-old", "ttime", orderHistory())]);
  const w = pageWorld();
  w.page.changed();
  w.page.tick("ta"); w.fire();
  assert.equal(w.card()?.card.kind, "next"); assert.equal(w.card().card.target.id, "tb");
  w.answer("shown");
  return w;
};

await ok("r1/3: Yes on Next: Working on is set AND its clock runs, the page reports done", async () => {
  const w = yesWorld();
  w.answer("yes");
  await settle(20);
  assert.deepEqual(M.settingsData(FX.snap).workingIds, ["tb"]);
  assert.equal(T.isRunning(fold().live, "tb"), true, "the accepted task's clock runs");
  assert.deepEqual(w.posts.at(-1), { type: "intelDone", v: 1, pid: w.card().card.pid, ok: true });
});

await ok("r1/3: the clock follows only the focus that was written: taken off Working on before its clock write, it never starts", async () => {
  const w = yesWorld();
  // An earlier clock write holds the lane, so the Yes's clock waits behind it.
  const h = holdNext();
  const busy = M.clockStart("tc", undefined, A, undefined, "t");
  for (let i = 0; i < 50 && !h.caught(); i++) await settle(1);
  w.answer("yes");
  for (let i = 0; i < 50 && !(M.settingsData(FX.snap).workingIds ?? []).includes("tb"); i++) await settle(1);
  assert.deepEqual(M.settingsData(FX.snap).workingIds, ["tb"], "the focus is written");
  const offNow = M.setWorkingOn("tb", false);   // the person takes it off before its clock write
  for (let i = 0; i < 50 && (M.settingsData(FX.snap).workingIds ?? []).includes("tb"); i++) await settle(1);
  assert.deepEqual(M.settingsData(FX.snap).workingIds, []);
  h.release();
  await busy; await offNow; await settle(20);
  assert.equal(w.posts.at(-1).ok, false, "the page reports the Yes did not finish");
  assert.equal(T.isRunning(fold().live, "tb"), false, "no clock for a task no longer worked on");
});

await ok("r1/3: the clock follows only the session the Yes was made in: a relock before its clock write starts nothing", async () => {
  const w = yesWorld();
  const h = holdNext();
  const busy = M.clockStart("tc", undefined, A, undefined, "t");
  for (let i = 0; i < 50 && !h.caught(); i++) await settle(1);
  w.answer("yes");
  for (let i = 0; i < 50 && !(M.settingsData(FX.snap).workingIds ?? []).includes("tb"); i++) await settle(1);
  V.load([...snapDocs().values()], { userId: A, tok: "tok-1" });
  h.release();
  await busy; await settle(20);
  assert.equal(T.isRunning(fold().live, "tb"), false);
});

console.log(`\n${n} passed`);
process.exit(0);
