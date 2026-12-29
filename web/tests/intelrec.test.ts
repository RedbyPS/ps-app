// Master Intelligence, the recorder (core/intelrec.ts, Master 1.91): the setting (off by default), who started a span, a run built at the
// tick (overlap, schedule, carry, catch up, Pomodoro), untick, two devices merging, the 120 day bound, Pomodoro breaks with their set
// length, older builds never reading or stripping the new record, and nothing recorded while the setting is off. Synthetic data only.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import * as R from "../src/core/intelrec.ts";
import { DEFAULT_SETTINGS, type Settings } from "../src/core/model.ts";
import { mergeSettings, settingsWrite } from "../src/core/cardsync.ts";
import { carrySettings } from "../src/core/keepunknown.ts";
import { addPomo, cleanLive, cleanTMonth, emptyLive, foldTime, mergeLive, startClock, stopClock, carryBack, type TLive } from "../src/core/timeest.ts";

let n = 0;
const ok = (name: string, fn: () => void) => { fn(); n++; console.log("ok -", name); };
const MIN = 60_000, DAY = 86_400_000;
const T0 = Date.parse("2026-12-01T09:00:00Z");
const at = (m: number) => T0 + m * MIN;
const TZ = "UTC";
const base = { tap: true, catchup: false, scheduled: false, recorded: [] as [number, number][], tz: TZ, page: "main" };

function timed(id: string, from: number, to: number, by?: "t" | "a" | "r", l: TLive = emptyLive()): TLive {
  return stopClock(startClock(l, id, `Task ${id}`, from, by)!, id, to)!;
}

ok("the setting: on by default (missing, null, empty or odd), only a saved Off is off", () => {
  for (const v of [undefined, null, {}, { on: null }, { on: "no" }, { on: 0 }, "junk", { on: true }]) assert.equal(R.intelPrefs(v).on, true, JSON.stringify(v));
  assert.equal(R.intelPrefs({ on: false }).on, false);
});

ok("new and existing accounts: missing or null records (with Time spent on), an explicit Off never, an explicit On does", () => {
  assert.equal(R.recorderOn({}), true);                                  // a new account: no settings for either yet
  assert.equal(R.recorderOn({ intel: undefined, timeEst: { est: true } }), true);   // an existing account from before 1.91
  assert.equal(R.recorderOn({ intel: null }), true);
  assert.equal(R.recorderOn({ intel: { on: false } }), false);
  assert.equal(R.recorderOn({ intel: { on: true } }), true);
});

ok("the Time spent switch both ways: off records nothing whatever this setting says, and this setting never changes it", () => {
  for (const intel of [undefined, null, { on: true }, { on: false }]) {
    assert.equal(R.recorderOn({ intel, timeEst: { track: false } }), false);
    assert.equal(R.recorderOn({ intel, timeEst: { track: true } }), intel?.on !== false);
  }
  // The row's switch saves only { intel } (views/SettingsGroups.tsx), never timeEst.
  const row = readFileSync(new URL("../src/views/SettingsGroups.tsx", import.meta.url), "utf8");
  assert.match(row, /set=\{\(next\) => save\(\{ intel: \{ on: next \} \}\)\}/);
  assert.match(row, /on=\{on && track\} ready=\{v\.status === "unlocked" && track\}/);
});

ok("mixed sync with an older app that does not know the setting: its saves and merges never drop a saved Off (or On)", () => {
  // The same settings write and merge every Master since 1.68 and 1.71 uses (core/cardsync.ts, core/keepunknown.ts).
  for (const saved of [{ on: false }, { on: true }]) {
    const stored = { ...DEFAULT_SETTINGS, theme: "dark", intel: saved } as unknown as Settings;
    // An older app changes something else: the record it writes keeps the stored key as it was.
    const w = settingsWrite(stored, carrySettings(stored, { theme: "light" } as Partial<Settings>), DEFAULT_SETTINGS, true);
    assert.deepEqual((w.data as unknown as { intel: unknown }).intel, saved);
    assert.deepEqual(w.changed, ["theme"]);
    // Two devices at once: the older app's copy (no intel key at all, it changed theme) merged with ours, both ways round.
    const older = { ...DEFAULT_SETTINGS, theme: "light" } as unknown as Settings;
    const ours = { ...DEFAULT_SETTINGS, theme: "dark", intel: saved } as unknown as Settings;
    assert.deepEqual((mergeSettings(older, ours, new Set(["theme"]), stored as unknown as Record<string, unknown>) as unknown as { intel: unknown }).intel, saved);
    // Ours turned it Off while the older app's copy (no key) was the server's: our change stands.
    assert.deepEqual((mergeSettings(ours, older, new Set(["intel"]), {} as Record<string, unknown>) as unknown as { intel: unknown }).intel, saved);
  }
});

ok("who started a span: kept only when given, survives clean and merge, an older record reads exactly as before", () => {
  const plain = startClock(emptyLive(), "a1", "Write", at(0))!;
  assert.equal(plain.run.a1.by, undefined);
  assert.deepEqual(cleanLive(JSON.parse(JSON.stringify(plain))), plain);
  const l = startClock(emptyLive(), "a1", "Write", at(0), "t")!;
  assert.deepEqual(l.run.a1.by, { [R.byKey(at(0))]: "t" });
  assert.deepEqual(cleanLive(JSON.parse(JSON.stringify(l))).run.a1.by, l.run.a1.by);
  // An older build's copy (no by) merged with ours keeps ours.
  const old = cleanLive(JSON.parse(JSON.stringify(l)));
  delete old.run.a1.by;
  assert.deepEqual(mergeLive(old, l).run.a1.by, l.run.a1.by);
  // An odd value is dropped, a key for a span that is not there is dropped.
  const odd = JSON.parse(JSON.stringify(l));
  odd.run.a1.by = { [R.byKey(at(0))]: "x", zz: "t" };
  assert.equal(cleanLive(odd).run.a1.by, undefined);
});

ok("a run: one clicked span, ticked by a click, no overlap", () => {
  const l = timed("a1", at(0), at(30), "t");
  const r = R.buildRun({ ...base, id: "a1", title: "Write the report", live: l, f: at(30), minutes: 30 })!;
  assert.equal(r.by, "t"); assert.equal(r.tk, "t"); assert.equal(r.o, undefined); assert.equal(r.sc, undefined);
  assert.deepEqual(r.sp, [[at(0), at(30)]]);
  assert.equal(r.s, at(0)); assert.equal(r.m, 30); assert.equal(r.d, "2026-12-01"); assert.equal(r.wd, 2);
  assert.equal(r.pg, "main");
});

ok("who started it: the Task API, a routine, unknown, or a mix is never a click", () => {
  for (const by of ["a", "r", undefined] as const) {
    const r = R.buildRun({ ...base, id: "a1", title: "t", live: timed("a1", at(0), at(30), by), f: at(30), minutes: 30 })!;
    assert.equal(r.by, by ?? "u");
  }
  const mix = timed("a1", at(40), at(50), "a", timed("a1", at(0), at(30), "t"));
  assert.equal(R.buildRun({ ...base, id: "a1", title: "t", live: mix, f: at(50), minutes: 40 })!.by, "a");
});

ok("overlap: another task's clock, a Pomodoro shared with another task, or a run already recorded", () => {
  const both = timed("b2", at(10), at(20), "t", timed("a1", at(0), at(30), "t"));
  assert.equal(R.buildRun({ ...base, id: "a1", title: "t", live: both, f: at(30), minutes: 30 })!.o, 1);
  // Touching is not overlapping.
  const after = timed("b2", at(30), at(40), "t", timed("a1", at(0), at(30), "t"));
  assert.equal(R.buildRun({ ...base, id: "a1", title: "t", live: after, f: at(30), minutes: 30 })!.o, undefined);
  const pomo = addPomo(timed("a1", at(0), at(30), "t"), ["wabc", [at(5), at(25), 0, ["a1", "b2"]]], at(30));
  assert.equal(R.buildRun({ ...base, id: "a1", title: "t", live: pomo, f: at(30), minutes: 30 })!.o, 1);
  const rec = R.buildRun({ ...base, id: "a1", title: "t", live: timed("a1", at(0), at(30), "t"), f: at(30), minutes: 30, recorded: [[at(29), at(31)]] })!;
  assert.equal(rec.o, 1);
});

ok("flags: schedule, carried minutes, a caught up tick, a tick that was not a click, Pomodoro work", () => {
  assert.equal(R.hasSchedule({ due: "2026-12-01" }), false);
  assert.equal(R.hasSchedule({ due: "2026-12-01T15:00" }), true);
  assert.equal(R.hasSchedule({ deadline: { date: "2026-12-01" } }), true);
  assert.equal(R.hasSchedule({ doOn: "2026-12-01" }), true);
  assert.equal(R.hasSchedule({ sentTo: "2026-12-01" }), true);
  assert.equal(R.hasSchedule({}), false);
  const l = carryBack(timed("a1", at(0), at(30), "t"), "a1", 12, at(1));
  const r = R.buildRun({ ...base, id: "a1", title: "t", live: l, f: at(30), minutes: 42, tap: false, catchup: true, scheduled: true })!;
  assert.equal(r.c, 1); assert.equal(r.cu, 1); assert.equal(r.sc, 1); assert.equal(r.tk, "o");
  const p = addPomo(timed("a1", at(0), at(30), "t"), ["wabc", [at(5), at(25), 0, ["a1"]]], at(30));
  const rp = R.buildRun({ ...base, id: "a1", title: "t", live: p, f: at(30), minutes: 30 })!;
  assert.equal(rp.pm, 1); assert.equal(rp.o, undefined);
});

ok("nothing timed: no run", () => {
  assert.equal(R.buildRun({ ...base, id: "a1", title: "t", live: emptyLive(), f: at(30), minutes: 0 }), null);
});

ok("untick (r1, review 2): exactly the finish Time spent took back is marked, by its key; never another run of the task", () => {
  const r = R.buildRun({ ...base, id: "a1", title: "t", live: timed("a1", at(0), at(30), "t"), f: at(30), minutes: 30 })!;
  const m = R.addRun(null, "2026-12", r, at(31));
  const u = R.undoRun([m], R.runKey("a1", at(30)), at(40))!;
  assert.equal(u.mo, "2026-12");
  assert.equal(Object.values(u.rec.r)[0].x, 1);
  // A later finish of a1 with no run (a recorder failure): its key marks nothing, the earlier valid run stays.
  assert.equal(R.undoRun([m], R.runKey("a1", at(50)), at(55)), null);
  assert.equal(R.undoRun([m], R.runKey("zz", at(30)), at(40)), null);
  assert.equal(R.undoRun([u.rec], R.runKey("a1", at(30)), at(41)), null);   // already marked: no change
});

ok("two devices: every run and break from both, an untick on either wins, merging with itself changes nothing", () => {
  const r1 = R.buildRun({ ...base, id: "a1", title: "t", live: timed("a1", at(0), at(30), "t"), f: at(30), minutes: 30 })!;
  const r2 = R.buildRun({ ...base, id: "b2", title: "u", live: timed("b2", at(40), at(60), "t"), f: at(60), minutes: 20 })!;
  const a = R.addRun(null, "2026-12", r1, at(61)), b = R.addRun(null, "2026-12", r2, at(61));
  const ab = R.mergeRuns(a, b);
  assert.equal(Object.keys(ab.r).length, 2);
  assert.deepEqual(R.mergeRuns(ab, ab), ab);
  const ux = R.undoRun([a], R.runKey("a1", at(30)), at(62))!.rec;
  assert.equal(R.mergeRuns(ab, ux).r[R.runKey("a1", at(30))].x, 1);
  assert.equal(R.mergeRuns(ux, ab).r[R.runKey("a1", at(30))].x, 1);
});

ok("the bound: runs and breaks past 120 days are pruned at each write, whole months past it go", () => {
  const now = T0 + 200 * DAY;
  const old = R.buildRun({ ...base, id: "a1", title: "t", live: timed("a1", at(0), at(30), "t"), f: at(30), minutes: 30 })!;
  const edge = now - R.INTEL_KEEP_DAYS * DAY;
  const keep = { ...old, id: "k1", f: edge, s: edge - 30 * MIN, sp: [[edge - 30 * MIN, edge]] as [number, number][] };
  const drop = { ...old, id: "d1", f: edge - 1, s: edge - 31 * MIN, sp: [[edge - 31 * MIN, edge - 1]] as [number, number][] };
  const m: R.TRuns = { ...R.emptyRuns("2027-02"), r: { [R.runKey("k1", keep.f)]: keep, [R.runKey("d1", drop.f)]: drop }, b: { s1: { s: edge - 10 * MIN, e: edge - 1, len: 5, ph: "short" }, s2: { s: edge, e: edge + 5 * MIN, len: 5, ph: "short" } } };
  const p = R.pruneRuns(m, now);
  assert.deepEqual(Object.values(p.r).map((r) => r.id), ["k1"]);
  assert.deepEqual(Object.keys(p.b), ["s2"]);
  assert.equal(R.isEmptyRuns(R.pruneRuns(m, now + DAY)), true);
  // addRun prunes too.
  assert.equal(Object.keys(R.addRun(m, "2027-02", { ...keep, id: "n1", f: now, s: now - MIN, sp: [[now - MIN, now]] }, now).r).length, 2);
  assert.equal(R.monthGone("2026-01", Date.parse("2026-06-15T00:00:00Z")), true);
  assert.equal(R.monthGone("2026-03", Date.parse("2026-06-15T00:00:00Z")), false);
});

ok("Pomodoro breaks: a running short or long break that ended, with its set length; work, paused, waiting or under a minute is none", () => {
  const sId = "s" + at(0).toString(36), lId = "l" + at(0).toString(36);
  const run = (id: string, phase: string, extra: object = {}) => ({ id, phase, endsAt: at(20), left: null, wait: false, ...extra });
  assert.deepEqual(R.breakFrom(run(sId, "short"), null, at(20), { short: 20, long: 30 }), [sId, { s: at(0), e: at(20), len: 20, ph: "short" }]);
  assert.deepEqual(R.breakFrom(run(lId, "long"), { id: "wnext", left: null }, at(25), { short: 5, long: 30 }), [lId, { s: at(0), e: at(20), len: 30, ph: "long" }]);
  assert.equal(R.breakFrom(run("w" + at(0).toString(36), "work"), null, at(20), { short: 5, long: 15 }), null);
  assert.equal(R.breakFrom(run(sId, "short", { left: 5000 }), null, at(20), { short: 5, long: 15 }), null);
  assert.equal(R.breakFrom(run(sId, "short", { wait: true }), null, at(20), { short: 5, long: 15 }), null);
  assert.equal(R.breakFrom(run(sId, "short"), { id: sId, left: null }, at(10), { short: 5, long: 15 }), null);   // still running
  assert.equal(R.breakFrom(run(sId, "short", { endsAt: at(0) + 30_000 }), null, at(1), { short: 5, long: 15 }), null);
  const m = R.addBreak(null, "2026-12", [sId, { s: at(0), e: at(20), len: 20, ph: "short" }], at(21));
  assert.equal(R.cleanRuns(JSON.parse(JSON.stringify(m)))!.b[sId].len, 20);
});

ok("older builds: the runs record is not a month or a live record, so they skip it and never rewrite it", () => {
  const r = R.buildRun({ ...base, id: "a1", title: "t", live: timed("a1", at(0), at(30), "t"), f: at(30), minutes: 30 })!;
  const m = R.addRun(null, "2026-12", r, at(31));
  assert.equal(cleanTMonth(m), null);
  const f = foldTime([{ id: "x", data: m }]);
  assert.equal(f.months.size, 0); assert.deepEqual(f.liveIds, []);
  assert.equal(R.cleanRuns({ t: "month", mo: "2026-12" }), null);
  assert.equal(R.foldRuns([{ id: "x", data: m }, { id: "y", data: { t: "live" } }]).size, 1);
});

ok("off means off: every recorder write in the page code goes through a capture taken while the setting is on", () => {
  const src = readFileSync(new URL("../src/core/timesave.ts", import.meta.url), "utf8");
  // No direct reads or writes of the runs records: only core/intelsave.ts (capture, isCurrent, bound puts and removes).
  assert.doesNotMatch(src, /docs\(R\.INTEL_KIND/);
  assert.doesNotMatch(src, /put\(R\.INTEL_KIND/);
  // The starter is kept only with a capture that is still current.
  assert.match(src, /const cap = by \? IS\.capture\(intelDeps\) : null;/);
  assert.match(src, /tag && cap && IS\.isCurrent\(intelDeps, cap\) \? tag : undefined/);
  // Finish, untick and break: a capture before any wait, the recorder only with it, after Time Spent's own write.
  assert.equal((src.match(/const tickCap = IS\.capture\(intelDeps\);/g) || []).length, 2);
  assert.equal((src.match(/const cap = tickCap && IS\.isCurrent\(intelDeps, tickCap\) \? tickCap : null;/g) || []).length, 2);
  // Master 1.91 r3: Pomodoro breaks, and the correction of a recalculated finish's run (settleFin), each under a fresh capture.
  assert.equal((src.match(/const cap = IS\.capture\(intelDeps\);/g) || []).length, 2);
  assert.match(src, /if \(cap && after\) await IS\.correctRun\(intelDeps, cap, key, after\.d\.m\)/);
  assert.match(src, /cap \? \(\) => recordConsumed\(cap, consumed, /);
  assert.match(src, /return IS\.recordRun\(intelDeps, cap, \{ id: i\.id, title: i\.title, live: c\.live, f: i\.f, minutes: c\.minutes,/);
  assert.match(src, /cap \? async \(\) => \{ for \(const k of keys\) await IS\.undoRunSaved\(intelDeps, cap, k\); \} : null/);
  assert.match(src, /if \(!cap\) return;\n  const s0 = vaultStore\.get\(\);\n  const brk = R\.breakFrom/);
  assert.match(src, /return trackOn\(s\) && R\.recorderOn\(settingsData\(s\)\);/);
  assert.match(src, /enabled: \(s\) => intelOn\(s as Snapshot\)/);
});

console.log(`\n${n} passed`);
