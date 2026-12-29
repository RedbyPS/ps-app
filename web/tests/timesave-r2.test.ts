// Run: node --experimental-strip-types tests/timesave-r2.test.ts
// Master 1.91 Gate 2 round 2 (review items 2 to 7), through the production wiring: the REAL core/timesave.ts lane and recovery, the REAL
// "ttime" merger the app registers (core/intelsave.ts mergeTtime: mergeLive and the month merge) for every record that reaches this
// device, the REAL core/intelsave.ts recorder; only the vault's storage is the in memory stand in (tests/fakevault-bundle.ts: no
// keys, no network; a put replaces, as a device's own save does, and a synced copy is merged in with the real merger). The clock is
// fixed. "Crash" = the save of one step fails and nothing after it runs; "reload" = the vault opened again (a new session) and the
// recovery run (recoverTime, which the app runs on every vault change). Mixed versions: 1.90-shaped records (no ledger, no untick
// time). Every case ends with the exact minutes and one carry at most. FICTIONAL data only. Silent: no audio, no browser.
import assert from "node:assert/strict";
import { bundle, fakeBrowser } from "./fakevault-bundle.ts";
import * as V190 from "./fixtures/timeest-190.ts";   // the released 1.90 code (d08b7b06): a 1.90 device

let n = 0;
const ok = async (name: string, fn: () => void | Promise<void>) => { await fn(); n++; console.log("ok -", name); };
const A = "aaaaaaaa-0000-4000-8000-0000000000a1";

const RealDate = Date;
const MIN = 60_000, H = 60 * MIN;
const T0 = RealDate.parse("2026-12-10T12:00:00Z");
let NOW = T0;
class FakeDate extends RealDate {
  constructor(...a: unknown[]) { if (a.length === 0) super(NOW); else super(...(a as [string])); }
  static now() { return NOW; }
}
(globalThis as { Date: DateConstructor }).Date = FakeDate as unknown as DateConstructor;

fakeBrowser();
const M = await bundle([
  "export { clockStart, clockStop, clockFinish, clockUntick, recoverTime } from ROOT/src/core/timesave.ts;",
  "export * as F from ROOT/src/core/intelflow.ts;",
  "export * as R from ROOT/src/core/intelrec.ts;",
  "export * as T from ROOT/src/core/timeest.ts;",
  "export { settingsData } from ROOT/src/core/select.ts;",
  "export { setFeatureContext } from ROOT/src/core/features.ts;",
  "export { setActiveProject, RED_PROJECT_URL } from ROOT/src/core/project.ts;",
]);
M.setActiveProject({ url: M.RED_PROJECT_URL, key: "fixture", custom: false, red: true, ref: "fixture", setupCode: null, schema: "public" });
M.setFeatureContext("red", { "time-estimates": true });
const V = M.V, FX = V.F, T = M.T, R = M.R;
const merge = FX.mergers.get("ttime") as (a: unknown, b: unknown) => unknown;

type D = { id: string; kind: string; ws: null; author: null; updatedAt: null; data: unknown };
const docOf = (id: string, kind: string, data: unknown): D => ({ id, kind, ws: null, author: null, updatedAt: null, data });
const todo = (title: string, extra: Record<string, unknown> = {}) => ({ title, type: "daily", done: false, order: 0, ...extra });
const settingsDoc = (extra: Record<string, unknown> = {}) => docOf("settings-1", "settings", { timeEst: { track: true, est: false }, workingIds: [], tmHomeTz: "UTC", ...extra });
const snapDocs = () => FX.snap.docs as Map<string, D>;
let tok = 0;
const open = (list: D[]) => V.load(list, { userId: A, tok: `tok-${++tok}` });
/** Another device's copy reaching this one: merged in with the app's own merger (as the vault does). */
const land = (id: string, kind: string, data: unknown) => {
  const m = new Map(snapDocs()), had = m.get(id);
  m.set(id, docOf(id, kind, had && kind === "ttime" ? merge(had.data, data) : data));
  FX.snap = { ...FX.snap, docs: m }; FX.subs.forEach((f: () => void) => f());
};
const setTodo = (id: string, patch: Record<string, unknown>) => { const d = snapDocs().get(id)!; land(id, "todo", { ...(d.data as object), ...patch }); };
const ttime = () => [...snapDocs().values()].filter((d) => d.kind === "ttime");
const fold = () => T.foldTime(ttime());
const liveId = T.teRecId(A, "live");
/** Every finish of the task, once per key (what Time spent's own readers count: core/timeest.ts allDone), and the raw copies. */
const finishes = (id: string) => T.allDone([...fold().months.values()].map((m: { rec: unknown }) => m.rec)).filter((d: { id: string }) => d.id === id);
const copies = (key: string) => [...fold().months.values()].flatMap((m: { rec: { mo: string; r: Record<string, { m: number; x?: 1; u?: number }> } }) => m.rec.r[key] ? [{ mo: m.rec.mo, ...m.rec.r[key] }] : []);
const settle = async (k = 12) => { for (let i = 0; i < k; i++) await new Promise((r) => setTimeout(r, 2)); };
const reset = () => { FX.hold = null; FX.beforePut = null; FX.failPuts = false; FX.failKind = null; FX.opts = []; NOW = T0; };
/** A crash at one step: the next put of that record shape fails, and the operation stops there. */
const crashAt = (t: "month" | "live" | "runs") => { let used = false; FX.beforePut = (_k: string, data: { t?: string }) => { if (!used && data?.t === t) { used = true; throw new Error("Saving failed: the fixture stopped here."); } }; };
/** The app restarted: the same records, a new session, then its recovery. */
async function reload() { FX.beforePut = null; open([...snapDocs().values()]); await M.recoverTime(); await settle(); }
const tick = (id: string) => setTodo(id, { done: true, doneAt: new RealDate(NOW).toISOString() });
/** An untick the way core/actions.ts tickTodoNow makes it (the completion's doneAt read before it is cleared). */
function untick(id: string) {
  // Master 1.91 r3: as core/actions.ts tickTodoNow: the untick and its journal (the completion taken back, the untick's own time) in
  // one todo write, then the timing lane's untick.
  const d = snapDocs().get(id)!.data as { done?: boolean; doneAt?: string | null; tu?: unknown };
  const was = d.done && d.doneAt ? Date.parse(d.doneAt) : Number.NaN;
  setTodo(id, { done: false, doneAt: null, ...(Number.isFinite(was) ? { tu: T.addUntick(d.tu, was, NOW) } : {}) });
  return M.clockUntick(id);
}
async function timed(id: string, mins: number, stop = false) {
  await M.clockStart(id, undefined, A, undefined, "t");
  NOW += mins * MIN;
  if (stop) await M.clockStop(id, A);
}
const world = (extra: D[] = [], st: Record<string, unknown> = {}) => { reset(); open([settingsDoc({ intel: { on: false }, ...st }), docOf("a1", "todo", todo("Fictional report")), ...extra]); };

// ---------- 2: the untick, a recoverable intent keyed by the completion ----------
await ok("r2/2: crash after the tombstone (the carry never saved): reload applies the carry once; the next finish counts 30 + 10", async () => {
  world();
  await timed("a1", 30); tick("a1"); const t1 = NOW; await M.clockFinish("a1", undefined, true);
  NOW += MIN; crashAt("live"); await untick("a1");
  assert.equal(copies(T.doneKey("a1", t1))[0].x, 1, "the tombstone is durable");
  assert.equal(fold().live.carry.a1, undefined, "the carry was not saved");
  await reload();
  assert.equal(fold().live.carry.a1?.[0], 30, "the carry is back, from the tombstone");
  await reload();   // and again: still one carry
  assert.equal(fold().live.carry.a1?.[0], 30);
  await timed("a1", 10); tick("a1"); const t2 = NOW; await M.clockFinish("a1", undefined, true);
  assert.deepEqual(finishes("a1").map((d: { m: number }) => d.m), [40], "30 carried + 10, once");
  assert.equal(copies(T.doneKey("a1", t2))[0].m, 40);
  assert.equal(fold().live.carry.a1, undefined, "the carry is consumed");
  await reload();
  assert.deepEqual(finishes("a1").map((d: { m: number }) => d.m), [40], "a later recovery never brings it back");
});

await ok("r2/2: the same crash, then the next tick BEFORE any recovery: that finish still carries the 30 (derived from the tombstone)", async () => {
  world();
  await timed("a1", 30); tick("a1"); await M.clockFinish("a1", undefined, true);
  NOW += MIN; crashAt("live"); await untick("a1"); FX.beforePut = null;
  await timed("a1", 10); tick("a1"); await M.clockFinish("a1", undefined, true);
  assert.deepEqual(finishes("a1").map((d: { m: number }) => d.m), [40]);
  await M.recoverTime(); await settle();
  assert.deepEqual(finishes("a1").map((d: { m: number }) => d.m), [40], "no double carry");
});

await ok("r2/2: crash after both steps, and the untick retried: nothing changes twice (one tombstone time, one carry)", async () => {
  world();
  await timed("a1", 30); tick("a1"); const t1 = NOW; await M.clockFinish("a1", undefined, true);
  NOW += MIN; await untick("a1");
  const u = copies(T.doneKey("a1", t1))[0].u;
  assert.equal(u, NOW, "the untick's own time");
  NOW += MIN; await M.clockUntick("a1"); await reload();
  assert.equal(copies(T.doneKey("a1", t1))[0].u, u, "the untick's time is kept");
  assert.deepEqual(fold().live.carry.a1, [30, u]);
  await timed("a1", 5); tick("a1"); await M.clockFinish("a1", undefined, true);
  assert.deepEqual(finishes("a1").map((d: { m: number }) => d.m), [35]);
});

await ok("r2/2: a 1.90 device's untick (a tombstone with no time, its own carry) is never carried twice", async () => {
  world();
  await timed("a1", 30); tick("a1"); const t1 = NOW; await M.clockFinish("a1", undefined, true);
  NOW += MIN;
  setTodo("a1", { done: false, doneAt: null });
  const mo = T.cleanTMonth(snapDocs().get(T.teRecId(A, "2026-12"))!.data)!;
  land(T.teRecId(A, "2026-12"), "ttime", { ...mo, r: { ...mo.r, [T.doneKey("a1", t1)]: { ...mo.r[T.doneKey("a1", t1)], x: 1 } } });
  land(liveId, "ttime", T.carryBack(fold().live, "a1", 30, NOW));
  await reload();
  await timed("a1", 10); tick("a1"); await M.clockFinish("a1", undefined, true);
  assert.deepEqual(finishes("a1").map((d: { m: number }) => d.m), [40]);
});

const journal = (id: string) => (snapDocs().get(id)!.data as { tu?: [number, number][] }).tu ?? [];
await ok("r2/2 outage per step: crash after the untick's own write (its journal), before the tombstone: reload takes the finish back and carries 30, once", async () => {
  world();
  await timed("a1", 30); tick("a1"); const t1 = NOW; await M.clockFinish("a1", undefined, true);
  NOW += MIN; crashAt("month"); await untick("a1");
  assert.deepEqual(journal("a1").map(([d]) => d), [t1], "the journal is saved with the untick");
  assert.equal(copies(T.doneKey("a1", t1))[0].x, undefined, "the tombstone is not");
  await reload();
  assert.equal(copies(T.doneKey("a1", t1))[0].x, 1);
  assert.equal(fold().live.carry.a1?.[0], 30);
  await timed("a1", 10); tick("a1"); await M.clockFinish("a1", undefined, true);
  assert.deepEqual(finishes("a1").map((d: { m: number }) => d.m), [40]);
});

await ok("r2/2: crash after the journal, then the next tick before any recovery: that finish first takes the old one back (40, never 30 + 40)", async () => {
  world();
  await timed("a1", 30); tick("a1"); await M.clockFinish("a1", undefined, true);
  NOW += MIN; crashAt("month"); await untick("a1"); FX.beforePut = null;
  await timed("a1", 10); tick("a1"); await M.clockFinish("a1", undefined, true);
  assert.deepEqual(finishes("a1").map((d: { m: number }) => d.m), [40]);
  await reload();
  assert.deepEqual(finishes("a1").map((d: { m: number }) => d.m), [40]);
});

await ok("r2/2 mixed versions: a 1.90 Mac rewrites the month between the tombstone and the carry (its clean drops the untick time): the carry still comes back, once", async () => {
  world([docOf("b2", "todo", todo("Fictional b"))]);
  await timed("a1", 30); tick("a1"); const t1 = NOW; await M.clockFinish("a1", undefined, true);
  NOW += MIN; crashAt("live"); await untick("a1");
  const monthId = T.teRecId(A, "2026-12");
  assert.ok(copies(T.doneKey("a1", t1))[0].u, "1.91 wrote the untick time");
  // The 1.90 Mac downloads that month, finishes b2 into it with its own code, and uploads it; this device downloads that version
  // (nothing of its own pending for the month: it replaces the copy here).
  const there = V190.foldTime([{ id: monthId, data: JSON.parse(JSON.stringify(snapDocs().get(monthId)!.data)) }]).months.get("2026-12")!.rec;
  const rewritten = V190.addDone(there, "2026-12", "b2", { n: "Fictional b", m: 9, e: 0, at: NOW });
  const m = new Map(snapDocs()); m.set(monthId, docOf(monthId, "ttime", JSON.parse(JSON.stringify(rewritten)))); FX.snap = { ...FX.snap, docs: m };
  assert.equal(copies(T.doneKey("a1", t1))[0].x, 1, "the 1.90 copy keeps the tombstone");
  assert.equal(copies(T.doneKey("a1", t1))[0].u, undefined, "and drops the untick time");
  await reload();
  assert.equal(fold().live.carry.a1?.[0], 30, "the carry, from the untick's journal on the task");
  await timed("a1", 10); tick("a1"); await M.clockFinish("a1", undefined, true);
  assert.deepEqual(finishes("a1").map((d: { m: number }) => d.m), [40]);
  assert.deepEqual(finishes("b2").map((d: { m: number }) => d.m), [9]);
  // The 1.90 device reads every record as it always did (the untick's record is skipped, never rewritten).
  const f190 = V190.foldTime(ttime().map((d) => ({ id: d.id, data: d.data })));
  assert.deepEqual(V190.allDone([...f190.months.values()].map((x: { rec: unknown }) => x.rec)).filter((d: { id: string }) => d.id === "a1").map((d: { m: number }) => d.m), [40]);
});

// ---------- 3: the untick matches exactly the completion it takes back ----------
await ok("r2/3: a daily task: a measured finish, the daily reset, a new tick never timed, its untick: the first finish is left alone", async () => {
  world();
  await timed("a1", 30); tick("a1"); const t1 = NOW; await M.clockFinish("a1", undefined, true);
  NOW += 2 * H; setTodo("a1", { done: false, doneAt: null });   // the daily reset (no untick)
  NOW += H; tick("a1"); await M.clockFinish("a1", undefined, true);   // nothing timed: no finish
  NOW += MIN; await untick("a1");
  assert.equal(copies(T.doneKey("a1", t1))[0].x, undefined, "the earlier, valid finish stays");
  assert.deepEqual(finishes("a1").map((d: { m: number }) => d.m), [30]);
  assert.equal(fold().live.carry.a1, undefined, "nothing carried");
});

await ok("r2/3: a tick whose finish was skipped (taken back while the lane was busy) and its untick: history left alone, the clock runs on", async () => {
  world([docOf("b2", "todo", todo("Fictional lane task"))]);
  await timed("a1", 30); tick("a1"); const t1 = NOW; await M.clockFinish("a1", undefined, true);
  NOW += 2 * H; setTodo("a1", { done: false, doneAt: null });
  await M.clockStart("a1", undefined, A, undefined, "t"); NOW += 20 * MIN;
  let release = () => {}; const gate = new Promise<void>((r) => { release = r; }); let caught = false;
  FX.hold = async () => { if (caught) return; caught = true; await gate; };
  const busy = M.clockStart("b2", undefined, A, undefined, "t");
  for (let i = 0; i < 50 && !caught; i++) await settle(1);
  tick("a1"); const fin = M.clockFinish("a1", undefined, true);
  NOW += MIN; const un = untick("a1");
  release(); await busy; await fin; await un; await settle();
  assert.equal(copies(T.doneKey("a1", t1))[0].x, undefined);
  assert.deepEqual(finishes("a1").map((d: { m: number }) => d.m), [30]);
  assert.equal(T.isRunning(fold().live, "a1"), true, "the 20 minutes are still on the clock");
});

await ok("r2/3: an older build's finish keyed after its tick (a late lane) is the one taken back, explicitly", async () => {
  world();
  const t1 = NOW;
  setTodo("a1", { done: true, doneAt: new RealDate(t1).toISOString() });
  land(T.teRecId(A, "2026-12"), "ttime", T.addDone(null, "2026-12", "a1", { n: "Fictional report", m: 25, e: 0, at: t1 + 3 * MIN }));   // 1.90's key: when it ran
  land(T.teRecId(A, "2026-12"), "ttime", T.addDone(null, "2026-12", "a1", { n: "Fictional report", m: 15, e: 0, at: t1 - 5 * H }));   // an earlier completion
  NOW += 10 * MIN; await untick("a1");
  assert.equal(copies(T.doneKey("a1", t1 + 3 * MIN))[0].x, 1);
  assert.equal(copies(T.doneKey("a1", t1 - 5 * H))[0].x, undefined);
  assert.equal(fold().live.carry.a1?.[0], 25);
});

// ---------- 4: recovery finishes stopped work too, at the original tick ----------
await ok("r2/4: work stopped, then ticked; crash before the month save; reload finishes it as of the tick (30 min, the tick's key)", async () => {
  world();
  await timed("a1", 30, true); NOW += 15 * MIN;
  tick("a1"); const t1 = NOW;
  crashAt("month"); await M.clockFinish("a1", undefined, true);
  assert.equal(finishes("a1").length, 0);
  NOW += 3 * H; await reload();
  assert.deepEqual(copies(T.doneKey("a1", t1)).map((c: { m: number }) => c.m), [30], "the original finish time, the exact minutes");
  assert.equal(fold().live.run.a1, undefined);
  await reload();
  assert.deepEqual(finishes("a1").map((d: { m: number }) => d.m), [30]);
});

await ok("r2/4: the same key for stopped and open work, and for an explicit catch up of either", async () => {
  world([docOf("b2", "todo", todo("Fictional open"))]);
  await timed("a1", 30, true); await timed("b2", 20);
  tick("a1"); tick("b2"); const t1 = NOW;
  crashAt("month"); await M.clockFinish("a1", undefined, true);
  crashAt("month"); await M.clockFinish("b2", undefined, true);
  NOW += 5 * MIN; FX.beforePut = null;
  await M.clockFinish("a1", t1); await M.clockFinish("b2", t1);
  assert.deepEqual(copies(T.doneKey("a1", t1)).map((c: { m: number }) => c.m), [30]);
  assert.deepEqual(copies(T.doneKey("b2", t1)).map((c: { m: number }) => c.m), [20]);
});

await ok("r2/4: a carry alone (an untick, then a tick never timed): crash before the month; reload finishes it with the carry", async () => {
  world();
  await timed("a1", 30); tick("a1"); await M.clockFinish("a1", undefined, true);
  NOW += MIN; await untick("a1");
  NOW += MIN; tick("a1"); const t2 = NOW;
  crashAt("month"); await M.clockFinish("a1", undefined, true);
  NOW += 5 * MIN; await reload();
  assert.deepEqual(copies(T.doneKey("a1", t2)).map((c: { m: number }) => c.m), [30]);
  assert.deepEqual(finishes("a1").map((d: { m: number }) => d.m), [30]);
});

await ok("r2/4 outage per step: crash after the month save (before the live clear): reload consumes it once, exact minutes", async () => {
  world();
  await timed("a1", 30, true); tick("a1"); const t1 = NOW;
  crashAt("live"); await M.clockFinish("a1", undefined, true);
  assert.deepEqual(copies(T.doneKey("a1", t1)).map((c: { m: number }) => c.m), [30]);
  NOW += 5 * MIN; await reload(); await reload();
  assert.deepEqual(finishes("a1").map((d: { m: number }) => d.m), [30]);
  assert.equal((fold().live.end.a1 ?? 0) >= t1, true);
});

await ok("r2/4 outage per step: crash after the live clear (at the suggestions' run): reload changes nothing, exact minutes", async () => {
  reset();
  open([settingsDoc(), docOf("a1", "todo", todo("Fictional report"))]);
  await timed("a1", 30, true); tick("a1"); const t1 = NOW;
  crashAt("runs"); await M.clockFinish("a1", undefined, true);
  NOW += 5 * MIN; await reload(); await reload();
  assert.deepEqual(copies(T.doneKey("a1", t1)).map((c: { m: number }) => c.m), [30]);
  assert.equal(fold().live.run.a1, undefined);
  assert.equal((fold().live.end.a1 ?? 0), t1);
});

// ---------- 5: a finish consumes only what it counted; late and later work stays (through the real live merge) ----------
const otherDevice = (sp: [number, number][], extra: Record<string, unknown> = {}) => ({ t: "live", v: 1, at: NOW, run: { a1: { n: "Fictional report", sp } }, end: {}, carry: {}, pomo: {}, ...extra });
await ok("r2/5: another device's stopped interval reaching this one DURING the month save is counted in that finish (30 + 10)", async () => {
  world();
  const early: [number, number] = [NOW - 60 * MIN, NOW - 50 * MIN];
  await timed("a1", 30); tick("a1"); const t1 = NOW;
  let landed = false;
  FX.beforePut = (_k: string, data: { t?: string }) => { if (!landed && data?.t === "month") { landed = true; queueMicrotask(() => land(liveId, "ttime", otherDevice([early]))); } };
  await M.clockFinish("a1", undefined, true); await settle();
  assert.deepEqual(copies(T.doneKey("a1", t1)).map((c: { m: number }) => c.m), [40]);
  assert.equal(fold().live.run.a1, undefined, "nothing left over");
});

await ok("r2/5: the same interval reaching this one AFTER the finish (a 1.90-shaped copy: no mark, no ledger) is kept by the merge and added to that finish", async () => {
  world();
  const early: [number, number] = [NOW - 60 * MIN, NOW - 50 * MIN];
  await timed("a1", 30); tick("a1"); const t1 = NOW;
  await M.clockFinish("a1", undefined, true);
  const runningStart = t1 - 30 * MIN;
  land(liveId, "ttime", otherDevice([early, [runningStart, 0]]));   // the 1.90 device still had the running span too
  assert.deepEqual(T.lateSpans(fold().live, "a1"), [early], "kept under the mark, as a late span (the counted span is not)");
  NOW += MIN; await M.recoverTime(); await settle();
  assert.deepEqual(copies(T.doneKey("a1", t1)).map((c: { m: number }) => c.m), [40]);
  assert.equal(fold().live.run.a1, undefined);
  await reload();
  assert.deepEqual(finishes("a1").map((d: { m: number }) => d.m), [40], "added once");
});

await ok("r2/5 outage per step: the late interval's month save done, crash before the live clear: reload adds nothing twice", async () => {
  world();
  const early: [number, number] = [NOW - 60 * MIN, NOW - 50 * MIN];
  await timed("a1", 30); tick("a1"); const t1 = NOW;
  await M.clockFinish("a1", undefined, true);
  land(liveId, "ttime", otherDevice([early]));
  crashAt("live"); await M.recoverTime(); await settle();
  assert.deepEqual(copies(T.doneKey("a1", t1)).map((c: { m: number }) => c.m), [40]);
  await reload(); await reload();
  assert.deepEqual(finishes("a1").map((d: { m: number }) => d.m), [40]);
  assert.equal(fold().live.run.a1, undefined);
});

await ok("r2/5: a newer occurrence's work reaching this one during the month save is kept, never counted in or cleared by that finish", async () => {
  world();
  await timed("a1", 30); tick("a1"); const t1 = NOW;
  const newer: [number, number] = [t1 + 2 * H, t1 + 2 * H + 25 * MIN];
  let landed = false;
  FX.beforePut = (_k: string, data: { t?: string }) => { if (!landed && data?.t === "month") { landed = true; queueMicrotask(() => land(liveId, "ttime", otherDevice([newer]))); } };
  await M.clockFinish("a1", undefined, true); await settle();
  assert.deepEqual(copies(T.doneKey("a1", t1)).map((c: { m: number }) => c.m), [30]);
  assert.deepEqual(fold().live.run.a1?.sp, [newer], "the newer occurrence's work stays");
  // It counts for that occurrence's own tick.
  NOW = t1 + 3 * H; setTodo("a1", { done: false, doneAt: null }); tick("a1"); const t2 = NOW;
  await M.clockFinish("a1", undefined, true);
  assert.deepEqual(copies(T.doneKey("a1", t2)).map((c: { m: number }) => c.m), [25]);
});

await ok("r2/5: a ledger-less (1.90) live copy merging over a finish never brings back spans that finish counted", async () => {
  world();
  await timed("a1", 30); tick("a1"); const t1 = NOW;
  await M.clockFinish("a1", undefined, true);
  land(liveId, "ttime", otherDevice([[t1 - 30 * MIN, t1]], { end: { a1: t1 } }));   // a 1.90 device after the same finish
  NOW += MIN; await M.recoverTime(); await settle();
  assert.deepEqual(finishes("a1").map((d: { m: number }) => d.m), [30]);
  assert.equal(fold().live.run.a1, undefined);
});

// ---------- 6: one completion, one month ----------
await ok("r2/6: a month edge between zones: the finish saved in December (UTC), the live clear failed, the zone changed: the catch up stays in December, counted once", async () => {
  reset();
  NOW = RealDate.parse("2026-12-31T22:30:00Z");
  open([settingsDoc({ intel: { on: false } }), docOf("a1", "todo", todo("Fictional report"))]);
  await timed("a1", 30); tick("a1"); const t1 = NOW;
  crashAt("live"); await M.clockFinish("a1", undefined, true);
  assert.deepEqual(copies(T.doneKey("a1", t1)).map((c: { mo: string }) => c.mo), ["2026-12"]);
  land("settings-1", "settings", { ...(snapDocs().get("settings-1")!.data as object), tmHomeTz: "Asia/Dubai" });   // now January there
  NOW += 5 * MIN; await reload();
  assert.deepEqual(copies(T.doneKey("a1", t1)).map((c: { mo: string }) => c.mo), ["2026-12"], "never a second month");
  assert.deepEqual(finishes("a1").map((d: { m: number }) => d.m), [30]);
});

await ok("r2/6: another device's copy of the same finish in January (its own zone): every reader counts it once; the untick takes back both", async () => {
  reset();
  NOW = RealDate.parse("2026-12-31T22:30:00Z");
  open([settingsDoc(), docOf("a1", "todo", todo("Fictional report"))]);
  await timed("a1", 30); tick("a1"); const t1 = NOW;
  await M.clockFinish("a1", undefined, true);
  const key = T.doneKey("a1", t1);
  land(T.teRecId(A, "2027-01"), "ttime", T.addDone(null, "2027-01", "a1", { n: "Fictional report", m: 30, e: 0, at: t1 }));
  const runs0 = R.foldRuns(ttime()); const run = [...runs0.values()][0].rec.r[R.runKey("a1", t1)];
  land(T.teRecId(A, "runs-2027-01"), "ttime", { ...R.emptyRuns("2027-01", NOW), r: { [R.runKey("a1", t1)]: run } });
  assert.equal(copies(key).length, 2);
  assert.deepEqual(finishes("a1").map((d: { m: number }) => d.m), [30], "Time spent counts it once");
  const view = { status: "unlocked", role: "owner", userId: A, docs: snapDocs(), st: M.settingsData(FX.snap) };
  assert.equal(M.F.histOf(view, NOW, "UTC", "main").runs.filter((r: { id: string }) => r.id === "a1").length, 1, "the suggestions count it once");
  NOW += MIN; await untick("a1");
  assert.deepEqual(copies(key).map((c: { x?: 1 }) => c.x), [1, 1], "both copies taken back");
  assert.equal(fold().live.carry.a1?.[0], 30, "one carry");
});

// ---------- 7: a copy under another id is never removed after it changed ----------
await ok("r2/7: another device's finish merged into a month copy under another id during the fixed id's put: that copy is kept", async () => {
  world([docOf("b2", "todo", todo("Fictional b")), docOf("c3", "todo", todo("Fictional c")),
    docOf("alt-12", "ttime", T.addDone(null, "2026-12", "b2", { n: "Fictional b", m: 12, e: 0, at: T0 - H }))]);
  await timed("a1", 30); tick("a1"); const t1 = NOW;
  let landed = false;
  FX.beforePut = (_k: string, data: { t?: string }) => { if (!landed && data?.t === "month") { landed = true; queueMicrotask(() => land("alt-12", "ttime", T.addDone(null, "2026-12", "c3", { n: "Fictional c", m: 7, e: 0, at: T0 - 30 * MIN }))); } };
  await M.clockFinish("a1", undefined, true); await settle();
  assert.ok(snapDocs().has("alt-12"), "the changed copy is kept");
  assert.deepEqual(finishes("b2").map((d: { m: number }) => d.m), [12]);
  assert.deepEqual(finishes("c3").map((d: { m: number }) => d.m), [7], "the finish that reached it is not lost");
  assert.deepEqual(copies(T.doneKey("a1", t1)).map((c: { m: number }) => c.m), [30]);
  // The next write folds it in, and then (unchanged) it goes.
  await timed("b2", 3); tick("b2"); await M.clockFinish("b2", undefined, true);
  assert.equal(snapDocs().has("alt-12"), false);
  assert.deepEqual(finishes("c3").map((d: { m: number }) => d.m), [7]);
});

await ok("r2/7: the suggestions' runs: a copy under another id that changed during the fixed id's put is kept", async () => {
  reset();
  const other = { id: "z9", n: "Old", s: T0 - 2 * H, f: T0 - H, m: 60, sp: [[T0 - 2 * H, T0 - H]], by: "t", tk: "t", d: "2026-12-10", wd: 4, pg: "main" };
  const late = { ...other, id: "y8", s: T0 - 50 * MIN, f: T0 - 40 * MIN, m: 10, sp: [[T0 - 50 * MIN, T0 - 40 * MIN]] };
  open([settingsDoc(), docOf("a1", "todo", todo("Fictional report")), docOf("alt-runs", "ttime", { ...R.emptyRuns("2026-12", T0 - H), r: { [R.runKey("z9", other.f)]: other } })]);
  await timed("a1", 30); tick("a1");
  let landed = false;
  FX.beforePut = (_k: string, data: { t?: string }) => { if (!landed && data?.t === "runs") { landed = true; queueMicrotask(() => land("alt-runs", "ttime", { ...R.emptyRuns("2026-12", NOW), r: { [R.runKey("y8", late.f)]: late } })); } };
  await M.clockFinish("a1", undefined, true); await settle();
  assert.ok(snapDocs().has("alt-runs"));
  const ids = R.allRuns([...R.foldRuns(ttime()).values()].map((x: { rec: unknown }) => x.rec)).runs.map((r: { id: string }) => r.id).sort();
  assert.deepEqual(ids, ["a1", "y8", "z9"]);
});

console.log(`\n${n} passed`);
process.exit(0);
