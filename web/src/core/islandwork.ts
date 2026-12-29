// What the Dynamic Island is told about the task being worked on (Master 1.80): the check-ins (core/islandprogress.ts) and the
// timer or stopwatch (core/islandclock.ts). Pure, so tests/islandwork.test.ts drives it the way src/island.ts does: Start or
// Working on (settings.workingIds), the Time spent clock (core/timeest.ts live records), a controlled clock, and fictional tasks.
// src/island.ts only gathers the inputs and sends the result.
import type { Settings, Todo } from "./model";
import { workingIdsOf } from "./model.ts";
import { islandPrefs } from "./island.ts";
import { awaySpans, cleanTe, foldTime, isRunning, overlapMs, roundStart, spentMs } from "./timeest.ts";
import { progressIsland, timerMin, workStart, type ProgressIsland } from "./islandprogress.ts";
import { clockIsland, clockPrefs, type ClockIsland } from "./islandclock.ts";
import type { TaskTimes } from "./checkin.ts";

export interface WorkIn {
  st: Partial<Settings>;
  /** A record by id (a task), as the vault holds it. */
  doc: (id: string) => { kind: string; data: unknown } | undefined;
  /** The Time spent live records (kind TE_KIND, t "live"), only while Time spent is on. */
  liveRecs: { id: string; data: unknown }[];
  /** The island's own task (core/island.ts islandState) and its mode. */
  shown: { mode: string; task: { id: string; title: string; dim: boolean } | null };
  /** The active tasks' local clocks (core/islandprogress.ts localProgressClock). */
  sessionStarts: ReadonlyMap<string, number>;
  now: number;
  /** feature("island-progress"), feature(TE_FEATURE), and Do Not Disturb muting the island pop now. */
  progressOn: boolean;
  teOn: boolean;
  quiet: boolean;
  /** Master 1.87: the shown task's earlier times for its check-in card (core/checkin.ts taskTimes), or null. */
  hist?: TaskTimes | null;
}
export interface WorkOut { progress: ProgressIsland | null; clock: ClockIsland | null }

/** The working list after Start (active true: first, so the island names it), the Working on toggle (start: last) or Stop.
 *  core/actions.ts setWorkingOn writes exactly this. */
export function workingNext(ids: readonly string[], id: string, start: boolean, active?: boolean): string[] {
  const rest = ids.filter((x) => x !== id);
  return start ? active === true ? [id, ...rest] : [...rest, id] : rest;
}

/** The ids the local check-in clock keeps: the tasks marked as working that are still open. */
export function activeIds(st: Partial<Settings>, doc: WorkIn["doc"]): string[] {
  return workingIdsOf(st).filter((id) => {
    const d = doc(id);
    return d?.kind === "todo" && !(d.data as Todo).done && !(d.data as Todo).clearedAt;
  });
}

export function islandWork(i: WorkIn): WorkOut {
  const task = i.shown.task;
  if (!task || task.dim || i.shown.mode === "off" || !i.progressOn) return { progress: null, clock: null };
  const trackOn = cleanTe(i.st.timeEst).track && i.teOn;
  const live = foldTime(trackOn ? i.liveRecs : []).live;
  const running = trackOn && isRunning(live, task.id);
  const d = i.doc(task.id);
  const todo = d?.kind === "todo" ? (d.data as Todo) : undefined;
  const away = awaySpans(i.st.awayLog), since = i.sessionStarts.get(task.id);
  const prefs = islandPrefs(i.st.island);
  const cp = clockPrefs(i.st.islandClock, prefs.progress.look);
  const input = {
    prefs: prefs.progress, featureOn: i.progressOn, trackOn,
    task, todo, spent: running ? spentMs(live, task.id, i.now, away) : null, round: running ? roundStart(live, task.id) : null,
    session: since === undefined ? undefined : { since, spent: i.now - since - overlapMs([[since, i.now]], away) },
    now: i.now, quiet: i.quiet, dndHold: cp.dndHold, privateMode: i.st.privateMode === true, hist: trackOn ? i.hist ?? null : null,
  };
  const w = workStart(input);
  // The timer counts down only from recorded time (as the check-ins' timer always has); the stopwatch counts any work.
  const clock = w ? clockIsland(cp, { id: task.id, since: w.since, est: w.tracking ? timerMin(todo) : 0 }) : null;
  return { progress: progressIsland(input), clock };
}
