// Master 1.90 Send to (the developer, 15 Dec 2026): right click a task, "Send to tomorrow" takes it out of today's list at once and brings it back
// tomorrow; the arrow (or a right click on that line) shows the next seven days, each with its weekday and date, the seventh being
// one week. Pure: no DOM, no clock, no vault, so tests/sendto.test.ts checks every rule. The menu is views/TaskMenu.tsx.
//
// One write, through the usual per task edit (core/actions.ts updateTodo: encrypted, offline first, synced, merged field by field):
//  - a one-off task: `due` and the Send to marker `sentTo` set to the same day (core/scheduled.ts sentMarked). It waits like a
//    scheduled task, in the Scheduled row and out of the list, the island, the nags and the Priority 1 alarm, even with "Hide tasks
//    until their day" off (that switch is never changed). Its Priority 1 clock is taken off so it starts again when the task lands.
//  - a Clients one day task (a do date or a deadline): its do date `doOn`, never `due`, never after its deadline (core/dayplan.ts
//    deferPlanTask, Plan Today's own Move to date). It waits by its do date whatever the switch says.
//  - this occurrence of a longer repeat (every week, month, N days, weekdays): its `due`, the occurrence it waits on; the rule and
//    its first day are untouched, so after it is done the next one follows the rule. Never on or after the next occurrence, so
//    no occurrence is swallowed.
// Not offered (left as they are, never rewritten): every day repeats (one day cannot be skipped without changing the series),
// Clients repeating tasks (Clients owns their days), a Priority 1 task shared with a G Squad (the squad's 24 hours run for
// everyone), done or cleared tasks, the AI Inbox, example tasks and squad workspace tasks.
import type { Todo } from "./model";
import { deferPlanTask } from "./dayplan.ts";
import { isEveryDay, isISO, nextAfter, plusDays } from "./repeat.ts";
import { MO3, WD3, weekdayOf } from "./nldates.ts";

/** How many days the list offers after today: tomorrow to one week. */
export const SEND_DAYS = 7;
/** The words (drafts for the developer, Rule Zero). */
export const SEND_WORDS = {
  main: "Send to tomorrow",
  more: "More days",
  list: "Send to",
  tomorrow: "Tomorrow",
  week: "In a week",
  afterDeadline: "After its deadline",
  afterRepeat: "Its next repeat is that day or sooner",
} as const;

export type SendWhy = "deadline" | "repeat";
export type SendPatch = Partial<Pick<Todo, "due" | "sentTo" | "doOn" | "p1Since">>;
type Like = Pick<Todo, "type" | "done"> & Partial<Pick<Todo, "due" | "doOn" | "deadline" | "repeat" | "clientId" | "p1" | "p1At" | "p1Since" | "clearedAt" | "aiInbox" | "example" | "sentTo">>;

/** tomorrow to one week from `today` (the person's day, core/scheduled.ts schedCut(landDayNow)), in order, each once. */
export const sendDays = (today: string): string[] => Array.from({ length: SEND_DAYS }, (_, i) => plusDays(today, i + 1));

/** How Send to moves this task, or null when it is not offered (see the header). */
export function sendKind(t: Like | null | undefined, ws: string | null = null): "once" | "client" | "repeat" | null {
  if (!t || ws !== null || t.done || t.clearedAt || t.aiInbox === true || t.example === true) return null;
  const client = typeof t.clientId === "string" && t.clientId !== "";
  if (t.type === "once") {
    if (t.p1 === true && typeof t.p1At === "string" && t.p1At) return null;   // shared with a G Squad: its clock is the squad's
    return isISO(t.doOn) || t.deadline ? "client" : "once";
  }
  if (t.type === "daily" && !client && !isEveryDay(t) && t.repeat) return "repeat";
  return null;
}

/** The first rule day after this occurrence (or after today, for one already past): a repeat may move up to the day before. */
function nextOccurrence(t: Like, today: string): string | null {
  if (!t.repeat) return null;
  try { return nextAfter(t.repeat, isISO(t.due) && t.due > today ? t.due : today); } catch { return null; }
}

/** The patch that sends this task to `day`, or why that day cannot be used, or null when Send to is not offered. */
export function sendPatch(t: Like | null | undefined, day: string, today: string, ws: string | null = null): { patch: SendPatch } | { why: SendWhy } | null {
  const kind = sendKind(t, ws);
  if (!kind || !t || !isISO(day) || !isISO(today) || day <= today) return null;
  const own = t.p1 === true && t.type === "once" ? { p1Since: null } : {};   // its own clock starts again when it lands
  if (kind === "repeat") {
    const next = nextOccurrence(t, today);
    return next && day >= next ? { why: "repeat" } : { patch: { due: day } };
  }
  const moved = deferPlanTask(t as Todo, day, plusDays(today, 1));
  if (!moved) return { why: "deadline" };
  if (kind === "client") return { patch: { doOn: moved.doOn ?? day, ...own } };
  return { patch: { due: day, sentTo: day, ...own } };
}

/** What Undo writes back: each field Send to changed, as it was (null for none). */
export function sendUndo(t: Like, patch: SendPatch): SendPatch {
  const out: SendPatch = {};
  for (const k of Object.keys(patch) as (keyof SendPatch)[]) (out as Record<string, unknown>)[k] = t[k] ?? null;
  return out;
}

/** One line of the list: its name ("Tomorrow", "Fri", "In a week") and its date ("18 Dec", the year when it is not this year's). */
export function sendLabel(day: string, today: string): { name: string; date: string; full: string } {
  const utc = (s: string) => { const [a, b, c] = s.split("-").map(Number); return Date.UTC(a, b - 1, c); };
  const [y, m, d] = day.split("-").map(Number);
  const n = Math.round((utc(day) - utc(today)) / 86_400_000);
  const wd = WD3[weekdayOf(day)];
  const date = `${d} ${MO3[m - 1]}${String(y) !== today.slice(0, 4) ? ` ${y}` : ""}`;
  const name = n === 1 ? SEND_WORDS.tomorrow : n === SEND_DAYS ? SEND_WORDS.week : wd;
  return { name, date, full: `${wd} ${date}` };
}
