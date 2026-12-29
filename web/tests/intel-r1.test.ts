// Run: node --experimental-strip-types tests/intel-r1.test.ts
// Master 1.91 Gate 2 round 1 fixes for the suggestions' records (review items 2, 5, 6, 15 and 16), on the real core/intelsave.ts,
// core/intelrec.ts, core/intelflow.ts and core/intel.ts with a fake vault (each put and remove one wait, as tests/intelsave.test.ts):
//  5. pruning reaches the boundary month (the 120 day cut through August), an emptied month is retired, and a merge with an older
//     copy never brings back what a write had pruned;
//  6. a copy of a month under another id is removed only after the fixed id holds it, and kept on no change or a failed put;
//  2. the engine leaves out a run whose finish Time spent took back (from Time spent's own month record);
// 15. two copies of the same run merge the same in either order, disqualifying evidence from either kept;
// 16. Cyrillic and Georgian names have their own keys, and the per list ambiguity check still applies. Synthetic data only.
import assert from "node:assert/strict";
import * as IS from "../src/core/intelsave.ts";
import * as R from "../src/core/intelrec.ts";
import * as F from "../src/core/intelflow.ts";
import * as I from "../src/core/intel.ts";
import { addDone, carryBack, doneKey, emptyLive, nameKey, startClock, stopClock, undoDone, type TLive } from "../src/core/timeest.ts";

let n = 0;
const ok = async (name: string, fn: () => Promise<void> | void) => { await fn(); n++; console.log("ok -", name); };
const MIN = 60_000, H = 60 * MIN, DAY = 24 * H;
const NOW = Date.parse("2026-12-10T12:00:00Z");   // the window starts 2026-08-12 12:00

function fake(docs0: [string, unknown][] = [], o: { failPut?: boolean } = {}) {
  const docs = new Map<string, { id: string; kind: string; data: unknown }>(docs0.map(([id, data]) => [id, { id, kind: "ttime", data }]));
  const calls: string[] = [];
  const d: IS.SaveDeps = {
    get: () => ({ status: "unlocked", role: "owner", userId: "acct-A", docs }),
    enabled: () => true, session: () => 1,
    async put(_kind, data, opt) { calls.push(`put ${opt.id}`); await Promise.resolve(); if (o.failPut) throw new Error("Saving failed."); docs.set(opt.id, { id: opt.id, kind: "ttime", data: JSON.parse(JSON.stringify(data)) }); },
    async remove(id) { calls.push(`remove ${id}`); await Promise.resolve(); docs.delete(id); },
    recId: (account, what) => `${account}:${what}`,
    now: () => NOW,
  };
  return { d, docs, calls, c: IS.capture(d)! };
}
const runAt = (id: string, f: number, m = 20, extra: Partial<R.TRun> = {}): R.TRun => ({ id, n: `Task ${id}`, s: f - m * MIN, f, m, sp: [[f - m * MIN, f]], by: "t", tk: "t", d: new Date(f).toISOString().slice(0, 10), wd: new Date(f).getUTCDay(), pg: "main", ...extra });
const monthWith = (mo: string, at: number, runs: R.TRun[], breaks: Record<string, R.TBrk> = {}): R.TRuns => ({ ...R.emptyRuns(mo, at), r: Object.fromEntries(runs.map((r) => [R.runKey(r.id, r.f), r])), b: breaks });
const timed = (id: string, from: number, to: number, l: TLive = emptyLive()) => stopClock(startClock(l, id, `Task ${id}`, from, "t")!, id, to)!;
const decRun = (id: string) => ({ id, title: `Task ${id}`, live: timed(id, NOW - 30 * MIN, NOW), f: NOW, minutes: 30, tap: true, catchup: false, scheduled: false, page: "main", tz: "UTC", mo: "2026-12" });
const AUG5 = Date.parse("2026-08-05T10:00:00Z"), AUG20 = Date.parse("2026-08-20T10:00:00Z"), AUG3 = Date.parse("2026-08-03T10:00:00Z");
const ids = (m: unknown) => Object.values(R.cleanRuns(m)!.r).map((r) => r.id).sort();

// ---------- review 5 ----------
await ok("r1/5: a December write prunes the boundary month too: early August goes, late August stays, under the fixed id", async () => {
  const aug = monthWith("2026-08", AUG20, [runAt("e1", AUG5), runAt("k1", AUG20)], { s1: { s: AUG3, e: AUG3 + 20 * MIN, len: 20, ph: "short" } });
  const f = fake([["acct-A:runs-2026-08", aug]]);
  assert.equal(await IS.recordRun(f.d, f.c, decRun("d1")), true);
  const kept = R.cleanRuns(f.docs.get("acct-A:runs-2026-08")!.data)!;
  assert.deepEqual(Object.values(kept.r).map((r) => r.id), ["k1"]);
  assert.deepEqual(kept.b, {});
  assert.equal(kept.at, NOW, "the cut this write applied travels with the record");
  assert.deepEqual(ids(f.docs.get("acct-A:runs-2026-12")!.data), ["d1"]);
});

await ok("r1/5: a boundary month with nothing left in the window is retired, every copy of it (fixed id and another id)", async () => {
  const f = fake([["acct-A:runs-2026-08", monthWith("2026-08", AUG5, [runAt("e1", AUG5)])], ["alt-08", monthWith("2026-08", AUG5, [runAt("e2", AUG5 + H)])]]);
  assert.equal(await IS.recordRun(f.d, f.c, decRun("d1")), true);
  assert.equal(f.docs.has("acct-A:runs-2026-08"), false);
  assert.equal(f.docs.has("alt-08"), false);
  assert.ok(f.calls.indexOf("put acct-A:runs-2026-12") < f.calls.indexOf("remove alt-08"));
});

await ok("r1/5: merging copies applies the cut: an older copy never brings back expired runs or breaks, in either order (the vault merger too)", () => {
  const brk = { s: AUG3, e: AUG3 + 20 * MIN, len: 20, ph: "short" as const };
  const older = monthWith("2026-08", Date.parse("2026-08-25T00:00:00Z"), [runAt("e1", AUG5), runAt("k1", AUG20)], { s1: brk });
  const pruned = { ...R.pruneRuns(older, NOW), at: NOW };
  for (const m of [R.mergeRuns(pruned, older), R.mergeRuns(older, pruned), IS.mergeTtime(pruned, older), IS.mergeTtime(older, pruned)]) {
    assert.deepEqual(ids(m), ["k1"]);
    assert.deepEqual(R.cleanRuns(m)!.b, {});
  }
  // Two copies both inside the window keep everything (nothing is cut early).
  assert.deepEqual(ids(R.mergeRuns(monthWith("2026-12", NOW, [runAt("a", NOW - H)]), monthWith("2026-12", NOW - DAY, [runAt("b", NOW - DAY)]))), ["a", "b"]);
});

// ---------- review 6 ----------
await ok("r1/6: a finish that makes no run (carry, no spans) leaves a month stored under another id as it is", async () => {
  const alt = monthWith("2026-12", NOW - H, [runAt("z9", NOW - H)]);
  const f = fake([["alt-12", alt]]);
  const noRun = { ...decRun("a1"), live: carryBack(emptyLive(), "a1", 10, NOW - 5 * MIN) };
  assert.equal(R.buildRun({ ...noRun, recorded: [] }), null, "no run to add");
  assert.equal(await IS.recordRun(f.d, f.c, noRun), true);
  assert.deepEqual(f.calls, [], "nothing written, nothing removed");
  assert.deepEqual(ids(f.docs.get("alt-12")!.data), ["z9"], "the only copy is kept");
});

await ok("r1/6: when the fixed id's put fails, the copy under another id is kept", async () => {
  const f = fake([["alt-12", monthWith("2026-12", NOW - H, [runAt("z9", NOW - H)])]], { failPut: true });
  await assert.rejects(IS.recordRun(f.d, f.c, decRun("a1")));
  assert.deepEqual(f.calls, ["put acct-A:runs-2026-12"]);
  assert.ok(f.docs.has("alt-12"));
});

await ok("r1/6: with a change, the other id goes only after the fixed id holds all of it", async () => {
  const f = fake([["alt-12", monthWith("2026-12", NOW - H, [runAt("z9", NOW - H)])]]);
  assert.equal(await IS.recordRun(f.d, f.c, decRun("a1")), true);
  assert.deepEqual(f.calls, ["put acct-A:runs-2026-12", "remove alt-12"]);
  assert.deepEqual(ids(f.docs.get("acct-A:runs-2026-12")!.data), ["a1", "z9"]);
});

// ---------- review 2 (the engine's read) ----------
const D0 = Date.parse("2026-11-02T00:00:00Z");
const hrun = (title: string, id: string, day: number, h: number, m: number): R.TRun => { const s = D0 + day * DAY + h * H, f = s + m * MIN, d = new Date(D0 + day * DAY); return { id, n: title, s, f, m, sp: [[s, f]], by: "t", tk: "t", d: d.toISOString().slice(0, 10), wd: d.getUTCDay(), pg: "main" }; };
function history(): R.TRuns {
  const m = R.emptyRuns("2026-11");
  for (let i = 0; i < 5; i++) { const a = hrun("Emails", "ta", i, 9, 30), b = hrun("Outreach", "tb", i, 9.5 + 5 / 60, 25); m.r[R.runKey("ta", a.f)] = a; m.r[R.runKey("tb", b.f)] = b; }
  for (let i = 5; i < 10; i++) { const b = hrun("Outreach", "tb", i, 14, 45); m.r[R.runKey("tb", b.f)] = b; }
  return m;
}
const view = (extra: [string, unknown][] = []): F.FlowView => {
  const docs = new Map<string, { id: string; kind: string; data: unknown }>([["ta", { id: "ta", kind: "todo", data: { title: "Emails", type: "daily", done: false, order: 0 } }],
    ["tb", { id: "tb", kind: "todo", data: { title: "Outreach", type: "daily", done: false, order: 0 } }], ["runs0", { id: "runs0", kind: "ttime", data: history() }]]);
  for (const [id, data] of extra) docs.set(id, { id, kind: "ttime", data });
  return { status: "unlocked", role: "owner", userId: "acct-A", docs, st: {} };
};
await ok("r1/2: a run whose finish Time spent took back (a 1.90 device, or with the setting off) is left out by the engine", () => {
  assert.equal(F.suggestFor(view(), { kind: "work", id: "tb" }, NOW, "UTC")?.found.kind, "before");
  const b0 = hrun("Outreach", "tb", 0, 9.5 + 5 / 60, 25);
  const tsMonth = undoDone(addDone(null, "2026-11", "tb", { n: "Outreach", m: 25, e: 0, at: b0.f }), doneKey("tb", b0.f), NOW);
  assert.equal(doneKey("tb", b0.f), R.runKey("tb", b0.f), "Time spent's finish key is the run's key");
  const v = view([["ts-2026-11", tsMonth]]);
  assert.equal(F.histOf(v, NOW, "UTC", "main").runs.find((r) => r.f === b0.f)!.x, 1);
  assert.equal(F.suggestFor(v, { kind: "work", id: "tb" }, NOW, "UTC"), null, "4 runs left in the group: no claim");
  // A finish Time spent still counts leaves its run in.
  const kept = addDone(null, "2026-11", "tb", { n: "Outreach", m: 25, e: 0, at: b0.f });
  assert.equal(F.suggestFor(view([["ts-2026-11", kept]]), { kind: "work", id: "tb" }, NOW, "UTC")?.found.kind, "before");
});

// ---------- review 15 ----------
await ok("r1/15: two copies of the same run merge the same in either order; disqualifying evidence from either copy is kept", () => {
  const f = NOW - H;
  const direct = runAt("a1", f, 30), catchup = runAt("a1", f, 28, { sp: [[f - 28 * MIN, f]], s: f - 28 * MIN, by: "u", tk: "o", cu: 1, o: 1 });
  const m1 = monthWith("2026-12", NOW, [direct]), m2 = monthWith("2026-12", NOW, [catchup]);
  const x = R.mergeRuns(m1, m2), y = R.mergeRuns(m2, m1);
  assert.deepEqual(x, y);
  const r = x.r[R.runKey("a1", f)];
  assert.equal(r.tk, "o"); assert.equal(r.by, "u"); assert.equal(r.cu, 1); assert.equal(r.o, 1);
  assert.equal(I.comparable(r, NOW), false);
  assert.deepEqual(R.mergeRuns(m1, m1), R.cleanRuns(m1));
  // An untick on either copy still wins.
  const u = monthWith("2026-12", NOW, [{ ...direct, x: 1 }]);
  assert.equal(R.mergeRuns(m2, u).r[R.runKey("a1", f)].x, 1);
  assert.equal(R.mergeRuns(u, m2).r[R.runKey("a1", f)].x, 1);
});

// ---------- review 16 ----------
await ok("r1/16: Cyrillic and Georgian names have their own keys (never empty, never only a digit); ASCII keys are unchanged", () => {
  assert.notEqual(I.keyOfTitle("Письмо 1"), I.keyOfTitle("Тренировка 1"));
  assert.notEqual(I.keyOfTitle("ვარჯიში"), "");
  assert.notEqual(I.keyOfTitle("Отчёт"), "");
  for (const t of ["Write the reports", "Emails", "Call 2 suppliers"]) assert.equal(I.keyOfTitle(t), nameKey(t));
  const r = { ...runAt("g1", NOW - H, 30), n: "ვარჯიში" };
  assert.equal(I.comparable(r, NOW), true, "a Georgian-named run is comparable");
});
await ok("r1/16: the per list ambiguity check still applies to non-Latin names", () => {
  const docs = new Map<string, { id: string; kind: string; data: unknown }>([
    ["c1", { id: "c1", kind: "todo", data: { title: "Письмо", type: "daily", done: false, order: 0 } }],
    ["c2", { id: "c2", kind: "todo", data: { title: "письмо", type: "daily", done: false, order: 0 } }],
    ["c3", { id: "c3", kind: "todo", data: { title: "Отчёт", type: "daily", done: false, order: 0 } }]]);
  const v: F.FlowView = { status: "unlocked", role: "owner", userId: "acct-A", docs, st: {} };
  const page = F.pageOfIn({}, docs.get("c1")!.data as never);
  const amb = F.ambiguousOn(v, page);
  assert.ok(amb.has(I.keyOfTitle("Письмо")));
  assert.equal(amb.has(I.keyOfTitle("Отчёт")), false);
});

console.log(`\n${n} passed`);
