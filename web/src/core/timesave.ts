// Time spent, the saving half (PS 1.65; the rules are core/timeest.ts). Runs on the page that holds the vault (PS: the main window,
// the website, the phone): core/actions.ts calls it when Working on changes and on every tick, src/pomodoro.ts when a Pomodoro
// phase ends, and the Start button in a task's menu or Edit (from the Tab list as a "looks" patch { timeOp }).
//
// Every write goes through one lane, built on the newest copy, to the person's own fixed records (kind "ttime": one live record,
// one per month), owner only and sealed with the vault key; two devices merge (setMerger in core/actions.ts). Nothing goes to the
// G Squad, the hub or anyone else, and nothing here ever waits on the caller: a tick or a click is never slowed down by it.
import type { Todo } from "./model";
import { docs, put, remove, vaultStore, type Snapshot } from "./vault";
import { settingsData } from "./select";
import { feature } from "./features";
import { overdueZone } from "./overdue";
import * as T from "./timeest";
import { setWorkingOn } from "./actions";

const can = (s: Snapshot) => s.status === "unlocked" && s.role === "owner" && !!s.userId && s.userId !== "ps-overlay";
/** Time spent is being measured for this person here (the feature, and Settings, Your list, Time spent). */
export function trackOn(s: Snapshot = vaultStore.get()): boolean {
  return can(s) && feature("time-estimates") && T.cleanTe(settingsData(s).timeEst).track;
}
/** Estimates are on (the feature, and Settings, Your list, Time estimates). */
export function estOn(s: Snapshot = vaultStore.get()): boolean {
  return s.status === "unlocked" && feature(T.TE_FEATURE) && T.cleanTe(settingsData(s).timeEst).est;
}
const zone = (s: Snapshot) => overdueZone(settingsData(s).tmHomeTz);

let lane: Promise<void> = Promise.resolve();
/** Background timing is best effort. An explicit planner save also confirms its clock write. */
function inLane(job: () => Promise<void>, confirm = false): Promise<void> {
  const p = lane.then(job);
  lane = p.catch(() => {});
  return confirm ? p : lane;
}

async function writeLive(s: Snapshot, live: T.TLive, ids: string[], expectedAccount?: string) {
  const id = T.teRecId(s.userId!, "live");
  const now = Date.now();
  const exists = (tid: string) => { const d = s.docs.get(tid); return !!d && d.kind === "todo" && !(d.data as Todo).clearedAt; };
  await put(T.TE_KIND, T.dropGone(T.pruneLive(live, now), exists, now), { id, ws: null, expectedAccount });
  for (const old of ids) if (old !== id) await remove(old, expectedAccount);   // a copy under another id (never expected, kept tidy)
}
/** Change the live record: `f` gets the newest one and gives back the new one, or null for no change. */
function changeLive(f: (l: T.TLive, s: Snapshot) => T.TLive | null, account = vaultStore.get().userId, check?: () => void): Promise<void> {
  return inLane(async () => {
    check?.();
    const s = vaultStore.get();
    if (s.userId !== account || !trackOn(s)) return;
    const { live, liveIds } = T.foldTime(docs(T.TE_KIND, null));
    const next = f(live, s);
    if (next) await writeLive(s, next, liveIds, check ? account ?? undefined : undefined);
  }, !!check);
}

/** Working on, or Start: the task's clock starts (already running: nothing). */
export function clockStart(id: string, title?: string, account?: string, check?: () => void): Promise<void> {
  return changeLive((l, s) => {
    const d = s.docs.get(id);
    if (!d || d.kind !== "todo" || (d.data as Todo).done || (d.data as Todo).clearedAt) return null;
    return T.startClock(l, id, title ?? (d.data as Todo).title, Date.now());
  }, account, check);
}
/** Working on taken off, or Stop. */
export function clockStop(id: string, account?: string): Promise<void> {
  return changeLive((l) => T.stopClock(l, id, Date.now()), account);
}
/** Working on cleared for every task. */
export function clockStopAll(account?: string): Promise<void> {
  return changeLive((l) => {
    let out: T.TLive | null = null;
    for (const id of T.runningIds(l)) out = T.stopClock(out ?? l, id, Date.now()) ?? out;
    return out;
  }, account);
}

/** A tick: what the round took goes into its month, the clock is cleared. A task never started records nothing. */
export function clockFinish(id: string, at?: number): Promise<void> {
  return inLane(async () => {
    const s = vaultStore.get();
    if (!trackOn(s)) return;
    const d = s.docs.get(id);
    const t = d?.kind === "todo" ? (d.data as Todo) : null;
    if (!t || t.example) return;
    // The tick's own time (the task's doneAt) when it is the tick just made: then this device and one that catches the tick later
    // (lookTicked) write the very same finish key, and the merge keeps one, never two.
    const tickAt = t.done && t.doneAt ? Date.parse(t.doneAt) : Number.NaN;
    const now = at ?? (Number.isFinite(tickAt) && Math.abs(Date.now() - tickAt) < 60_000 ? tickAt : Date.now()), st = settingsData(s);
    const all = T.foldTime(docs(T.TE_KIND, null));
    if (at !== undefined && !T.isRunning(all.live, id)) return;   // a catch up (below) that another device or tick already did
    const f = T.finishClock(all.live, id, now, T.awaySpans(st.awayLog));
    if (f.minutes === null) return;
    await writeLive(s, f.live, all.liveIds);
    if (f.minutes < 1) return;   // under a minute: a tick straight after a start, not a real time
    const mo = T.monthOf(now, zone(s));
    const had = all.months.get(mo);
    const rec = T.addDone(had?.rec ?? null, mo, id, { n: (t.title || f.title).replace(/\s+/g, " ").trim().slice(0, T.TL.title), m: f.minutes, e: T.cleanEst(t.est) ?? 0, at: now });
    const recId = T.teRecId(s.userId!, mo);
    await put(T.TE_KIND, rec, { id: recId, ws: null });
    for (const old of had?.ids || []) if (old !== recId) await remove(old);
    await relearnIn(vaultStore.get());   // PS 1.77: a new real time, so the learned expected times may move
  });
}

/** PS 1.77: every open task whose expected time is PS's to set gets the one learned from its real times (core/timeest.ts relearn):
 *  5 or more clean finishes, else none. Own times are never touched. Runs in the lane, after a finish and once when the vault opens
 *  (then at most every 6 hours), only where the vault is held and estimates and time spent are on. */
async function relearnIn(s: Snapshot) {
  if (!trackOn(s) || !estOn(s)) return;
  const { months } = T.foldTime(docs(T.TE_KIND, null));
  const done = T.allDone([...months.values()].map((m) => m.rec));
  const tasks = [...s.docs.values()].filter((d) => d.kind === "todo").map((d) => ({ id: d.id, data: d.data as Todo }));
  for (const p of T.relearn(tasks, done)) {
    const d = vaultStore.get().docs.get(p.id);
    if (d?.kind !== "todo") continue;
    const t = d.data as Todo;
    if (T.estOwner(t) === "own") continue;   // picked meanwhile: his own time wins
    await put<Todo>("todo", { ...t, est: p.est, estBy: p.estBy }, { id: p.id, ws: null });
  }
}
let relearnAt = 0;
const RELEARN_EVERY_MS = 6 * 3_600_000;
export function relearnNow(): Promise<void> { relearnAt = Date.now(); return inLane(() => relearnIn(vaultStore.get())); }
/** An untick: the last finish (within 12 hours) is taken back and its minutes carry over to the next tick. */
export function clockUntick(id: string): Promise<void> {
  return inLane(async () => {
    const s = vaultStore.get();
    if (!trackOn(s)) return;
    const now = Date.now();
    const all = T.foldTime(docs(T.TE_KIND, null));
    const last = T.lastDoneOf([...all.months.values()].map((m) => m.rec), id, now);
    if (!last) return;
    const m = all.months.get(last.mo)!;
    await put(T.TE_KIND, T.undoDone(m.rec, last.key, now), { id: T.teRecId(s.userId!, last.mo), ws: null });
    await writeLive(s, T.carryBack(all.live, id, last.d.m, now), all.liveIds);
  });
}

/** A task ticked on another device that had not seen its clock start yet: the clock here is finished as of that tick (or just
 *  stopped), so it never runs on for days. Looked at after vault changes, a moment later, only while a clock is running. Two devices
 *  doing it make the same records (the same finish key), so the merge keeps one. */
let lookTimer: ReturnType<typeof setTimeout> | null = null;
function lookTicked() {
  lookTimer = null;
  const s = vaultStore.get();
  if (!trackOn(s)) return;
  const { live } = T.foldTime(docs(T.TE_KIND, null));
  if (!T.runningIds(live).length) return;
  const doneAt = (id: string) => {
    const d = s.docs.get(id);
    const t = d?.kind === "todo" ? (d.data as Todo) : null;
    if (!t?.done || !t.doneAt) return null;
    const ms = Date.parse(t.doneAt);
    return Number.isFinite(ms) ? ms : null;
  };
  const now = Date.now();
  let later = Infinity;
  for (const x of T.tickedElsewhere(live, doneAt)) {
    // The device that ticked may have had the clock after all: its own finish (under its own key) reaches this one with the tick or
    // just after. Only a tick older than TICK_GRACE_MS with the clock still running here is one that recorded nothing.
    if (now - x.at < TICK_GRACE_MS) { later = Math.min(later, x.at + TICK_GRACE_MS - now); continue; }
    if (x.how === "finish") void clockFinish(x.id, x.at);
    else void changeLive((l) => T.stopClock(l, x.id, Math.max(Date.now(), x.at)));
  }
  if (later !== Infinity && lookTimer === null) lookTimer = setTimeout(lookTicked, later + 500);
}
const TICK_GRACE_MS = 2 * 60_000;
if (typeof window !== "undefined") vaultStore.subscribe(() => {
  if (lookTimer === null) lookTimer = setTimeout(lookTicked, 1500);
  // PS 1.77: the learned expected times, once the vault is open and then at most every 6 hours (a daily task learns again on its new day).
  if (Date.now() - relearnAt > RELEARN_EVERY_MS && trackOn() && estOn()) { relearnAt = Date.now(); setTimeout(() => void inLane(() => relearnIn(vaultStore.get())), 4000); }
});

/** A Pomodoro phase changed on this device (src/pomodoro.ts): the phase that ended becomes a piece, with the tasks worked on. */
export function notePomo(was: Parameters<typeof T.pomoPiece>[0], next: Parameters<typeof T.pomoPiece>[1], working: string[]): void {
  const piece = T.pomoPiece(was, next, Date.now(), working);
  if (piece) void changeLive((l) => T.addPomo(l, piece, Date.now()));
}

/** The Start and Stop buttons (a task's menu and Edit), here or from the Tab list. */
export type TimeOp = { op: "start" | "stop"; id: string };
export function cleanTimeOp(v: unknown): TimeOp | null {
  const o = v && typeof v === "object" ? v as Record<string, unknown> : null;
  return o && (o.op === "start" || o.op === "stop") && typeof o.id === "string" && o.id.length <= 64 ? { op: o.op, id: o.id } : null;
}
export const runTimeOp = (o: TimeOp) => setWorkingOn(o.id, o.op === "start").catch(() => {});

/** Learning, for a new task: the learned time of tasks with the same or a very similar name (PS 1.77: at least 5 clean finishes), or null. */
export function learnedEst(title: string, s: Snapshot = vaultStore.get()): number | null {
  if (!estOn(s) || s.status !== "unlocked") return null;
  const { months } = T.foldTime(docs(T.TE_KIND, null));
  return T.learnedFor(T.allDone([...months.values()].map((m) => m.rec)), title).min;   // PS 1.77: 5 or more clean finishes, else none
}
