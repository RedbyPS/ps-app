// Repeating tasks in Priority 1 (Master 1.83, Jan 7 Dec 2026: "I need tasks that repeat every month on a set day, for example
// one invoice on the 6th and another on the 1st ... it should work in Priority 1. When I tick it off, the next month's
// one shows up on its day. Weekly and yearly would be nice too").
//
// The rule, in plain words:
//  - Every day tasks and other repeating tasks can be Priority 1 (`Todo.p1`, the same flag one-offs use).
//  - It shows in Priority 1 only on and after its day (`due`, the round it waits on, core/repeat.ts), never before. It is
//    never kept out on its own calendar date (core/scheduled.ts schedCut), as scheduled one-offs are.
//  - Ticked, it leaves Priority 1 at once (as a repeating client task does) and shows in Completed. The Reset (the automatic
//    one too) unticks it and moves `due` on to its next round (core/repeat.ts resetPatch), so it comes back on that day.
//  - 48 hours late it moves to the Overdue card like every dated task (core/overdue.ts).
//  - Its Priority 1 clock is worked out, never saved: it starts at 00:00 on its day in the Tab list's zone, so a task made weeks
//    earlier never starts counting from then. No `p1Since` or `p1At` is written on it: a Master before 1.83 takes those off every
//    repeating task, and two devices writing and taking off the same stamp would wake each other for ever.
//  - It is not shared with the squad's Priority 1 board (core/squadp1.ts p1Clockable keeps one-offs only), like client repeats.
//  - Nothing new is saved: `type`, `repeat`, `due` and `p1` already sync and merge per field. A Master before 1.83 shows the task in
//    Every day, keeps its P1 flag and its rule, and never takes them off.
//  - The switch: feature "repeat-p1" (Settings, Your list, "Repeating tasks in Priority 1"). Off: exactly as in 1.82 (a repeating
//    task with P1 on shows in Every day, and P1 cannot be picked for one).
// Pure apart from the switch: no DOM, no clock of its own, so tests/repeatp1.test.ts checks every rule.
import type { Todo } from "./model";
import { feature } from "./features.ts";
import { isEveryDay, isISO, writeDailyPriority, type RepeatTask } from "./repeat.ts";
import { levelMove } from "./prio.ts";
import { zonedToTs } from "./tz.ts";

/** The feature id, written out where it is asked (the registry check reads the literal). */
export const REPEAT_P1_FEATURE = "repeat-p1";

let gate: () => boolean = () => feature("repeat-p1");
/** Is the feature on for this person (their own switch wins, core/features.ts). */
export const repeatP1On = (): boolean => { try { return gate(); } catch { return false; } };
/** Tests only: answer the switch without a build registry. */
export function setRepeatP1Gate(f: (() => boolean) | null): void { gate = f ?? (() => feature("repeat-p1")); }

type Like = Pick<RepeatTask, "type" | "repeat"> & { p1?: boolean; clientId?: string | null };

/** A repeating task whose rule is longer than every day (every week, month, year, chosen weekdays). */
export const isLongerRepeat = (t: Pick<RepeatTask, "type" | "repeat">): boolean => t.type === "daily" && !isEveryDay(t as RepeatTask);

/** Can this task be Priority 1 at all: a one-off, or a repeating task while the switch is on. */
export function canBeP1(t: Pick<RepeatTask, "type" | "repeat">, on = repeatP1On()): boolean {
  return t.type !== "daily" || on;
}

/** A repeating task in Priority 1 under this feature. */
export function isRepeatP1(t: Like, on = repeatP1On()): boolean {
  return t.type === "daily" && t.p1 === true && on;
}

// Master 1.92 (the developer: "Every day tasks only allow Priority 1 or No priority"): a repeating task takes the whole priority range a one-off
// takes, under the same switch. A numbered one (P2 and on) carries `dailyRank` and a level tag (`prioGroup`, core/prio.ts): it shows in
// Priorities on each of its days, with its P number among the one-offs, and leaves when ticked, exactly as a repeating Priority 1 task
// does in Priority 1 (Completed shows it, the Reset brings it back with its number). The mark tells it from a level tag left on a
// one-off that was made repeating before 1.92 (the editor never cleared it): such a task stays in Every day as before. The Priority 1
// clock and alarms never apply to it (they ask for p1). A Master before 1.92 shows it in Every day and keeps both fields.
type Ranked = Like & { unranked?: boolean; prioGroup?: string | null; dailyRank?: true | null };
/** A repeating task (not a client's) with a priority number of its own under this feature. */
export function isRepeatRanked(t: Ranked, on = repeatP1On()): boolean {
  return t.type === "daily" && on && t.p1 !== true && t.unranked !== true && t.dailyRank === true
    && typeof t.prioGroup === "string" && !!t.prioGroup && !(typeof t.clientId === "string" && t.clientId);
}
/** A repeating task with any priority (Priority 1 or a number): it shows in Priority 1 or Priorities on its days, not in Every day. */
export const isRepeatListed = (t: Ranked, on = repeatP1On()): boolean => isRepeatP1(t, on) || isRepeatRanked(t, on);
/** The fields that give a repeating task priority level `at` (core/prio.ts placeInLevel or levelMove). It always gets a level tag:
 *  without one a repeating task is in Every day, so a level of its own at the end gets a fresh tag. */
export function repeatRankPatch(at: { order: number; prioGroup: string | null }, tag: () => string): Partial<Todo> {
  return { p1: false, unranked: false, order: at.order, prioGroup: at.prioGroup ?? tag(), dailyRank: true };
}
/** A repeating task back to no priority: it goes back to Every day. */
export const REPEAT_NO_RANK: Partial<Todo> = { prioGroup: null, dailyRank: null };

/** A repeating task with its own priority number now, as the Tab list counts it (core/groups.ts tabLists): a client's with a level tag
 *  (Master 1.73, whatever the switch says), or a marked one of its own (isRepeatRanked). What Edit and the right click menu read. */
export function hasRepeatRank(t: Ranked, on = repeatP1On()): boolean {
  if (t.type !== "daily" || t.p1 === true || t.unranked === true || typeof t.prioGroup !== "string" || !t.prioGroup) return false;
  return (typeof t.clientId === "string" && !!t.clientId) || isRepeatRanked(t, on);
}

/** Master 1.92 r2, Undo: an edit that takes a repeat's number off without naming the mark (Priority 1 on, made a one-off, a tag cleared)
 *  loses `dailyRank` in the write normaliser (core/repeat.ts writeDailyPriority). Named here, the editor's Undo, which puts back
 *  only the fields its patch named, brings the number back too. */
export function withRankUndo<P extends Partial<Todo>>(t: Partial<Todo>, patch: P): P {
  if (t.dailyRank !== true || "dailyRank" in patch) return patch;
  return writeDailyPriority({ ...t, ...patch } as Todo).dailyRank === true ? patch : { ...patch, dailyRank: null };
}

type LevelRow = { id: string; order?: number; p1?: boolean; unranked?: boolean; prioGroup?: string | null };
/** Edit's Save for a repeating task's number (views/TaskMap.tsx ListTaskEditor, views/TaskMenu.tsx): a number joins that level
 *  (core/prio.ts levelMove); null is No priority, back to Every day. `t` is the task as saved (a one-off being made repeating too).
 *  The task's patch and, when a lone level becomes a group, the partner's tag; null: nothing to change. */
export function repeatLevelEdit(t: Partial<Todo> & { id: string }, ranked: LevelRow[], picked: number | null, tag: () => string):
  { patch: Partial<Todo>; pair?: { id: string; prioGroup: string } } | null {
  if (picked === null) return t.prioGroup || t.dailyRank ? { patch: { ...REPEAT_NO_RANK } } : null;
  const e = levelMove(ranked, t.id, picked, tag);
  if (e) return { patch: repeatRankPatch(e, tag), ...(e.pair ? { pair: e.pair } : {}) };
  // Already showing that number (a one-off made repeating here, an untagged level of one): it stays where it is, with a tag of its own.
  if (t.type === "daily" && t.dailyRank === true && t.prioGroup && t.p1 !== true && t.unranked !== true) return null;
  return { patch: { p1: false, unranked: false, prioGroup: t.prioGroup || tag(), dailyRank: true } };
}

/** Master 1.92 r2: the write for a typed P1, P2 or P3 (core/typedprio.ts typedEdit) on a task: a repeating task given a number keeps its
 *  level tag and mark (repeatRankPatch), as the editors do; everything else as before. */
export function typedLevelPatch(t: Pick<Todo, "type">, at: { p1: boolean; order: number; prioGroup: string | null }, tag: () => string): Partial<Todo> {
  if (t.type === "daily" && !at.p1) return repeatRankPatch(at, tag);
  return { p1: at.p1, order: at.order, unranked: false, prioGroup: at.prioGroup };
}

/** What a dragged or moved task is, for which section may take it (core/groups.ts accepts): a one-off, an every day task,
 *  or a repeating task that may also go to Priority 1. */
export type MoveKind = Todo["type"] | "repeat";
export const moveKind = (t: Pick<RepeatTask, "type" | "repeat">, on = repeatP1On()): MoveKind =>
  t.type === "daily" && canBeP1(t, on) ? "repeat" : t.type;

/** When a repeating Priority 1 task's 24 hours start (ms): 00:00 on its day (`due`) in `tz`, the Tab list's zone. Null when it
 *  is not one (clients' repeats keep their own rule, with no clock), has no day, or its day has not started yet at `now`. */
export function repeatP1Start(t: Like & { due?: string | null; done?: boolean }, tz: string, now: number, on = repeatP1On()): number | null {
  if (!isRepeatP1(t, on) || t.done || (typeof t.clientId === "string" && t.clientId) || !isISO(t.due)) return null;
  const [y, m, d] = t.due.split("-").map(Number);
  const at = zonedToTs(y, m, d, 0, 0, tz);
  return Number.isFinite(at) && at <= now ? at : null;
}

// ---------- the AI task API's repeat ----------
/** The rule as the API shows it: null for a one-off or an every day task. */
export function apiRepeat(t: Pick<RepeatTask, "type" | "repeat">): { every: number; unit: string; from: string; days?: number[] } | null {
  if (!isLongerRepeat(t) || !t.repeat) return null;
  const r = t.repeat;
  return { every: r.every, unit: r.unit, from: r.from, ...(Array.isArray(r.days) && r.days.length ? { days: [...r.days] } : {}) };
}

/** Short task names (Jan, 7 Dec 2026: "Task names are always super simple, two to four words. Every detail goes in the
 *  description."). The API never refuses or cuts a longer one, it answers this warning. */
export const TITLE_WORDS_MAX = 4;
export function titleWarning(title: string): string | null {
  const words = title.trim().split(/\s+/).filter(Boolean).length;
  return words > TITLE_WORDS_MAX
    ? `The title has ${words} words. Task names should be 2 to ${TITLE_WORDS_MAX} words: put every detail in notes. It was saved as sent.`
    : null;
}
