// Master 1.87 progress check-in history (the developer, 9 Dec 2026: "Below that, when there is history for that task: how long it took the last
// time it was completed, the quickest time and the average time. Hide any line without data.").
//
// How it is measured: the Time spent clock (core/timeest.ts), the same one that learns a task's expected time. A task's time runs
// from Working on or Start to the tick, without AFK breaks and Pomodoro breaks, plus Pomodoro work on it. Each tick records one
// finish (title, minutes, when) in the person's own sealed "ttime" month records (kept 24 months). Nothing new is collected or
// synced here: the island reads the records the page already holds.
//
// Which finishes count: the same task's earlier rounds (a repeating task keeps its id) and tasks with exactly the same name
// (core/timeest.ts nameKeyAll: case, punctuation and small words aside, letters of every script kept; Master 1.88). A name with no letter
// at all ("1", "2026") matches only its own task. A finish under 2 minutes is a quick tick, not real work, and
// one unticked again is not counted (as learning does, LEARN.quickMin). A similar but different name never counts here.
//  - last: the newest finish.
//  - quick: the shortest finish, from 2 finishes on (one finish has no quickest of its own).
//  - avg: the mean of the newest 20 finishes, from 2 finishes on.
// Pure: no vault, no clock, no DOM (tests/checkin.test.ts).
import { LEARN, nameKeyAll, type TDone } from "./timeest.ts";

export interface TaskTimes { last: number | null; quick: number | null; avg: number | null; n: number }
export const NO_TIMES: TaskTimes = { last: null, quick: null, avg: null, n: 0 };
/** The newest finishes the average looks at. */
export const AVG_KEEP = 20;
/** The labels of the card's history lines (every one waits for the developer's approval; no em or en dashes). */
export const TIMES_WORDS = { last: "Last time", quick: "Quickest", avg: "Average" } as const;

/** The finishes of this task (newest first, as core/timeest.ts allDone gives them) in whole minutes. */
export function finishesOf(done: readonly (TDone & { id: string })[], id: string, title: string): number[] {
  const own = nameKeyAll(title);
  const key = /\p{L}/u.test(own) ? own : "";   // Master 1.88: digits or symbols alone never stand for the same task
  const memo = new Map<string, string>();
  const k = (n: string) => { let v = memo.get(n); if (v === undefined) { v = nameKeyAll(n); memo.set(n, v); } return v; };
  const out: number[] = [];
  for (const d of done) {
    if (d.x || !Number.isFinite(d.m) || d.m < LEARN.quickMin) continue;
    if (d.id === id || (key !== "" && k(d.n) === key)) out.push(Math.round(d.m));
  }
  return out;
}

/** Last time, quickest and average (minutes), each null without data. */
export function taskTimes(done: readonly (TDone & { id: string })[], id: string, title: string): TaskTimes {
  const l = finishesOf(done, id, title);
  if (!l.length) return NO_TIMES;
  const recent = l.slice(0, AVG_KEEP);
  const two = l.length >= 2;
  return {
    last: l[0],
    quick: two ? Math.min(...l) : null,
    avg: two ? Math.round(recent.reduce((a, b) => a + b, 0) / recent.length) : null,
    n: l.length,
  };
}

/** The lines the card shows, in order, without the empty ones: [label, minutes]. */
export function timesLines(t: TaskTimes | null | undefined): [string, number][] {
  if (!t) return [];
  const out: [string, number][] = [];
  if (t.last !== null) out.push([TIMES_WORDS.last, t.last]);
  if (t.quick !== null) out.push([TIMES_WORDS.quick, t.quick]);
  if (t.avg !== null) out.push([TIMES_WORDS.avg, t.avg]);
  return out;
}
