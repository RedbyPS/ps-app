// How much of today is done, as the top of Today counts it (MacTop.tsx), for the phone's picture in the Edit screen.
import { landDayNow } from "../../clients/clientsday";
import type { Snapshot } from "../../core/vault";
import { todos, settingsData } from "../../core/select";
import { cleanGroups, tabLists } from "../../core/groups";
import { completedList } from "../../core/completed";
import { overdueZone } from "../../core/overdue";
import { resetMinOf } from "../../core/resetday";
import { todayISO } from "../../ui/kit";
export function dayDone(s: Snapshot): { done: number; all: number } {
  if (s.status !== "unlocked") return { done: 0, all: 0 };
  const st = settingsData(s), every = todos(s), t = Date.now(), tz = overdueZone(st.tmHomeTz), lists = tabLists(every, cleanGroups(st.tmGroups), todayISO(), { now: t, tz }, landDayNow(s, t)), seen = new Map<string, boolean>();
  for (const l of [lists.ranked, lists.daily, ...lists.groups.values()]) for (const d of l) seen.set(d.id, !!d.data.done);
  for (const d of completedList(every, "today", t, tz, resetMinOf(st))) seen.set(d.id, true);
  return { done: [...seen.values()].filter(Boolean).length, all: seen.size };
}
