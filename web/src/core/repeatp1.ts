// Repeating tasks in Priority 1 (PS 1.83, Jan 7 Dec 2026: "I need tasks that repeat every month on a set day, for example
// one invoice on the 6th and another on the 1st ... it should work in Priority 1. When I tick it off, the next month's
// one shows up on its day. Weekly and yearly would be nice too").
//
// The rule, in plain words:
//  - A repeating task with a rule longer than every day (every week, every 2 weeks, every month, every year, chosen weekdays)
//    may be Priority 1 (`Todo.p1`, the same flag one-offs use). A plain every day task never is.
//  - It shows in Priority 1 only on and after its day (`due`, the round it waits on, core/repeat.ts), never before. It is
//    never kept out on its own calendar date (core/scheduled.ts schedCut), as scheduled one-offs are.
//  - Ticked, it leaves Priority 1 at once (as a repeating client task does) and shows in Completed. The Reset (the automatic
//    one too) unticks it and moves `due` on to its next round (core/repeat.ts resetPatch), so it comes back on that day.
//  - 48 hours late it moves to the Overdue card like every dated task (core/overdue.ts).
//  - Its Priority 1 clock is worked out, never saved: it starts at 00:00 on its day in the Tab list's zone, so a task made weeks
//    earlier never starts counting from then. No `p1Since` or `p1At` is written on it: a PS before 1.83 takes those off every
//    repeating task, and two devices writing and taking off the same stamp would wake each other for ever.
//  - It is not shared with the squad's Priority 1 board (core/squadp1.ts p1Clockable keeps one-offs only), like client repeats.
//  - Nothing new is saved: `type`, `repeat`, `due` and `p1` already sync and merge per field. A PS before 1.83 shows the task in
//    Every day, keeps its P1 flag and its rule, and never takes them off.
//  - The switch: feature "repeat-p1" (Settings, Your list, "Repeating tasks in Priority 1"). Off: exactly as in 1.82 (a repeating
//    task with P1 on shows in Every day, and P1 cannot be picked for one).
// Pure apart from the switch: no DOM, no clock of its own, so tests/repeatp1.test.ts checks every rule.
import type { Todo } from "./model";
import { feature } from "./features.ts";
import { isEveryDay, isISO, type RepeatTask } from "./repeat.ts";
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

/** Can this task be Priority 1 at all: a one-off, or (switch on) a repeating task with a longer rule. */
export function canBeP1(t: Pick<RepeatTask, "type" | "repeat">, on = repeatP1On()): boolean {
  return t.type !== "daily" || (on && isLongerRepeat(t));
}

/** A repeating task in Priority 1 under this feature (switch on, longer rule, P1 on). */
export function isRepeatP1(t: Like, on = repeatP1On()): boolean {
  return t.p1 === true && on && isLongerRepeat(t);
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
