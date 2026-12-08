import type { TabLists } from "./groups";
import type { CalendarSnap, Doc, Settings, Todo } from "./model";
import { cleanEst, cleanTe, freeMin, overlapMs, spanTotal, workWindow, type Span } from "./timeest.ts";
import { calendarCovers, eventBlocks } from "./tzfree.ts";
import { meetingEvents } from "./calpick.ts";
import { routineOccurrences, visibleRoutineBlocks } from "./routines.ts";
import { parseYmd } from "./calendar-date.ts";

export function orderedPlanTasks(lists: TabLists, sections: string[], today: string) {
  return sections.flatMap(key => {
    if (key === "p1" || key === "prio" || key === "daily") return lists[key];
    return lists.groups.get(key.slice(2)) ?? [];
  }).filter(d => d.ws === null && !d.data.done && !d.data.clearedAt && !d.data.aiInbox &&
    (!!d.data.doOn || (d.data.due?.slice(0, 10) || today) <= today));
}

export function deferPlanTask(task: Todo, day: string, tomorrow: string): Pick<Todo, "doOn" | "due"> | null {
  if (task.type !== "once" || !parseYmd(day) || day < tomorrow) return null;
  if (task.deadline?.date && day > task.deadline.date) return null;
  return task.doOn || task.deadline ? { doOn: day } : { due: day };
}

/** Calendar copies already respect visibility and hidden events. The shared free-time calculator
 * clips and unions meetings, routine blocks and lessons, including events seen in multiple feeds. */
export function planFacts(tasks: Doc<Todo>[], st: Partial<Settings>, calendars: CalendarSnap[], tz: string, now: number, spent: (id: string) => number) {
  const win = workWindow(now, cleanTe(st.timeEst), tz);
  const events = calendars.flatMap(c => c.events ?? []).filter(e => !/^cancell?ed$/i.test(e.status || ""));
  const meetings = eventBlocks(meetingEvents(events, st.calChoices), tz, st.meetHidden);
  const routines = routineOccurrences(visibleRoutineBlocks(st), st.routineLessons ?? {}, calendars, win.s, win.e);
  const free = freeMin(win, now, [...meetings, ...routines]);
  const blocked = freeMin(win, now, []) - free;
  const clip = (b: { start: number; end: number }): Span => [Math.max(b.start, now, win.s), Math.min(b.end, win.e)];
  const fixed = meetings.filter(m => !m.allDay).map(clip);
  const taskIds = new Set(tasks.map(d => d.id));
  const reserved = new Map<string, Span[]>();
  for (const r of routines) {
    const b = r.block;
    if (b && "taskId" in b && typeof b.taskId === "string" && taskIds.has(b.taskId)) {
      const spans = reserved.get(b.taskId) ?? [];
      spans.push(clip(r)); reserved.set(b.taskId, spans);
    } else fixed.push(clip(r));
  }
  // A slot assigned to today's task covers part of its estimate. Meetings and earlier reservations
  // win overlapping time, so the same minutes can never cover two estimates.
  let planned = 0, scheduled = 0;
  for (const d of tasks) {
    const remaining = Math.max(0, (cleanEst(d.data.est) ?? 0) - spent(d.id));
    planned += remaining;
    const slots = reserved.get(d.id);
    if (!slots) continue;
    scheduled += Math.min(remaining, Math.round((spanTotal(slots) - overlapMs(slots, fixed)) / 60_000));
    fixed.push(...slots);
  }
  return { win, planned, free, blocked, scheduled, coverage: calendarCovers(calendars, Math.max(now, win.s), win.e),
    missing: tasks.filter(d => !cleanEst(d.data.est)).length };
}
