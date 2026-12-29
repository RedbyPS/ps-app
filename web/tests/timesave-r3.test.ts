// Run: node --experimental-strip-types tests/timesave-r3.test.ts
// Master 1.91 Gate 2 round 3 (review items 1 to 5), through the production wiring: the REAL core/actions.ts tick and untick
// (toggleTodo, tickTodoNow: the todo queue), the REAL core/timesave.ts timing lane and recovery (recoverTime, run on every vault
// change), the REAL "ttime" merger the app registers (mergeLive and the month merge) for every copy that reaches this device, the
// REAL recorder (core/intelsave.ts) and reader (core/intelflow.ts histOf). Only the vault's storage is the in memory stand in
// (tests/fakevault-bundle.ts) and the clock is fixed. A second device's records are made by the same 1.91 functions on its own
// copy and reach this one through the merger; a 1.90 device is the released code (tests/fixtures/timeest-190.ts, d08b7b06).
// "Close or lock" = the vault opened again in a new session while the timing lane still holds work (that work then writes
// nothing, as it is bound to the old session); "reload" = then the recovery. FICTIONAL data only. Silent: no audio, no browser.
import assert from "node:assert/strict";
import { bundle, fakeBrowser } from "./fakevault-bundle.ts";
import * as V190 from "./fixtures/timeest-190.ts";

let n = 0;
const ok = async (name: string, fn: () => void | Promise<void>) => { if (process.env.ONLY && !name.startsWith(process.env.ONLY)) return; await fn(); n++; console.log("ok -", name); };
const A = "aaaaaaaa-0000-4000-8000-0000000000a1";

const RealDate = Date;
const MIN = 60_000, H = 60 * MIN, DAY = 24 * H;
const T0 = RealDate.parse("2026-12-10T08:00:00Z");
let NOW = T0;
class FakeDate extends RealDate {
  constructor(...a: unknown[]) { if (a.length === 0) super(NOW); else super(...(a as [string])); }
  static now() { return NOW; }
}
(globalThis as { Date: DateConstructor }).Date = FakeDate as unknown as DateConstructor;

fakeBrowser();
const M = await bundle([
  "export { clockStart, clockStop, clockFinish, clockUntick, recoverTime, timeIdle, notePomo } from ROOT/src/core/timesave.ts;",
  "export { toggleTodo } from ROOT/src/core/actions.ts;",
  "export * as F from ROOT/src/core/intelflow.ts;",
  "export * as R from ROOT/src/core/intelrec.ts;",
  "export * as I from ROOT/src/core/intel.ts;",
  "export * as T from ROOT/src/core/timeest.ts;",
  "export { settingsData } from ROOT/src/core/select.ts;",
  "export { setFeatureContext } from ROOT/src/core/features.ts;",
  "export { setActiveProject, RED_PROJECT_URL } from ROOT/src/core/project.ts;",
]);
M.setActiveProject({ url: M.RED_PROJECT_URL, key: "fixture", custom: false, red: true, ref: "fixture", setupCode: null, schema: "public" });
M.setFeatureContext("red", { "time-estimates": true });
const V = M.V, FX = V.F, T = M.T, R = M.R;
const idle = (): Promise<void> => (M.timeIdle ? M.timeIdle() : new Promise((r) => setTimeout(r, 60)));   // (the fallback only runs these checks on an older tree)
const merge = FX.mergers.get("ttime") as (a: unknown, b: unknown) => unknown;

type D = { id: string; kind: string; ws: null; author: null; updatedAt: null; data: unknown };
const docOf = (id: string, kind: string, data: unknown): D => ({ id, kind, ws: null, author: null, updatedAt: null, data });
const todo = (title: string, extra: Record<string, unknown> = {}) => ({ title, type: "daily", done: false, order: 0, ...extra });
const settingsDoc = (extra: Record<string, unknown> = {}) => docOf("settings-1", "settings", { timeEst: { track: true, est: false }, workingIds: [], tmHomeTz: "UTC", ...extra });
const snapDocs = () => FX.snap.docs as Map<string, D>;
let tok = 0;
const open = (list: D[]) => V.load(list, { userId: A, tok: `tok-${++tok}` });
const land = (id: string, kind: string, data: unknown) => {
  const m = new Map(snapDocs()), had = m.get(id);
  m.set(id, docOf(id, kind, had && kind === "ttime" ? merge(had.data, data) : data));
  FX.snap = { ...FX.snap, docs: m }; FX.subs.forEach((f: () => void) => f());
};
const ttime = () => [...snapDocs().values()].filter((d) => d.kind === "ttime");
const fold = () => T.foldTime(ttime());
const liveId = T.teRecId(A, "live"), monthId = T.teRecId(A, "2026-12");
const finishes = (id: string) => T.allDone([...fold().months.values()].map((m: { rec: unknown }) => m.rec)).filter((d: { id: string }) => d.id === id).map((d: { m: number }) => d.m);
const copies = (key: string) => [...fold().months.values()].flatMap((m: { rec: { mo: string; r: Record<string, { m: number; x?: 1; u?: number; w?: unknown }> } }) => m.rec.r[key] ? [{ mo: m.rec.mo, ...m.rec.r[key] }] : []);
const settle = async (k = 12) => { for (let i = 0; i < k; i++) await new Promise((r) => setTimeout(r, 2)); };
const reset = () => { FX.hold = null; FX.beforePut = null; FX.failPuts = false; FX.failKind = null; FX.opts = []; NOW = T0; };
const crashAt = (t: "month" | "live" | "runs") => { let used = false; FX.beforePut = (_k: string, data: { t?: string }) => { if (!used && data?.t === t) { used = true; throw new Error("Saving failed: the fixture stopped here."); } }; };
/** The app opened again (a close, a lock): the same records, a new session, then its recovery. */
async function reload() { FX.beforePut = null; FX.hold = null; open([...snapDocs().values()]); await M.recoverTime(); await idle(); await settle(); }
/** The timing lane held busy (its next Time spent save waits) while the todo queue goes on. */
function holdTiming() {
  let release = () => {}; let caught = false;
  const gate = new Promise<void>((r) => { release = r; });
  FX.hold = async (kind: string) => { if (kind !== "ttime" || caught) return; caught = true; await gate; };
  return { caught: () => caught, release: () => { FX.hold = null; release(); } };
}
/** A tick or untick by a click, the way the app makes it (the todo queue), then the timing lane done. */
async function click(id: string) { await M.toggleTodo(id, true); await idle(); await settle(); }
async function work(id: string, mins: number, stop = true) {
  await M.clockStart(id, undefined, A, undefined, "t");
  NOW += mins * MIN;
  if (stop) await M.clockStop(id, A);
}
const doneAtOf = (id: string) => Date.parse((snapDocs().get(id)!.data as { doneAt: string }).doneAt);
const world = (st: Record<string, unknown> = { intel: { on: false } }, extra: D[] = []) => { reset(); open([settingsDoc(st), docOf("a1", "todo", todo("Fictional report")), docOf("b2", "todo", todo("Fictional lane task")), ...extra]); };
/** The timing lane made busy by an earlier Time spent save (another task's clock start), held on its way. */
async function busyLane() {
  const lane = holdTiming();
  const busy = T.isRunning(fold().live, "b2") ? M.clockStop("b2", A) : M.clockStart("b2", undefined, A);
  for (let i = 0; i < 50 && !lane.caught(); i++) await settle(1);
  assert.ok(lane.caught(), "the timing lane is busy");
  return { release: async () => { lane.release(); await busy.catch(() => {}); await idle(); await settle(); } };
}
/** Closed (or locked) and opened again while the lane still held its work: that work is bound to the old session and writes
 *  nothing; then the lane drains and the recovery runs. */
async function closeAndReopen(lane: { release: () => Promise<void> }) {
  FX.beforePut = null; open([...snapDocs().values()]);
  await lane.release();
  await M.recoverTime(); await idle(); await settle();
}

// ---------- 1: the untick is one recoverable operation with the todo write ----------
await ok("r3/1: an untick saved while the timing lane is busy, then a close: the journal is replayed; the next tick with 10 more counts 40", async () => {
  world();
  await work("a1", 30); await click("a1"); const t1 = doneAtOf("a1");
  NOW += MIN;
  const lane = await busyLane();
  await M.toggleTodo("a1", true);   // the untick: its todo write is saved; its timing job waits behind
  assert.deepEqual((snapDocs().get("a1")!.data as { tu: number[][] }).tu.map(([d]) => d), [t1], "the journal is in the untick's own write");
  const u = NOW;
  await closeAndReopen(lane);   // closed and opened again before the lane ran
  assert.equal(copies(T.doneKey("a1", t1))[0].x, 1, "the finish is taken back");
  assert.equal(copies(T.doneKey("a1", t1))[0].u, u, "at the untick's own time");
  assert.deepEqual(fold().live.carry.a1, [30, u]);
  await work("a1", 10); await click("a1");
  assert.deepEqual(finishes("a1"), [40]);
  await reload();
  assert.deepEqual(finishes("a1"), [40]);
});

await ok("r3/1: the same untick made on another device (its todo reaching this one with the journal) is applied here once", async () => {
  world();
  await work("a1", 30); await click("a1"); const t1 = doneAtOf("a1");
  NOW += 5 * MIN; const u = NOW;
  const d = snapDocs().get("a1")!.data as Record<string, unknown>;
  land("a1", "todo", { ...d, done: false, doneAt: null, tu: T.addUntick(d.tu, t1, u) });   // the other device's untick
  await M.recoverTime(); await idle();
  assert.equal(copies(T.doneKey("a1", t1))[0].x, 1);
  assert.deepEqual(fold().live.carry.a1, [30, u]);
  await M.recoverTime(); await idle();
  await work("a1", 10); await click("a1");
  assert.deepEqual(finishes("a1"), [40]);
});

await ok("r3/1 two devices, the other order: a device that never had the finish gets the untick first, then the finish: still taken back once", async () => {
  world();
  NOW += 30 * MIN; const t1 = NOW;
  const d = snapDocs().get("a1")!.data as Record<string, unknown>;
  NOW += 2 * MIN; const u = NOW;
  land("a1", "todo", { ...d, done: false, doneAt: null, tu: T.addUntick(undefined, t1, u) });   // the untick arrives first
  await M.recoverTime(); await idle();
  assert.equal(copies(T.doneKey("a1", t1)).length, 0, "nothing to take back yet");
  // The other device's finish of t1 (30 min, its own records) arrives after.
  const bl = T.consumeFinish(T.stopClock(T.startClock(T.emptyLive(), "a1", "Fictional report", t1 - 30 * MIN)!, "a1", t1)!, "a1", t1, []);
  land(monthId, "ttime", T.putDone(null, "2026-12", T.doneKey("a1", t1), { n: "Fictional report", m: 30, e: 0, at: t1, w: bl.fin!.a1.w, c: 0 }));
  land(liveId, "ttime", bl);
  await M.recoverTime(); await idle();
  assert.equal(copies(T.doneKey("a1", t1))[0].x, 1);
  assert.deepEqual(fold().live.carry.a1, [30, u]);
});

await ok("r3/1 interleaving: tick, untick, retick and untick again all saved while the lane is busy, then a close: one carry of 30, the next tick with 10 counts 40", async () => {
  world();
  await work("a1", 30); await click("a1"); const t1 = doneAtOf("a1");
  NOW += MIN;
  const lane = await busyLane();
  await M.toggleTodo("a1", true); NOW += MIN;     // untick
  await M.toggleTodo("a1", true); NOW += MIN;     // retick (its finish never runs before the close)
  await M.toggleTodo("a1", true);                 // untick again
  assert.equal((snapDocs().get("a1")!.data as { tu: number[][] }).tu.length, 2, "both unticks are in the journal");
  await closeAndReopen(lane);
  assert.equal(copies(T.doneKey("a1", t1))[0].x, 1);
  assert.equal(fold().live.carry.a1?.[0], 30);
  await work("a1", 10); await click("a1");
  assert.deepEqual(finishes("a1"), [40]);
  await closeAndReopen({ release: async () => {} });
  assert.deepEqual(finishes("a1"), [40]);
});

// ---------- 2: the carry belongs to the next finish after the untick, by the untick's own time ----------
await ok("r3/2: untick and retick both in the todo queue while the timing lane is busy: the retick counts the carry once, the next occurrence never again", async () => {
  world();
  await work("a1", 30); await click("a1");
  NOW += MIN;
  const lane = await busyLane();
  await M.toggleTodo("a1", true);                 // untick
  NOW += 10 * MIN;
  await M.toggleTodo("a1", true); const t2 = doneAtOf("a1");   // retick
  NOW += 5 * MIN;   // the lane runs late, after both
  await lane.release();
  assert.deepEqual(copies(T.doneKey("a1", t2)).map((c: { m: number }) => c.m), [30], "the carried 30, in the finish the untick belongs to");
  assert.equal(fold().live.carry.a1, undefined, "the carry is consumed by the finish that counted it");
  // The next occurrence: the daily reset, 5 minutes, a tick.
  NOW += 3 * H; land("a1", "todo", { ...(snapDocs().get("a1")!.data as object), done: false, doneAt: null });
  await work("a1", 5); await click("a1");
  assert.deepEqual(finishes("a1").sort((a: number, b: number) => a - b), [5, 30], "the next occurrence is 5, never 35");
});

await ok("r3/2: one rule counts and consumes a carry: a carry newer than the tick (an untick after it) is neither counted nor consumed by that finish", async () => {
  const l = T.carryBack(T.consumeFinish(T.stopClock(T.startClock(T.emptyLive(), "a1", "x", T0)!, "a1", T0 + 30 * MIN)!, "a1", T0 + 30 * MIN, []), "a1", 30, T0 + 40 * MIN);
  assert.equal(T.carryFor(l, "a1", T0 + 35 * MIN), 0);
  assert.equal(T.consumeFinish(l, "a1", T0 + 35 * MIN, []).carry.a1?.[0], 30, "kept for the finish it belongs to");
  assert.equal(T.carryFor(l, "a1", T0 + 50 * MIN), 30);
  assert.equal(T.consumeFinish(l, "a1", T0 + 50 * MIN, []).carry.a1, undefined);
});

// ---------- 3: the released 12 hour window, measured at the untick ----------
await ok("r3/3: reopening a task finished two days ago leaves that finish alone (no tombstone, no carry)", async () => {
  world();
  await work("a1", 30); await click("a1"); const t1 = doneAtOf("a1");
  NOW += 2 * DAY; await click("a1");   // reopened
  assert.equal(copies(T.doneKey("a1", t1))[0].x, undefined);
  assert.equal(fold().live.carry.a1, undefined);
  assert.deepEqual(finishes("a1"), [30]);
});

await ok("r3/3: an untick 11 hours after the finish, replayed only after a close 3 hours later: still taken back (measured at the untick)", async () => {
  world();
  await work("a1", 30); await click("a1"); const t1 = doneAtOf("a1");
  NOW += 11 * H;
  const lane = await busyLane();
  await M.toggleTodo("a1", true); const u = NOW;
  NOW += 3 * H; await closeAndReopen(lane);
  assert.equal(copies(T.doneKey("a1", t1))[0].x, 1);
  assert.deepEqual(fold().live.carry.a1, [30, u]);
});

await ok("r3/3: an untick 13 hours after the finish (outside the released window) changes nothing; 1.90's own rule agrees", async () => {
  world();
  await work("a1", 30); await click("a1"); const t1 = doneAtOf("a1");
  NOW += 13 * H; await click("a1");
  assert.equal(copies(T.doneKey("a1", t1))[0].x, undefined);
  assert.equal(V190.lastDoneOf([...fold().months.values()].map((m: { rec: unknown }) => m.rec), "a1", NOW), null);
});

// ---------- 4: two devices finishing one tick: intervals, never the larger total ----------
/** The other device: its own clock for a1 (spans `sp`), finished at `at` by its own 1.91 code, its records as it saves them. */
function otherFinish(sp: [number, number][], at: number, away: [number, number][] = []) {
  let l = T.emptyLive();
  for (const [s, e] of sp) l = T.stopClock(T.startClock(l, "a1", "Fictional report", s)!, "a1", e)!;
  const p = T.finishParts(l, "a1", at, away);
  return { live: T.consumeFinish(l, "a1", at, away), month: T.putDone(null, "2026-12", T.doneKey("a1", at), { n: "Fictional report", m: T.doneMin(p.w, p.c), e: 0, at, w: p.w, c: p.c, ...(p.ss ? { ss: p.ss } : {}) }), before: l };
}
/** AFK breaks of a minute after every minute from `from`: `n` of them (settings.awayLog, seconds). */
const breaks = (from: number, n: number) => Array.from({ length: n }, (_, k) => ({ s: (from + (2 * k + 1) * MIN) / 1000, e: (from + (2 * k + 2) * MIN) / 1000 }));
await ok("r3/4: A finishes 30, B finishes the same tick with 10 disjoint minutes, B's copies arrive after: 40, and a replay of B's span never counts again", async () => {
  world();
  const bSpan: [number, number] = [T0 - 60 * MIN, T0 - 50 * MIN];
  await work("a1", 30); await click("a1"); const t1 = doneAtOf("a1");
  const b = otherFinish([bSpan], t1);
  land(monthId, "ttime", b.month); land(liveId, "ttime", b.live);
  assert.deepEqual(finishes("a1"), [40], "the month joins the intervals");
  await M.recoverTime(); await idle();
  assert.deepEqual(finishes("a1"), [40]);
  land(liveId, "ttime", b.before);   // a replay of B's copy from before its finish
  await M.recoverTime(); await idle();
  assert.deepEqual(finishes("a1"), [40], "counted once");
  assert.equal(fold().live.run.a1, undefined);
});

await ok("r3/4: the other order: B's finished copies arrive before A's own finish runs: still 40", async () => {
  world();
  const bSpan: [number, number] = [T0 - 60 * MIN, T0 - 50 * MIN];
  await work("a1", 30);
  const lane = await busyLane();
  await M.toggleTodo("a1", true); const t1 = doneAtOf("a1");
  const b = otherFinish([bSpan], t1);
  land(monthId, "ttime", b.month); land(liveId, "ttime", b.live);
  await lane.release(); await M.recoverTime(); await idle();
  assert.deepEqual(finishes("a1"), [40]);
  assert.equal(fold().live.run.a1, undefined);
});

await ok("r3/4 outage per step: B's interval reaching A's finish late, the month saved, a crash before the live clear: 40 once after reload", async () => {
  world();
  const bSpan: [number, number] = [T0 - 60 * MIN, T0 - 50 * MIN];
  await work("a1", 30); await click("a1"); const t1 = doneAtOf("a1");
  land(liveId, "ttime", { t: "live", v: 1, at: t1, run: { a1: { n: "Fictional report", sp: [bSpan] } }, end: {}, carry: {}, pomo: {} });
  crashAt("live"); await M.recoverTime(); await idle();
  assert.deepEqual(finishes("a1"), [40]);
  await reload(); await reload();
  assert.deepEqual(finishes("a1"), [40]);
  assert.deepEqual(T.lateSpans(fold().live, "a1"), []);
});

await ok("r3/4 mixed versions: a 1.90 device rewrites that month (it drops the intervals, keeps 40): still 40, and 1.90 reads 40", async () => {
  world();
  const bSpan: [number, number] = [T0 - 60 * MIN, T0 - 50 * MIN];
  await work("a1", 30); await click("a1"); const t1 = doneAtOf("a1");
  const b = otherFinish([bSpan], t1);
  land(monthId, "ttime", b.month); land(liveId, "ttime", b.live);
  const there = V190.foldTime([{ id: monthId, data: JSON.parse(JSON.stringify(snapDocs().get(monthId)!.data)) }]).months.get("2026-12")!.rec;
  const m = new Map(snapDocs()); m.set(monthId, docOf(monthId, "ttime", JSON.parse(JSON.stringify(V190.addDone(there, "2026-12", "z1", { n: "z", m: 3, e: 0, at: NOW }))))); FX.snap = { ...FX.snap, docs: m };
  await M.recoverTime(); await idle();
  assert.deepEqual(finishes("a1"), [40]);
  const f190 = V190.foldTime(ttime().map((d) => ({ id: d.id, data: d.data })));
  assert.deepEqual(V190.allDone([...f190.months.values()].map((x: { rec: unknown }) => x.rec)).filter((d: { id: string }) => d.id === "a1").map((d: { m: number }) => d.m), [40]);
});

await ok("r3/4 fragmentation: one timed span split by 69 breaks into 70 ranges keeps all 70 minutes, and another device's 71st range still adds one (71)", async () => {
  world({ intel: { on: false }, awayLog: breaks(T0, 70) });
  await work("a1", 140); await click("a1"); const t1 = doneAtOf("a1");
  assert.deepEqual(finishes("a1"), [70]);
  assert.equal(copies(T.doneKey("a1", t1))[0].w.length, 70, "every range kept");
  const b = otherFinish([[T0 - 30 * MIN, T0 - 29 * MIN]], t1);
  land(monthId, "ttime", b.month); land(liveId, "ttime", b.live);
  await M.recoverTime(); await idle();
  assert.deepEqual(finishes("a1"), [71]);
  await reload();
  assert.deepEqual(finishes("a1"), [71]);
});

await ok("r3/4 fragmentation: two devices with 60 disjoint ranges each finish one tick: 120, in either order of arrival", async () => {
  for (const order of ["month first", "live first"]) {
    world({ intel: { on: false }, awayLog: breaks(T0, 60) });
    await work("a1", 120); await click("a1"); const t1 = doneAtOf("a1");
    assert.deepEqual(finishes("a1"), [60]);
    const sp = Array.from({ length: 60 }, (_, k): [number, number] => [T0 - 240 * MIN + 2 * k * MIN, T0 - 240 * MIN + (2 * k + 1) * MIN]);
    const b = otherFinish(sp, t1);
    assert.equal(b.month.r[T.doneKey("a1", t1)].m, 60);
    if (order === "month first") { land(monthId, "ttime", b.month); land(liveId, "ttime", b.live); }
    else { land(liveId, "ttime", b.live); land(monthId, "ttime", b.month); }
    await M.recoverTime(); await idle();
    assert.deepEqual(finishes("a1"), [120], order);
    assert.equal(copies(T.doneKey("a1", t1))[0].w.length, 120);
  }
});

// ---------- 5: the recorder: built from what was consumed, corrected when the finish is recalculated ----------
const view = () => { const s = FX.snap; return { status: s.status, role: s.role, userId: s.userId, docs: s.docs, st: M.settingsData(s) }; };
const runOf = (id: string, f: number) => R.allRuns([...R.foldRuns(ttime()).values()].map((x: { rec: unknown }) => x.rec)).runs.find((r: { id: string; f: number }) => r.id === id && r.f === f);
await ok("r3/5: a click-only run of 30; another device's 10 minutes (not a click) reconciled into that finish: the saved run gets 40 and is never compared", async () => {
  world({});
  await work("a1", 30); await click("a1"); const t1 = doneAtOf("a1");
  assert.equal(runOf("a1", t1)?.m, 30); assert.equal(runOf("a1", t1)?.by, "t");
  assert.equal(M.I.comparable(runOf("a1", t1), NOW), true);
  land(liveId, "ttime", { t: "live", v: 1, at: t1, run: { a1: { n: "Fictional report", sp: [[T0 - 60 * MIN, T0 - 50 * MIN]] } }, end: {}, carry: {}, pomo: {} });
  await M.recoverTime(); await idle(); await settle();
  assert.deepEqual(finishes("a1"), [40]);
  const r = runOf("a1", t1);
  assert.equal(r.m, 40); assert.equal(r.fx, 1);
  const h = M.F.histOf(view(), NOW, "UTC", "main").runs.find((x: { id: string }) => x.id === "a1");
  assert.equal(M.I.comparable(h, NOW), false);
});

await ok("r3/5: the same correction made while the suggestions are off writes no run, and the reader still leaves the run out once they are on", async () => {
  world({});
  await work("a1", 30); await click("a1"); const t1 = doneAtOf("a1");
  land("settings-1", "settings", { ...(snapDocs().get("settings-1")!.data as object), intel: { on: false } });
  const before = JSON.stringify(runOf("a1", t1));
  land(liveId, "ttime", { t: "live", v: 1, at: t1, run: { a1: { n: "Fictional report", sp: [[T0 - 60 * MIN, T0 - 50 * MIN]] } }, end: {}, carry: {}, pomo: {} });
  await M.recoverTime(); await idle();
  assert.deepEqual(finishes("a1"), [40]);
  assert.equal(JSON.stringify(runOf("a1", t1)), before, "no run written while off");
  land("settings-1", "settings", { ...(snapDocs().get("settings-1")!.data as object), intel: { on: true } });
  const h = M.F.histOf(view(), NOW, "UTC", "main").runs.find((x: { id: string }) => x.id === "a1");
  assert.equal(h.fx, 1); assert.equal(M.I.comparable(h, NOW), false);
});

await ok("r3/5: a non-click interval reaching the finish during its month save: the run is built from what was consumed (40, not a click run)", async () => {
  world({});
  await work("a1", 30);
  let landed = false;
  FX.beforePut = (_k: string, data: { t?: string }) => { if (!landed && data?.t === "month") { landed = true; queueMicrotask(() => land(liveId, "ttime", { t: "live", v: 1, at: NOW, run: { a1: { n: "Fictional report", sp: [[T0 - 60 * MIN, T0 - 50 * MIN]] } }, end: {}, carry: {}, pomo: {} })); } };
  await click("a1"); const t1 = doneAtOf("a1");
  assert.deepEqual(finishes("a1"), [40]);
  const r = runOf("a1", t1);
  assert.equal(r.m, 40);
  assert.notEqual(r.by, "t", "an interval with no click start is not a click run");
  assert.equal(M.I.comparable(r, NOW), false);
});

// ---------- Closeout (Gate 2 round 3 closeout, items 1, 2, 4 and 5) ----------
await ok("closeout/1: an untick a minute after the finish, the lane lost to a close, reopened 13 hours later with the task still open: the finish is taken back", async () => {
  world();
  await work("a1", 30); await click("a1"); const t1 = doneAtOf("a1");
  NOW += MIN;
  const lane = await busyLane();
  await M.toggleTodo("a1", true);   // the untick: saved with its journal; its timing job waits
  NOW += 13 * H;
  await closeAndReopen(lane);
  assert.equal(copies(T.doneKey("a1", t1))[0]?.x, 1, "the month no longer counts the withdrawn finish");
  assert.deepEqual(finishes("a1"), []);
});

await ok("closeout/1: a later untick never drops a journal entry still pending (lane lost, reopened 13 h later, ticked and unticked again first)", async () => {
  world();
  await work("a1", 30); await click("a1"); const t1 = doneAtOf("a1");
  NOW += MIN;
  const lane = await busyLane();
  await M.toggleTodo("a1", true);
  FX.beforePut = null; open([...snapDocs().values()]); await lane.release();   // closed: the pending untick never ran
  NOW += 13 * H;
  // Reopened: a tick and another untick are saved before the timing lane gets to anything (busy again), then another close.
  const lane2 = await busyLane();
  await M.toggleTodo("a1", true); NOW += MIN; await M.toggleTodo("a1", true);
  // Never dropped while pending: still in the journal, or already applied durably (a recovery that ran meanwhile), only then let go.
  assert.ok(((snapDocs().get("a1")!.data as { tu: number[][] }).tu ?? []).some(([d]) => d === t1) || copies(T.doneKey("a1", t1))[0]?.x === 1,
    "the pending entry is still in the journal (or was applied before it left)");
  await closeAndReopen(lane2);
  assert.equal(copies(T.doneKey("a1", t1))[0]?.x, 1);
  assert.deepEqual(finishes("a1"), []);
});

await ok("closeout/2: the busy-lane retick with a delayed reload (13 h): the retick within the hour still counts its carry (40, not 10)", async () => {
  world();
  await work("a1", 30); await click("a1"); const t1 = doneAtOf("a1");
  NOW += MIN;
  crashAt("month"); await click("a1");   // the untick is saved with its journal; its timing write fails
  FX.beforePut = null;
  await work("a1", 10);                   // ten more measured minutes, saved
  const lane = await busyLane();
  await M.toggleTodo("a1", true); const t2 = doneAtOf("a1");   // the retick, within the hour; its finish waits
  NOW += 13 * H;
  await closeAndReopen(lane);
  assert.equal(copies(T.doneKey("a1", t1))[0]?.x, 1);
  assert.deepEqual(copies(T.doneKey("a1", t2)).map((c: { m: number }) => c.m), [40]);
  assert.deepEqual(finishes("a1"), [40]);
});

await ok("closeout/4: a 1.90 month (40, intervals stripped) joined with a 1.91 partial copy (10), self-merged, then an unrelated write to that month: 40 survives", async () => {
  world();
  const t1 = T0 - 2 * H, key = T.doneKey("a1", t1);
  // The 1.90 device's copy: the full 40, no intervals.
  const v190 = V190.addDone(null, "2026-12", "a1", { n: "Fictional report", m: 40, e: 0, at: t1 });
  land(monthId, "ttime", JSON.parse(JSON.stringify(v190)));
  // A 1.91 copy of that occurrence that only holds ten minutes of intervals (its ledger has since moved on).
  const partial = T.putDone(null, "2026-12", key, { n: "Fictional report", m: 10, e: 0, at: t1, w: [[t1 - 10 * MIN, t1]], c: 0 });
  land(monthId, "ttime", partial);
  assert.deepEqual(finishes("a1"), [40]);
  land(monthId, "ttime", partial);                                         // the same partial copy merged again
  land(monthId, "ttime", T.cleanTMonth(snapDocs().get(monthId)!.data));   // a self merge
  assert.deepEqual(finishes("a1"), [40]);
  await work("b2", 7); await click("b2");                                  // an unrelated finish written into that month
  assert.deepEqual(finishes("a1"), [40], "the known total is never lost");
  assert.deepEqual(finishes("b2"), [7]);
  for (let i = 0; i < 3; i++) land(monthId, "ttime", partial);
  assert.deepEqual(finishes("a1"), [40], "monotonic through repeated mixed merges");
});

await ok("closeout/5: a late non-click span inside a 30 minute click-only run (same minutes) makes the run disqualified, with the suggestions on or off", async () => {
  for (const off of [false, true]) {
    world({});
    await work("a1", 30); await click("a1"); const t1 = doneAtOf("a1");
    assert.equal(M.I.comparable(runOf("a1", t1), NOW), true);
    if (off) land("settings-1", "settings", { ...(snapDocs().get("settings-1")!.data as object), intel: { on: false } });
    land(liveId, "ttime", { t: "live", v: 1, at: t1, run: { a1: { n: "Fictional report", sp: [[T0 + 5 * MIN, T0 + 15 * MIN]] } }, end: {}, carry: {}, pomo: {} });
    await M.recoverTime(); await idle(); await settle();
    assert.deepEqual(finishes("a1"), [30], "the same minutes");
    assert.deepEqual(T.lateSpans(fold().live, "a1"), [], "the span was taken in");
    if (off) land("settings-1", "settings", { ...(snapDocs().get("settings-1")!.data as object), intel: { on: true } });
    const h = M.F.histOf(view(), NOW, "UTC", "main").runs.find((x: { id: string }) => x.id === "a1");
    assert.equal(M.I.comparable(h, NOW), false, off ? "off during the change" : "on");
  }
});

// ---------- Closeout sweep: the same path's siblings ----------
await ok("closeout sweep: a stopped 30 minutes ticked, the month save lost, reopened 20 days later with another clock write first: still 30 at the tick", async () => {
  world();
  await work("a1", 30); await M.toggleTodo("a1", true); const t1 = doneAtOf("a1");
  crashAt("month"); await idle(); await settle();
  FX.beforePut = null;
  NOW += 20 * DAY;
  open([...snapDocs().values()]);
  await work("b2", 5);   // a live write before the recovery runs (its pruning)
  await M.recoverTime(); await idle(); await settle();
  assert.deepEqual(copies(T.doneKey("a1", t1)).map((c: { m: number }) => c.m), [30]);
});

await ok("closeout sweep: Pomodoro work counted by a pending finish survives a 5 day shutdown and another live write", async () => {
  world();
  const ws = T0 + MIN, we = T0 + 26 * MIN;
  land(liveId, "ttime", T.addPomo(T.emptyLive(), ["w" + ws.toString(36), [ws, we, 0, ["a1"]]], we));
  NOW = T0 + 30 * MIN; await M.toggleTodo("a1", true); const t1 = doneAtOf("a1");
  crashAt("month"); await idle(); await settle();
  FX.beforePut = null;
  NOW += 5 * DAY;
  open([...snapDocs().values()]);
  await work("b2", 5);
  await M.recoverTime(); await idle(); await settle();
  assert.deepEqual(copies(T.doneKey("a1", t1)).map((c: { m: number }) => c.m), [25]);
});

await ok("closeout sweep: a retick 13 hours after the untick (outside the released 12 hours) does not take the carry, however soon it is processed", async () => {
  world();
  await work("a1", 30); await click("a1");
  NOW += MIN; await click("a1");   // untick
  NOW += 13 * H; await work("a1", 5); await click("a1");
  assert.deepEqual(finishes("a1"), [5]);
});

await ok("closeout sweep: after the floor, a 1.90 device rewrites the month again (it drops f too): 40 still survives every later merge", async () => {
  world();
  const t1 = T0 - 2 * H, key = T.doneKey("a1", t1);
  land(monthId, "ttime", JSON.parse(JSON.stringify(V190.addDone(null, "2026-12", "a1", { n: "Fictional report", m: 40, e: 0, at: t1 }))));
  const partial = T.putDone(null, "2026-12", key, { n: "Fictional report", m: 10, e: 0, at: t1, w: [[t1 - 10 * MIN, t1]], c: 0 });
  land(monthId, "ttime", partial);
  const there = V190.foldTime([{ id: monthId, data: JSON.parse(JSON.stringify(snapDocs().get(monthId)!.data)) }]).months.get("2026-12")!.rec;
  const m = new Map(snapDocs()); m.set(monthId, docOf(monthId, "ttime", JSON.parse(JSON.stringify(V190.addDone(there, "2026-12", "z1", { n: "z", m: 3, e: 0, at: NOW }))))); FX.snap = { ...FX.snap, docs: m };
  for (let i = 0; i < 3; i++) land(monthId, "ttime", partial);
  await work("b2", 7); await click("b2");
  assert.deepEqual(finishes("a1"), [40]);
});

await ok("closeout sweep: another device's finish of the same tick that counted a different span inside the same 30 minutes disqualifies the run (suggestions on, off, and with only its live record arriving)", async () => {
  for (const [off, liveOnly] of [[false, false], [true, false], [false, true]]) {
    world({});
    await work("a1", 30); await click("a1"); const t1 = doneAtOf("a1");
    if (off) land("settings-1", "settings", { ...(snapDocs().get("settings-1")!.data as object), intel: { on: false } });
    const b = otherFinish([[T0 + 5 * MIN, T0 + 15 * MIN]], t1);
    if (!liveOnly) land(monthId, "ttime", b.month);   // (live only: its month save never arrived)
    land(liveId, "ttime", b.live);
    await M.recoverTime(); await idle(); await settle();
    assert.deepEqual(finishes("a1"), [30], "the same minutes");
    if (off) land("settings-1", "settings", { ...(snapDocs().get("settings-1")!.data as object), intel: { on: true } });
    const h = M.F.histOf(view(), NOW, "UTC", "main").runs.find((x: { id: string }) => x.id === "a1");
    assert.equal(M.I.comparable(h, NOW), false);
  }
});

// ---------- Retest (r6 bounded retest, items 2 and 5) ----------
await ok("retest/2: the delayed retick with a 5 minute Pomodoro break inside its 15 extra minutes, an unrelated live write and a 20 day shutdown: month and ledger keep 40", async () => {
  world();
  await work("a1", 30); await click("a1"); const t1 = doneAtOf("a1");
  NOW += MIN;
  crashAt("month"); await click("a1");   // the untick is saved with its journal; its timing write fails
  FX.beforePut = null;
  // 15 more minutes on the clock, with a recorded 5 minute Pomodoro break inside them (the app's own break record: no tasks).
  await M.clockStart("a1", undefined, A, undefined, "t");
  NOW += 5 * MIN; const bs = NOW; NOW += 5 * MIN; const be = NOW;
  M.notePomo({ id: "s" + bs.toString(36), phase: "short", endsAt: be, left: null, wait: false }, { id: "w" + be.toString(36), left: null }, []);
  await idle();
  NOW += 5 * MIN; await M.clockStop("a1", A);
  assert.ok(Object.values(fold().live.pomo).some((p: unknown[]) => p[0] === bs && p[2] === 1), "the break is recorded");
  const lane = await busyLane();
  await M.toggleTodo("a1", true); const t2 = doneAtOf("a1");   // the retick, within the hour; its finish waits
  FX.beforePut = null; open([...snapDocs().values()]); await lane.release();   // closed before it ran
  NOW += 20 * DAY;
  open([...snapDocs().values()]);
  // Unrelated live writes before the recovery: a Pomodoro phase that ends (core/timesave.ts notePomo, its own record write) and
  // another task's clock.
  const ps = NOW - 25 * MIN;
  M.notePomo({ id: "w" + ps.toString(36), phase: "work", endsAt: NOW, left: null, wait: false }, { id: "s" + NOW.toString(36), left: null }, ["b2"]);
  await idle();
  await work("b2", 5);
  await M.recoverTime(); await idle(); await settle();
  assert.equal(copies(T.doneKey("a1", t1))[0]?.x, 1);
  assert.deepEqual(copies(T.doneKey("a1", t2)).map((c: { m: number }) => c.m), [40], "the month: 30 carried + 10 worked, never 45");
  const fin = fold().live.fin?.a1;
  assert.equal(fin?.at, t2);
  assert.equal(Math.round(T.finMs(fin) / MIN), 40, "the consumed ledger: 40");
});

await ok("retest/5: suggestions off, a late non-click span corrects the finish, the ledger moves on, a released 1.90 device rewrites the month, reload: the run stays excluded when suggestions resume", async () => {
  world({});
  await work("a1", 30); await click("a1"); const t1 = doneAtOf("a1");
  assert.equal(M.I.comparable(runOf("a1", t1), NOW), true);
  land("settings-1", "settings", { ...(snapDocs().get("settings-1")!.data as object), intel: { on: false } });
  const runsBefore = JSON.stringify(R.allRuns([...R.foldRuns(ttime()).values()].map((x: { rec: unknown }) => x.rec)));
  land(liveId, "ttime", { t: "live", v: 1, at: t1, run: { a1: { n: "Fictional report", sp: [[T0 + 5 * MIN, T0 + 15 * MIN]] } }, end: {}, carry: {}, pomo: {} });
  await M.recoverTime(); await idle(); await settle();
  assert.equal(JSON.stringify(R.allRuns([...R.foldRuns(ttime()).values()].map((x: { rec: unknown }) => x.rec))), runsBefore, "no suggestion run written while off");
  // The ledger moves on: the next occurrence, timed and ticked.
  NOW += 3 * H; land("a1", "todo", { ...(snapDocs().get("a1")!.data as object), done: false, doneAt: null });
  await work("a1", 5); await click("a1");
  assert.notEqual(fold().live.fin?.a1?.at, t1);
  // A released 1.90 device adds an unrelated finish to that month (its own fold, addDone and save of the month record).
  const there = V190.foldTime(ttime().map((d) => ({ id: d.id, data: JSON.parse(JSON.stringify(d.data)) }))).months.get("2026-12")!.rec;
  const m = new Map(snapDocs()); m.set(monthId, docOf(monthId, "ttime", JSON.parse(JSON.stringify(V190.addDone(there, "2026-12", "z1", { n: "z", m: 3, e: 0, at: NOW }))))); FX.snap = { ...FX.snap, docs: m };
  assert.equal((copies(T.doneKey("a1", t1))[0] as { rc?: 1 }).rc, undefined, "the 1.90 rewrite dropped the month's mark");
  assert.ok(T.foldTime(ttime()).fix.rec.r[T.doneKey("a1", t1)], "the corrected finishes record is untouched by it");
  const fixDoc = ttime().find((d) => (d.data as { t?: string }).t === "fix")!;
  const f190 = V190.foldTime([{ id: fixDoc.id, data: fixDoc.data }]);
  assert.equal(f190.months.size, 0, "the released fold skips it (never a month to rewrite)");
  await reload();
  land("settings-1", "settings", { ...(snapDocs().get("settings-1")!.data as object), intel: { on: true } });
  const h = M.F.histOf(view(), NOW, "UTC", "main").runs.find((x: { id: string; f: number }) => x.id === "a1" && x.f === t1);
  assert.equal(M.I.comparable(h, NOW), false, "still excluded");
});

// ---------- Retest 2 (r7, item 5): no stale live write after the correction mark's put ----------
for (const sub of [false, true]) await ok(`retest2/5: the correction mark's put is held while another task's stopped interval arrives; after reload the interval and the mark survive and the late span is counted once${sub ? " (a finish under a minute: no month entry)" : ""}`, async () => {
  world({ intel: { on: false } });
  if (sub) { await M.clockStart("a1", undefined, A, undefined, "t"); NOW += 20_000; await M.clockStop("a1", A); await click("a1"); }
  else { await work("a1", 30); await click("a1"); }
  const t1 = doneAtOf("a1"), key = T.doneKey("a1", t1);
  const late: [number, number] = sub ? [t1 - 15_000, t1 - 5_000] : [T0 + 5 * MIN, T0 + 15 * MIN];
  if (!sub) {
    // Another device already reconciled the same late span into this finish: the month holds the correction (rc, its spans).
    const had = copies(key)[0] as { n: string; m: number; e: number; at: number; w: [number, number][]; c: number; ss: number[] };
    land(monthId, "ttime", T.putDone(null, "2026-12", key, { n: had.n, m: had.m, e: had.e, at: had.at, w: had.w, c: had.c, ss: [...had.ss, late[0]].sort((a, b) => a - b), rc: 1 }));
  }
  land(liveId, "ttime", { t: "live", v: 1, at: t1, run: { a1: { n: "Fictional report", sp: [late] } }, end: {}, carry: {}, pomo: {} });
  // Hold the first save of the corrected finishes' record; while it waits, a newer live row arrives (b2's stopped interval).
  let release = () => {}; const gate = new Promise<void>((r) => { release = r; }); let caught = false;
  FX.hold = async (_k: string, data: { t?: string }) => { if (caught || data?.t !== "fix") return; caught = true; await gate; };
  const b2: [number, number] = [NOW + MIN, NOW + 20 * MIN];
  const rec = M.recoverTime();
  for (let i = 0; i < 100 && !caught; i++) await settle(1);
  assert.ok(caught, "the mark's put is on its way");
  land(liveId, "ttime", { t: "live", v: 1, at: NOW, run: { b2: { n: "Fictional lane task", sp: [b2] } }, end: {}, carry: {}, pomo: {} });
  release(); FX.hold = null;
  await rec; await idle(); await settle();
  await reload();
  const l = fold().live;
  assert.deepEqual(l.run.b2?.sp, [b2], "the other task's interval survives");
  assert.ok(T.foldTime(ttime()).fix.rec.r[key], "the correction mark survives");
  assert.deepEqual(T.lateSpans(l, "a1"), [], "the late span is consumed");
  assert.equal(l.run.a1, undefined);
  if (!sub) assert.deepEqual(finishes("a1"), [30], "counted once");
  else assert.ok(l.fin?.a1?.sp.some(([s0]: [number, number]) => s0 === late[0]), "taken into the finish once");
});

console.log(`\n${n} passed`);
process.exit(0);
