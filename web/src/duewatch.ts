// Master 1.73: the nag for tasks due today and the Priority 1 alarm at work (core/duealerts.ts has the rules). Runs in the page
// that holds the vault, from the two watchers that already hand the shells their plans:
//  - remwatch.ts adds the nags (and, on the Mac and the iPhone web app, the P1 alarms) to the Annoying reminders' plan;
//  - gymwatch.ts adds the P1 alarms to the phone's rings (the gym ring, full screen, RingScreen.kt), next to your own alarms.
// The day end is the countdown's Day ends (src/daycount.ts dayPrefs and dayZone: the developer's 12:00 GST), never plain midnight.
// Other sources (the Clients workspace) hand in their due tasks with addDueSource.
import type { Snapshot } from "./core/vault";
import { allTodos, remindRec, settingsData } from "./core/select";
import { updateTodo } from "./core/actions";
import { cdEffective, nextEnd, prevEnd } from "./core/daycount";
import { resetAtOf } from "./core/resetday";
import { dayPrefs, dayZone } from "./daycount";
import { autoTask, dueNagItems, dueP1Items, dueTasks, p1LeadOf, p1OwnStamps, p1TimingOf, type DueCtx, type DueTask } from "./core/duealerts";
import type { AlarmRing, PlanItem } from "./core/remind";
import { syncStale, vaultStore } from "./core/vault";
import { clientDueTasks, dayRuleOf, landDayNow } from "./clients/clientsday";
import { dayStartAt } from "./core/clientwork";
import { schedCut, scheduledOn, withoutWaiting } from "./core/scheduled";
import { overdueZone } from "./core/overdue";
import { wall, zonedToTs } from "./core/tz";
import { waitsToLand } from "./core/clientwork";
import type { Todo } from "./core/model";

type Source = (ctx: DueCtx) => DueTask[];
const sources = new Map<string, Source>();
/** The hook for the Clients workspace (and anything else with tasks of its own): `fn` returns its tasks that are due, each with
 *  the moment it is due (use ctx.dayEndAfter for "the end of that day"). Client tasks kept as ordinary to-do tasks (Todo with
 *  clientId and a due date or weekday chips) need nothing: dueTasks already counts them. Returns the undo. */
export function addDueSource(name: string, fn: Source): () => void {
  sources.set(name, fn);
  return () => { if (sources.get(name) === fn) sources.delete(name); };
}

// Master 1.73: the Clients workspace hands in its due tasks (clients/clientsday.ts clientDueTasks).
addDueSource("clients", (ctx) => clientDueTasks(vaultStore.get(), ctx.now));

/** The day end maths for this vault: the zone and "the first day end after". */
export function dueCtx(s: Snapshot, now: number): DueCtx {
  const p = dayPrefs(s), tz = dayZone(s, p);
  const st = settingsData(s), eff = cdEffective(p, resetAtOf(st));
  // Master 1.90: the Priority 1 alarm's timing, "24h" (the developer's default) or "dayend" (everyone else's, as before); a saved choice wins.
  return { now, tz, dayEndAfter: (t) => nextEnd(eff, tz, t), dayEndAtOrBefore: (t) => prevEnd(eff, tz, t), listTz: overdueZone(st.tmHomeTz), p1Timing: p1TimingOf(st, !!s.red) };
}

let last: { items: PlanItem[] } = { items: [] };
/** Everything worked out now: the nag items, the P1 alarms (the Mac card or web card, and the phone ring). */
export function duePlan(s: Snapshot, now: number): { nags: PlanItem[]; p1: PlanItem[]; rings: AlarmRing[] } {
  const rec = remindRec(s);
  const red = !!s.red;
  const ctx = dueCtx(s, now);
  const extra: DueTask[] = [];
  for (const f of sources.values()) { try { extra.push(...f(ctx)); } catch { /* a broken source never stops the rest */ } }
  // Master 1.75 (core/scheduled.ts): a task scheduled for a later day is never nagged and its P1 alarm waits for its day.
  // Master 1.90 (fix A): a one day task waiting for its client do date (doOn) waits here too, whatever the switch says, as it does in the
  // list (core/clientwork.ts waitsToLand): before 1.90 its Priority 1 alarm and nags could come while it was not in the list yet.
  const land = landDayNow(s, now);
  const mine = withoutWaiting(allTodos(s).filter((d) => d.ws === null), land).filter((d) => !waitsToLand(d.data as Todo, land));
  const tasks = dueTasks(mine, ctx, extra);
  const own = new Set((rec?.list ?? []).filter((r) => r.task && r.on).map((r) => r.task!));
  const nags = dueNagItems(tasks, rec, red, ctx, { ownTaskReminders: own });
  const { items: p1, rings } = dueP1Items(tasks, rec, red, ctx, { lead: p1LeadOf(settingsData(s), rec, red) });
  last = { items: [...nags, ...p1] };
  return { nags, p1, rings };
}
/** A worked out item from the last plan (the iPhone's waiting pushes for it are cleared on Done), null when unknown. */
export function dueItemOf(id: string): PlanItem | null { return last.items.find((x) => x.id === id) ?? null; }
/** The task behind a worked out item from the last plan (Done on a nag ticks it), null for a P1 alarm or an unknown id. */
export function dueTaskOf(id: string): string | null { return autoTask(last.items, id); }

// ---------- your own Priority 1 clock (Todo.p1Since) ----------
let stamping = false;
/** Break-it 1.75: the moment tasks due on today's date came in (core/scheduled.ts schedCut): the earlier of the calendar day's
 *  start (in the Tab list's zone) and the start of the person's day, whichever of the two is that date. */
function landedAt(s: Snapshot, now: number, land: string): { landStart?: number; landDay?: string } {
  const cut = schedCut(land), tz = overdueZone(settingsData(s).tmHomeTz), w = wall(now, tz);
  const wallDay = `${w.y}-${String(w.mo).padStart(2, "0")}-${String(w.d).padStart(2, "0")}`;
  const at: number[] = [];
  if (cut === wallDay) at.push(zonedToTs(w.y, w.mo, w.d, 0, 0, tz));
  if (cut === land) at.push(dayStartAt(now, dayRuleOf(s)));
  return at.length ? { landStart: Math.min(...at), landDay: cut } : {};
}
/** After every change of your tasks: each one off Priority 1 gets its own 24 hour start, whether or not it is shared. */
export function stampP1Own(s: Snapshot) {
  if (stamping || s.status !== "unlocked" || s.role !== "owner" || s.userId === "ps-overlay" || s.userId === "dev") return;
  if (s.syncing || !(s.lastSync || s.local)) return;   // never on a list that has not really come yet
  if (syncStale()) return;   // P1 vanish: lastSync is the saved one at open, so also wait for this session's first download
  const now = Date.now();
  // Master 1.75: a scheduled task gets no clock until its day; on that day it starts when the day started (core/scheduled.ts).
  const on = scheduledOn(), day = landDayNow(s, now);
  // Master 1.90: whatever the switch says, a task that waits (a client do date, fix A; a Send to marker, core/scheduled.ts) gets no clock
  // until it lands. The landing start time stays a switch on rule, as before.
  const todo = p1OwnStamps(allTodos(s).filter((d) => d.ws === null), now, {
    waits: (t) => waitsToLand(t as Parameters<typeof waitsToLand>[0], day), ...(on ? landedAt(s, now, day) : {}),
  });
  if (!todo.length) return;
  stamping = true;
  void (async () => { for (const x of todo.slice(0, 60)) await updateTodo(x.id, { p1Since: x.p1Since }); })()
    .catch(() => { /* tried again at the next change */ }).finally(() => { stamping = false; });
}
