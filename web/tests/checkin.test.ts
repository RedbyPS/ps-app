// Run: node --experimental-strip-types tests/checkin.test.ts
// Master 1.87 progress check-in history (src/core/checkin.ts): last time, quickest and average from the Time spent finishes, every
// line hidden without data, and how it reaches the island (core/islandprogress.ts, core/islandwork.ts, src/island.ts).
// Fictional tasks only. No vault, no clock of its own.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import * as C from "../src/core/checkin.ts";
import * as P from "../src/core/islandprogress.ts";
import { addDone, allDone, type TMonth } from "../src/core/timeest.ts";

let n = 0;
const ok = (name: string, fn: () => void) => { fn(); n++; console.log("ok - " + name); };
const read = (p: string) => readFileSync(new URL(p, import.meta.url), "utf8");
const T0 = Date.UTC(2026, 11, 1, 10, 0);
const H = 3_600_000;

/** Finishes as the month records hold them, newest first through allDone. */
function done(list: { id: string; n: string; m: number; at: number; x?: 1 }[]) {
  let mo: TMonth | null = null;
  for (const d of list) mo = addDone(mo, "2026-12", d.id, { n: d.n, m: d.m, e: 0, at: d.at, ...(d.x ? { x: 1 as const } : {}) });
  return allDone(mo ? [mo] : []);
}

ok("no finishes: every line hidden", () => {
  assert.deepEqual(C.taskTimes([], "t1", "Write the pitch deck"), C.NO_TIMES);
  assert.deepEqual(C.timesLines(C.taskTimes([], "t1", "Write the pitch deck")), []);
  assert.deepEqual(C.timesLines(null), []);
});

ok("one finish: only Last time (one finish has no quickest or average of its own)", () => {
  const d = done([{ id: "t1", n: "Write the pitch deck", m: 42, at: T0 }]);
  const t = C.taskTimes(d, "t1", "Write the pitch deck");
  assert.deepEqual(t, { last: 42, quick: null, avg: null, n: 1 });
  assert.deepEqual(C.timesLines(t), [["Last time", 42]]);
});

ok("several finishes: last is the newest, quickest the shortest, average the mean (rounded)", () => {
  const d = done([
    { id: "t1", n: "Write the pitch deck", m: 50, at: T0 },
    { id: "t1", n: "Write the pitch deck", m: 31, at: T0 + 24 * H },
    { id: "t1", n: "Write the pitch deck", m: 44, at: T0 + 48 * H },
  ]);
  const t = C.taskTimes(d, "t1", "Write the pitch deck");
  assert.deepEqual(t, { last: 44, quick: 31, avg: 42, n: 3 });
  assert.deepEqual(C.timesLines(t), [["Last time", 44], ["Quickest", 31], ["Average", 42]]);
});

ok("the same name on another task counts; a similar but different name never does", () => {
  const d = done([
    { id: "old", n: "write the Pitch deck!", m: 30, at: T0 },
    { id: "other", n: "Write the pitch decks for Lumi", m: 5, at: T0 + H },
    { id: "t1", n: "Write the pitch deck", m: 40, at: T0 + 2 * H },
  ]);
  assert.deepEqual(C.taskTimes(d, "t1", "Write the pitch deck"), { last: 40, quick: 30, avg: 35, n: 2 });
});

// Master 1.88 (review finding 9): titles in other scripts
ok("another task in another language is never taken for this one (both used to read as \"1\")", () => {
  const d = done([{ id: "letter", n: "Письмо 1", m: 33, at: T0 }]);
  assert.deepEqual(C.taskTimes(d, "train", "Тренировка 1"), C.NO_TIMES);
});
ok("the same all Cyrillic name on another task counts, as an English one does", () => {
  const d = done([{ id: "old", n: "Тренировка", m: 30, at: T0 }, { id: "t1", n: "тренировка!", m: 40, at: T0 + H }]);
  assert.deepEqual(C.taskTimes(d, "t1", "Тренировка"), { last: 40, quick: 30, avg: 35, n: 2 });
  const g = done([{ id: "old", n: "Ελληνικά μάθημα", m: 25, at: T0 }]);
  assert.equal(C.taskTimes(g, "new", "ελληνικα μαθημα").last, 25, "accents aside, as for English");
  const j = done([{ id: "old", n: "日本語 練習", m: 15, at: T0 }]);
  assert.equal(C.taskTimes(j, "new", "日本語 練習").last, 15);
  assert.deepEqual(C.taskTimes(j, "new", "日本語 宿題"), C.NO_TIMES);
});
ok("a name with no letter at all matches only its own task", () => {
  const d = done([{ id: "a", n: "1", m: 20, at: T0 }, { id: "b", n: "🏋️ 1", m: 50, at: T0 + H }]);
  assert.deepEqual(C.taskTimes(d, "c", "📧 1"), C.NO_TIMES);
  assert.equal(C.taskTimes(d, "a", "1").last, 20);
});
ok("English titles match exactly as before", () => {
  const d = done([{ id: "old", n: "Café visits", m: 30, at: T0 }]);
  assert.equal(C.taskTimes(d, "new", "the cafe visit").last, 30);
});

ok("a task renamed keeps its own earlier rounds (same id)", () => {
  const d = done([{ id: "t1", n: "Old name", m: 20, at: T0 }, { id: "t1", n: "Old name", m: 26, at: T0 + H }]);
  assert.deepEqual(C.taskTimes(d, "t1", "A new name"), { last: 26, quick: 20, avg: 23, n: 2 });
});

ok("quick ticks (under 2 minutes) and unticked finishes are left out", () => {
  const d = done([
    { id: "t1", n: "Write the pitch deck", m: 35, at: T0 },
    { id: "t1", n: "Write the pitch deck", m: 1, at: T0 + H },
    { id: "t1", n: "Write the pitch deck", m: 90, at: T0 + 2 * H, x: 1 },
  ]);
  assert.deepEqual(C.taskTimes(d, "t1", "Write the pitch deck"), { last: 35, quick: null, avg: null, n: 1 });
});

ok("the average uses the newest 20 finishes; quickest looks at every one kept", () => {
  const list = [{ id: "t1", n: "Daily review", m: 5, at: T0 }];
  for (let i = 1; i <= 25; i++) list.push({ id: "t1", n: "Daily review", m: 30, at: T0 + i * H });
  const t = C.taskTimes(done(list), "t1", "Daily review");
  assert.equal(t.avg, 30); assert.equal(t.quick, 5); assert.equal(t.last, 30); assert.equal(t.n, 26);
});

ok("the island is sent the history only with finishes, and the words name the task", () => {
  const base: P.ProgressInput = { prefs: P.progressPrefs({ on: true }), featureOn: true, trackOn: true, task: { id: "t1", title: "Write the pitch deck", dim: false },
    todo: { done: false }, spent: 0, round: T0, now: T0, quiet: false };
  assert.equal(P.progressIsland(base)!.hist, null);
  assert.equal(P.progressIsland({ ...base, hist: C.NO_TIMES })!.hist, null);
  const h = { last: 44, quick: 31, avg: 42, n: 3 };
  assert.deepEqual(P.progressIsland({ ...base, hist: h })!.hist, h);
  const p = P.progressIsland(base)!;
  assert.equal(P.buzzWords(p, P.buzzDue(p, T0 + 30 * 60_000)!).main, "You've been working on Write the pitch deck for 30 minutes");
  assert.equal(P.PROGRESS_WORDS.last, "Last time"); assert.equal(P.PROGRESS_WORDS.quick, "Quickest"); assert.equal(P.PROGRESS_WORDS.avg, "Average");
  assert.equal(P.fill("You've been working on {task} for {t}", "1 hour"), "You've been working on this for 1 hour", "no title: the old words");
});

ok("wired in: island.ts reads the month records already on the device, worked out only when they change", () => {
  const src = read("../src/island.ts");
  assert.match(src, /histFor\(tRecs, shown\.task\.id, shown\.task\.title\)/);
  assert.match(src, /histMemo\?\.key === key/);
  assert.match(read("../src/core/islandwork.ts"), /hist: trackOn \? i\.hist \?\? null : null/);
});

ok("no em or en dashes in the words", () => {
  assert.ok(!/[–—]/.test(JSON.stringify([C.TIMES_WORDS, P.PROGRESS_WORDS])));
});

console.log(`\n${n} passed`);
