// Time spent, the saving half (Master 1.65; the rules are core/timeest.ts). Runs on the page that holds the vault (Master: the main window,
// the website, the phone): core/actions.ts calls it when Working on changes and on every tick, src/pomodoro.ts when a Pomodoro
// phase ends, and the Start button in a task's menu or Edit (from the Tab list as a "looks" patch { timeOp }).
//
// Every write goes through one lane, built on the newest copy, to the person's own fixed records (kind "ttime": one live record,
// one per month), owner only and sealed with the vault key; two devices merge (setMerger in core/actions.ts). Nothing goes to the
// G Squad, the hub or anyone else, and nothing here ever waits on the caller: a tick or a click is never slowed down by it.
import type { Todo } from "./model";
import { docs, put, remove, unlockToken, vaultStore, type Snapshot } from "./vault";
import { settingsData } from "./select";
import { feature } from "./features";
import { overdueZone } from "./overdue";
import * as T from "./timeest";
import * as R from "./intelrec";
import * as IS from "./intelsave";
import { setWorkingOn } from "./actions";
import { cleanGroups } from "./groups";
import { cleanPages, pageOfTask } from "./lists";
import { pomoPrefs } from "./pomodoro";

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
/** Master 1.91 Master Intelligence (core/intelrec.ts): the recorder runs only with Time spent on AND Settings, Your list, Next task
 *  suggestions on (on by default, a saved Off stays off). Off: nothing of its own is read or written. */
export function intelOn(s: Snapshot = vaultStore.get()): boolean {
  return trackOn(s) && R.recorderOn(settingsData(s));
}
/** The vault session for the recorder (core/intelsave.ts): a new one on every lock, unlock, sign out, account switch and every
 *  turn of the setting, so a write captured before any of them is never made after it. */
let session = 0, sessionKey = "";
function sessionNow(): number {
  const s = vaultStore.get(), key = `${s.status}|${s.role}|${s.userId}|${s.status === "unlocked" ? intelOn(s) : false}`;
  if (key !== sessionKey) { sessionKey = key; session++; }
  return session;
}
/** Master 1.91 r1 (review 1): the vault session of a Time spent write, whatever the suggestions setting: a new one on every lock,
 *  unlock, sign out and account switch (core/vault.ts unlockToken names the unlock). A finish, an untick and its carry are bound
 *  to the owner and session they were made in, and every write of theirs is refused by the vault after either changes. */
let tSession = 0, tKey = "";
function timeSession(): number {
  const s = vaultStore.get(), key = `${s.status}|${s.role}|${s.userId}|${s.status === "unlocked" ? unlockToken() ?? "" : ""}`;
  if (key !== tKey) { tKey = key; tSession++; }
  return tSession;
}
type TimeBind = { account: string; session: number };
function bindTime(): TimeBind | null { const s = vaultStore.get(); return can(s) ? { account: s.userId!, session: timeSession() } : null; }
const boundNow = (b: TimeBind) => { const s = vaultStore.get(); return can(s) && s.userId === b.account && timeSession() === b.session; };
const guardOf = (b: TimeBind) => ({ expectedAccount: b.account, current: () => boundNow(b) });
if (typeof window !== "undefined") vaultStore.subscribe(() => { sessionNow(); timeSession(); });
const intelDeps: IS.SaveDeps = {
  get: () => vaultStore.get(),
  enabled: (s) => intelOn(s as Snapshot),
  session: sessionNow,
  // Master 1.91 r1 (review 4): a recorder write is dropped when its session ends while it is on its way, never kept for later.
  put: (kind, data, o) => put(kind as typeof R.INTEL_KIND, data, { ...o, drop: true }),
  remove: (id, account, current, seen) => remove(id, account, current, true, seen),
  recId: (account, what) => T.teRecId(account, what),
  now: () => Date.now(),
};

let lane: Promise<void> = Promise.resolve();
/** Resolves once every Time spent write queued so far has run (tests/timesave-r3.test.ts waits on the real lane with it). */
export function timeIdle(): Promise<void> { return lane.then(() => {}); }
/** Background timing is best effort. An explicit planner save also confirms its clock write. */
function inLane(job: () => Promise<void>, confirm = false): Promise<void> {
  const p = lane.then(job);
  lane = p.catch(() => {});
  return confirm ? p : lane;
}

async function writeLive(s: Snapshot, live: T.TLive, ids: string[], expectedAccount?: string, current?: () => boolean) {
  const id = T.teRecId(expectedAccount ?? s.userId!, "live");
  const now = Date.now();
  const exists = (tid: string) => { const d = s.docs.get(tid); return !!d && d.kind === "todo" && !(d.data as Todo).clearedAt; };
  const seen = copiesSeen(ids.filter((x) => x !== id));   // Master 1.91 r2: the copies as they were folded, before any wait
  await put(T.TE_KIND, T.dropGone(T.pruneLive(live, now, pendingTicks(s, live)), exists, now), { id, ws: null, expectedAccount, current });
  await removeCopies(seen, expectedAccount, current);   // a copy under another id (never expected, kept tidy)
}
/** Master 1.91 closeout (sweep): completed ticks still waiting for their finish (the task done, its doneAt after its finish mark): what
 *  they will count is kept on the live record whatever its age (T.pruneLive), so a long shutdown never loses it before recovery. */
function pendingTicks(s: Snapshot, live: T.TLive): Map<string, number> {
  const out = new Map<string, number>();
  for (const d of s.docs.values()) {
    if (d.kind !== "todo") continue;
    const t = d.data as Todo, at = t.done && t.doneAt ? Date.parse(t.doneAt) : Number.NaN;
    if (Number.isFinite(at) && at > (live.end[d.id] ?? 0)) out.set(d.id, at);
  }
  return out;
}
/** Master 1.91 closeout (review 1): for core/actions.ts tickTodoNow: which of task `id`'s journal entries are settled (T.untickSettled),
 *  as the records are now; only those may leave the journal in the untick's todo write. */
export function untickSettledFor(id: string): (e: T.Untick) => boolean {
  const f = T.foldTime(docs(T.TE_KIND, null)), months = monthsIn(f), now = Date.now();
  return (e) => T.untickSettled(months, f.live, id, e, now);
}
/** Master 1.91 r2 (review 7): copies of a record under another id, as folded now (no wait since the fold). */
function copiesSeen(ids: string[]): [string, unknown][] {
  const docsNow = vaultStore.get().docs;
  return ids.map((x) => [x, docsNow.get(x)?.data]);
}
/** ...removed only while each is still exactly the copy that was folded into the put that has just been saved: one that changed
 *  since (another device's run or finish merged into it) is kept, and the next write folds it in. The vault checks it again when
 *  the removal is sealed (core/vault.ts remove `seen`). */
async function removeCopies(seen: [string, unknown][], expectedAccount?: string, current?: () => boolean) {
  for (const [old, data] of seen) {
    if (data === undefined || vaultStore.get().docs.get(old)?.data !== data) continue;
    await remove(old, expectedAccount, current, true, data).catch(() => {});
  }
}
/** Change the live record: `f` gets the newest one and gives back the new one, or null for no change. */
function changeLive(f: (l: T.TLive, s: Snapshot) => T.TLive | null, account = vaultStore.get().userId, check?: () => void, bind = false): Promise<void> {
  return inLane(async () => {
    check?.();
    const s = vaultStore.get();
    if (s.userId !== account || !trackOn(s)) return;
    const { live, liveIds } = T.foldTime(docs(T.TE_KIND, null));
    const next = f(live, s);
    if (next) await writeLive(s, next, liveIds, check || bind ? account ?? undefined : undefined);
  }, !!check);
}

/** Working on, or Start: the task's clock starts (already running: nothing). by (Master 1.91): who started it ("t" a click in Master, "a" the
 *  Task API, "r" a routine), kept with the span only while the suggestions are on (core/intelrec.ts). */
export function clockStart(id: string, title?: string, account?: string, check?: () => void, by?: "t" | "a" | "r"): Promise<void> {
  // Master 1.91: the starter is kept only for the session it was clicked in (a start queued across a lock, an account switch or a turn
  // of the setting is kept as a plain start), and such a write is bound to that account.
  const cap = by ? IS.capture(intelDeps) : null;
  const tag = cap && (account === undefined || account === cap.account) ? by : undefined;
  return changeLive((l, s) => {
    const d = s.docs.get(id);
    if (!d || d.kind !== "todo" || (d.data as Todo).done || (d.data as Todo).clearedAt) return null;
    return T.startClock(l, id, title ?? (d.data as Todo).title, Date.now(), tag && cap && IS.isCurrent(intelDeps, cap) ? tag : undefined);
  }, cap?.account ?? account, check, !!cap);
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

/** A tick: what the round took goes into its month, the clock is cleared. A task never started records nothing. tap (Master 1.91): a
 *  click in Master ticked it (the Tab list, the island, the task map), for the suggestions' recorder; anything else is not a click.
 *  at: a catch up of a tick made elsewhere or never finished (recoverTime), that tick's own time. */
export function clockFinish(id: string, at?: number, tap = false): Promise<void> {
  // Master 1.91: the recorder's vault session, captured with the tick itself; a job that runs after a lock, an account switch or a
  // turn of the setting records nothing (core/intelsave.ts isCurrent).
  const tickCap = IS.capture(intelDeps);
  const b = bindTime();   // Master 1.91 r1 (review 1): this owner and session, with the setting on or off
  // Master 1.91 r1 (manager, retry edge): the completion this finish is for, by its own time (the task's doneAt, read now, with the
  // tick just written; a catch up names it). It is the finish key on every try, however late the job runs (a phone tap, a busy
  // lane), so a direct finish and a later catch up of the same tick write ONE finish. Who ticked it stays a separate field.
  const d0 = vaultStore.get().docs.get(id), t0 = d0?.kind === "todo" ? (d0.data as Todo) : null;
  const tickAt = at ?? (t0?.done && t0.doneAt ? Date.parse(t0.doneAt) : Number.NaN);
  return inLane(async () => {
    if (!b || !boundNow(b)) return;
    const s = vaultStore.get();
    if (!trackOn(s)) return;
    const cap = tickCap && IS.isCurrent(intelDeps, tickCap) ? tickCap : null;
    const d = s.docs.get(id);
    const t = d?.kind === "todo" ? (d.data as Todo) : null;
    if (!t || t.example) return;
    // The tick's own time (the task's doneAt): this device and one that catches the tick later write the very same finish key,
    // and the merge keeps one, never two. Master 1.91 r1: never a new key. No valid completion (no doneAt, one ahead of this clock),
    // or one taken back or replaced since (the task unticked, or ticked again: another doneAt): nothing is written.
    const doneNow = t.done && t.doneAt ? Date.parse(t.doneAt) : Number.NaN;
    if (!Number.isFinite(tickAt) || tickAt <= 0 || tickAt > Date.now() + 60_000 || doneNow !== tickAt) return;
    await finishOne(b, id, tickAt, t, cap, tap && at === undefined, at !== undefined);
    await relearnIn(vaultStore.get());   // Master 1.77: a new real time, so the learned expected times may move
  });
}

const monthsIn = (f: ReturnType<typeof T.foldTime>) => [...f.months.values()].map((m) => m.rec);
/** Master 1.91 r3: every task's untick journal (Todo.tu), as the vault holds it now. */
function journals(): { id: string; tu: T.Untick[] }[] {
  const out: { id: string; tu: T.Untick[] }[] = [];
  for (const d of vaultStore.get().docs.values()) if (d.kind === "todo") { const tu = T.cleanTu((d.data as Todo).tu); if (tu.length) out.push({ id: d.id, tu }); }
  return out;
}
/** The live record now, with any untick's carry applied from what is durable (T.withCarry: idempotent). */
function liveNow() {
  const f = T.foldTime(docs(T.TE_KIND, null));
  return { f, live: T.withCarry(f.live, monthsIn(f), Date.now(), journals()) };
}
/** Master 1.91 r2: the month a finish belongs to: the month already holding its key, if any (so a zone or month edge never puts one
 *  finish in two months), else the month of its tick in the person's zone. */
function monthFor(f: ReturnType<typeof T.foldTime>, key: string, at: number): string {
  return T.monthsWith(monthsIn(f), key)[0]?.mo ?? T.monthOf(at, zone(vaultStore.get()));
}
/** The finish `key` as every copy of it holds it now (joined), with the month it is in; null when none does. */
function heldOf(f: ReturnType<typeof T.foldTime>, key: string): { mo: string; d: T.TDone } | null {
  const all = T.monthsWith(monthsIn(f), key);
  return all.length ? { mo: all[0].mo, d: all.slice(1).reduce((a, x) => T.mergeDone(a, x.d), all[0].d) } : null;
}
/** Master 1.91 r3: the month already holds all of `d` (its intervals and carry, or with none its minutes). */
function holds(held: T.TDone | null, d: T.TDone): boolean {
  if (!held) return false;
  const next = T.mergeDone(held, d);
  return next.m === held.m && (next.c ?? 0) === (held.c ?? 0) && JSON.stringify(next.w ?? null) === JSON.stringify(held.w ?? null)
    && (next.f ?? 0) === (held.f ?? 0) && !!next.rc === !!held.rc && JSON.stringify(next.ss ?? null) === JSON.stringify(held.ss ?? null);   // closeout: its floor, mark and spans too
}
/** The finish `key` written into month `mo` (a new one, or one that grew), folded right before its put, then the copies of that
 *  month under other ids removed while unchanged. */
async function putFinish(b: TimeBind, mo: string, key: string, d: T.TDone) {
  const g = guardOf(b);
  const had = T.foldTime(docs(T.TE_KIND, null)).months.get(mo);
  const recId = T.teRecId(b.account, mo);
  const seen = copiesSeen((had?.ids ?? []).filter((x) => x !== recId));
  await put(T.TE_KIND, T.putDone(had?.rec ?? null, mo, key, d), { id: recId, ws: null, ...g });
  await removeCopies(seen, g.expectedAccount, g.current);
}
const titleOf = (id: string, fallback = "") => {
  const t = vaultStore.get().docs.get(id)?.data as Todo | undefined;
  return { n: (t?.title || fallback).replace(/\s+/g, " ").trim().slice(0, T.TL.title), e: T.cleanEst(t?.est) ?? 0 };
};

/** Master 1.91 r2/r3: one completion finished, step by step, each step safe to repeat (a crash after any of them is finished by the
 *  next try, recoverTime):
 *   0. the task's unticks (its journal) applied first, and its previous finish made whole (settleFin), so a carry is counted by
 *      the one finish its untick belongs to and never as well as the finish it took back;
 *   1. the month holds the finish under its key with exactly the measured work the live record gives now (its intervals and carry;
 *      two copies join interval by interval);
 *   2. the live record then consumes exactly that work (the spans begun by the tick, the carry the same rule counted), read in the
 *      same moment as the check, with no wait in between; anything that reached it during the month put is checked again (step 1)
 *      first. Later work stays. A finish already consumed (the task's mark at or after the tick) is done.
 *  The suggestions' run is built from that same consumed read (its spans, starters and minutes), never from an earlier one. */
async function finishOne(b: TimeBind, id: string, tickAt: number, t: Todo, cap: IS.Capture | null, tap: boolean, catchup: boolean) {
  const g = guardOf(b), st = settingsData(vaultStore.get()), away = T.awaySpans(st.awayLog), key = T.doneKey(id, tickAt);
  await applyJournal(b, id);
  await settleFin(b, id, away);
  const first = liveNow();
  if ((first.live.end[id] ?? 0) >= tickAt) return;
  const f0 = T.finishClock(first.live, id, tickAt, away);
  if (f0.minutes === null) return;   // nothing was timed for it
  const mo = monthFor(first.f, key, tickAt);
  const { n, e } = titleOf(id, f0.title);
  let consumed: { live: T.TLive; minutes: number; mo: string } | null = null;
  await IS.afterTimeSpent(async () => {
    for (let i = 0; i < 4; i++) {
      const now = liveNow();
      if ((now.live.end[id] ?? 0) >= tickAt) return;   // consumed meanwhile (another device finished the same tick)
      const p = T.finishParts(now.live, id, tickAt, away);
      const d: T.TDone = { n, m: T.doneMin(p.w, p.c), e, at: tickAt, w: p.w, c: p.c, ss: p.ss };
      const held = heldOf(now.f, key);
      if (d.m >= 1 && !holds(held?.d ?? null, d)) {   // step 1: written, or grown by what reached it meanwhile; then checked again
        if (i === 3) return;   // still moving: the next try finishes it (recoverTime)
        await putFinish(b, held?.mo ?? mo, key, d);
        continue;
      }
      // Step 2, in the same moment as the check above.
      await writeLive(vaultStore.get(), T.consumeFinish(now.live, id, tickAt, away), now.f.liveIds, g.expectedAccount, g.current);
      consumed = { live: now.live, minutes: d.m, mo: held?.mo ?? mo };
      return;
    }
  }, cap ? () => recordConsumed(cap, consumed, { id, title: t.title || f0.title, f: tickAt, tap, catchup, scheduled: R.hasSchedule(t), t }) : null);
}
/** The suggestions' run of a finish, from exactly what it consumed (Master 1.91 r3, review 5); none under a minute. */
function recordConsumed(cap: IS.Capture, c: { live: T.TLive; minutes: number; mo: string } | null,
  i: { id: string; title: string; f: number; tap: boolean; catchup: boolean; scheduled: boolean; t: Todo }): Promise<unknown> {
  if (!c || c.minutes < 1) return Promise.resolve(false);
  const s0 = vaultStore.get();
  return IS.recordRun(intelDeps, cap, { id: i.id, title: i.title, live: c.live, f: i.f, minutes: c.minutes, tap: i.tap, catchup: i.catchup,
    scheduled: i.scheduled, page: pageOf(s0, i.t), tz: zone(s0), mo: c.mo });
}
/** Master 1.91 r3 (review 4, 5): the task's last finish made whole: spans that reached it late (another device's interval merged in after
 *  it) and another device's finish of the same tick (its intervals, joined by the live merge) are written into its month entry,
 *  interval by interval, until the month holds every interval the ledger holds; only then are the late spans consumed. Every time
 *  that changes the finish, the suggestions' saved run of it is corrected (its minutes) and disqualified, under the recorder's own
 *  guards. Repeats safely; nothing is consumed before the month holds it. */
async function settleFin(b: TimeBind, id: string, away: T.Span[]) {
  const g = guardOf(b);
  for (let i = 0; i < 6; i++) {
    // Every pass starts from one fresh fold of the live record and the months; nothing is awaited between it and the write built
    // from it (Master 1.91 retest 2, review 5): after any write this pass makes, it starts again from a fresh fold.
    if (!boundNow(b)) return;
    const now = liveNow();
    const r = T.reconcileLate(now.live, id, away);
    const l = r?.live ?? now.live, f = l.fin?.[id];
    if (!f || f.at !== (l.end[id] ?? 0)) return;
    const key = T.doneKey(id, f.at), held = heldOf(now.f, key);
    const { n, e } = titleOf(id, l.run[id]?.n ?? held?.d.n ?? "");
    const d0: T.TDone = { n, m: Math.round(T.finMs(f) / 60_000), e, at: f.at, ...(f.w ? { w: f.w, c: f.c ?? 0 } : {}), ss: [...new Set(f.sp.map(([a]) => a))].sort((a, b) => a - b) };
    // Master 1.91 closeout (review 5): an interval reached this finish after it was saved (a late span, another device's): what it
    // counted changed, even at the same minutes, so it is marked (rc) and its run is never compared.
    const changed = !!r || ((d0.m >= 1 || !!held) && !holds(held?.d ?? null, d0));
    if (!changed) return;
    if (i === 5) return;   // still moving: the next recovery finishes it
    // Master 1.91 retest (review 5): the mark a 1.90 month update cannot drop, first; then a fresh fold (another device's change may
    // have arrived while it was saved).
    if (!now.f.fix.rec.r[key]) { await markFixed(b, key); continue; }
    const d: T.TDone = { ...d0, rc: 1 };
    if ((d.m >= 1 || held) && !holds(held?.d ?? null, d)) {
      await putFinish(b, held?.mo ?? monthFor(now.f, key, f.at), key, d);
      const after = heldOf(T.foldTime(docs(T.TE_KIND, null)), key);
      const cap = IS.capture(intelDeps);
      if (cap && after) await IS.correctRun(intelDeps, cap, key, after.d.m).catch(() => false);
      continue;
    }
    // The mark and the month already hold all of it (this pass made no write): the late spans are consumed from this same fold, the
    // put admitted with no wait since it (its copies under other ids are taken from this fold too, writeLive).
    if (r) await writeLive(vaultStore.get(), r.live, now.f.liveIds, g.expectedAccount, g.current);
    return;
  }
}

/** Master 1.91 retest (review 5): finish `key` recorded as corrected in the corrected finishes' own record (T.TFix), folded right before its
 *  put; marks past their time are let go at the same write, copies under other ids removed while unchanged. Time spent bookkeeping:
 *  written with the suggestions on or off (it holds no run and nothing of the suggestions). */
async function markFixed(b: TimeBind, key: string) {
  const g = guardOf(b), f = T.foldTime(docs(T.TE_KIND, null)), now = Date.now();
  if (f.fix.rec.r[key]) return;
  const recId = T.teRecId(b.account, "fix");
  const r: Record<string, number> = {};
  for (const [k, t] of Object.entries(f.fix.rec.r)) if (now - t <= T.FIX_KEEP_MS) r[k] = t;
  r[key] = now;
  const seen = copiesSeen(f.fix.ids.filter((x) => x !== recId));
  await put(T.TE_KIND, { t: "fix", v: 1, at: now, r }, { id: recId, ws: null, ...g });
  await removeCopies(seen, g.expectedAccount, g.current);
}

/** Master 1.77: every open task whose expected time is Master's to set gets the one learned from its real times (core/timeest.ts relearn):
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
/** An untick (Master 1.91 r3, review 1 to 3). core/actions.ts tickTodoNow writes the untick and its journal (Todo.tu: the completion
 *  taken back, by its doneAt, and the untick's own event time) in ONE encrypted todo write; this applies it, and recoverTime applies
 *  it again after a close, a lock or a busy lane, until it holds. For each journal entry, each step safe to repeat:
 *   1. the finish of exactly that completion (its key, in whichever months hold it), only within the released 12 hours of the
 *      untick's own time, gets its tombstone with that time;
 *   2. its carry (its minutes, at the untick's own time) is on the live record, and the spans the finish counted are consumed if a
 *      crash left them (one carry, never the spans too). The carry belongs to the task's next finish after the untick (T.carryFor).
 *  No finish for that completion (never timed, or its finish was skipped, or older than 12 hours): the history is left alone. */
export function clockUntick(id: string): Promise<void> {
  // Master 1.91: the recorder's vault session, captured with the tick itself; a job that runs after a lock, an account switch or a
  // turn of the setting records nothing (core/intelsave.ts isCurrent).
  const tickCap = IS.capture(intelDeps);
  const b = bindTime();   // Master 1.91 r1 (review 1): this owner and session, with the setting on or off
  return inLane(async () => {
    if (!b || !boundNow(b)) return;
    if (!trackOn(vaultStore.get())) return;
    const cap = tickCap && IS.isCurrent(intelDeps, tickCap) ? tickCap : null;
    let keys: { mo: string; key: string }[] = [];
    await IS.afterTimeSpent(async () => { keys = await applyJournal(b, id); },
      cap ? async () => { for (const k of keys) await IS.undoRunSaved(intelDeps, cap, k); } : null);
  });
}
/** Every untick in the task's journal applied (steps 1 and 2 above). The finishes taken back, by key. */
async function applyJournal(b: TimeBind, id: string): Promise<{ mo: string; key: string }[]> {
  const g = guardOf(b), out: { mo: string; key: string }[] = [];
  const tu = T.cleanTu((vaultStore.get().docs.get(id)?.data as Todo | undefined)?.tu);
  for (const [doneAt, u] of tu) {
    const c = T.completionOf(monthsIn(T.foldTime(docs(T.TE_KIND, null))), id, doneAt, u);
    if (!c) continue;
    out.push({ mo: c.mos[0], key: c.key });
    // Step 1: each month holding the finish, folded right before its put; one already taken back is left as it is.
    for (const mo of c.mos) {
      const m = T.foldTime(docs(T.TE_KIND, null)).months.get(mo);
      if (!m || !m.rec.r[c.key] || m.rec.r[c.key].x) continue;
      await put(T.TE_KIND, T.undoDone(m.rec, c.key, u), { id: T.teRecId(b.account, mo), ws: null, ...g });
    }
    // Step 2: the carry, and what the finish counted consumed if it is still there.
    const now = liveNow();
    let l = now.live;
    if ((l.end[id] ?? 0) < c.d.at) l = T.consumeFinish(l, id, c.d.at, T.awaySpans(settingsData(vaultStore.get()).awayLog));
    if (l !== now.f.live) await writeLive(vaultStore.get(), l, now.f.liveIds, g.expectedAccount, g.current);
  }
  return out;
}

/** Master 1.91: the list page a task shows on (core/lists.ts), for the recorder. */
function pageOf(s: Snapshot, t: Todo): string {
  const st = settingsData(s);
  return pageOfTask(t, new Set(cleanGroups(st.tmGroups).map((g) => g.id)), cleanPages(st.tmPages));
}

/** Master 1.91 r2 (review 2, 4): the recovery, looked at after vault changes (a moment later) and when the vault opens:
 *  - a completed task whose tick has no finish yet (its mark is before the tick) and that has measured work for it: running or
 *    STOPPED spans begun by the tick, Pomodoro work, or a carry: finished as of that tick (its doneAt, the same key as the direct
 *    finish), however long ago it was made (a crash after the tick was saved, a tick made on a device that had not seen the clock);
 *  - a clock started after the tick on a copy that did not know of it: just stopped;
 *  - spans that reached a finish late: added to it (settleFin);
 *  - an untick in a task's journal not fully applied (its finish not taken back, or its carry not on the live record): applied;
 *  - a finish whose month entry holds less than its ledger (another device's intervals, a late span): made whole (settleFin).
 *  A tick younger than TICK_GRACE_MS is left to the device that made it (its own finish reaches this one with the tick). */
let lookTimer: ReturnType<typeof setTimeout> | null = null;
/** An untick whose finish is not taken back yet, or whose carry (not consumed) is not on the stored live record yet. */
function pendingUntick(f: ReturnType<typeof T.foldTime>, live: T.TLive, id: string, doneAt: number, u: number): boolean {
  const c = T.completionOf(monthsIn(f), id, doneAt, u);
  if (!c) return false;
  if (T.monthsWith(monthsIn(f), c.key).some((x) => !x.d.x)) return true;
  if ((f.live.end[id] ?? 0) < c.d.at) return true;
  // The carry on the stored record is only what the screens show (the count is derived from the durable records, T.withCarry):
  // written while it can still count for a tick made now (its 12 hours), never asked for after.
  const stored = f.live.carry[id];
  return u > (live.end[id] ?? 0) && Date.now() - u <= T.TL.carryMs && !(stored && stored[1] >= u);
}
export function recoverTime(): Promise<void> {
  lookTimer = null;
  const s = vaultStore.get();
  if (!trackOn(s)) return Promise.resolve();
  const { f, live } = liveNow();
  const now = Date.now();
  const doneAt = (id: string) => {
    const d = s.docs.get(id);
    const t = d?.kind === "todo" ? (d.data as Todo) : null;
    if (!t?.done || !t.doneAt || t.example) return null;
    const ms = Date.parse(t.doneAt);
    return Number.isFinite(ms) && ms > 0 && ms <= now + 60_000 ? ms : null;   // closeout (sweep): however long ago (the tick decides)
  };
  const jobs: Promise<void>[] = [];
  let later = Infinity;
  // Unticks first (Master 1.91 r3): every task's journal applied again until it holds (it changes nothing once it does). Closeout
  // (review 1): however long ago the close was: whether an untick takes its finish back was decided when it was made.
  for (const j of journals()) {
    if (!j.tu.some(([doneAt, u]) => pendingUntick(f, live, j.id, doneAt, u))) continue;
    jobs.push(bound(async (b) => { await applyJournal(b, j.id); }));
  }
  const ids = new Set([...Object.keys(live.run), ...Object.keys(live.carry), ...Object.values(live.pomo).flatMap((p) => p[3])]);
  for (const id of ids) {
    const at = doneAt(id), end = live.end[id] ?? 0;
    if (T.lateSpans(live, id).length) jobs.push(bound((b) => settleFin(b, id, T.awaySpans(settingsData(vaultStore.get()).awayLog))));
    if (at === null || end >= at) continue;
    const own = (live.run[id]?.sp ?? []).filter(([s0]) => s0 > end);
    const measured = own.some(([s0]) => s0 <= at) || T.carryFor(live, id, at) > 0
      || Object.values(live.pomo).some((p) => !p[2] && p[3].includes(id) && p[0] > end && p[0] < at);
    const startedAfter = own.some(([s0, e]) => s0 > at && e === 0);
    if (!measured && !startedAfter) continue;
    if (now - at < TICK_GRACE_MS) { later = Math.min(later, at + TICK_GRACE_MS - now); continue; }
    if (measured) jobs.push(clockFinish(id, at));
    else jobs.push(changeLive((l) => T.stopClock(l, id, Math.max(Date.now(), at))));
  }
  // Finishes another device's intervals or a late span made larger than their month entry (Master 1.91 r3): made whole.
  for (const [id, fn] of Object.entries(live.fin ?? {})) {
    if (fn.at !== (live.end[id] ?? 0)) continue;
    const held = heldOf(f, T.doneKey(id, fn.at));
    const d: T.TDone = { n: held?.d.n ?? "", m: Math.round(T.finMs(fn) / 60_000), e: held?.d.e ?? 0, at: fn.at, ...(fn.w ? { w: fn.w, c: fn.c ?? 0 } : {}),
      ss: [...new Set(fn.sp.map(([a]) => a))].sort((a, b) => a - b) };   // closeout: the spans it counted too (as settleFin)
    if (((d.m >= 1 || held) && !holds(held?.d ?? null, d)) && !T.lateSpans(live, id).length) jobs.push(bound((b) => settleFin(b, id, T.awaySpans(settingsData(vaultStore.get()).awayLog))));
  }
  // A finish marked corrected in its month (a merge of two copies that counted different spans) but not in the corrected finishes'
  // own record yet (Master 1.91 retest, review 5): recorded there too, so a 1.90 month update can never drop it.
  for (const m of monthsIn(f)) for (const [k, d] of Object.entries(m.r))
    if (d.rc && !f.fix.rec.r[k] && now - d.at <= T.FIX_KEEP_MS) jobs.push(bound((b) => markFixed(b, k)));
  if (later !== Infinity && lookTimer === null) lookTimer = setTimeout(() => void recoverTime(), later + 500);
  return Promise.all(jobs).then(() => {});
}
/** A recovery job in the lane, bound to the owner and session it was found in. */
function bound(job: (b: TimeBind) => Promise<void>): Promise<void> {
  const b = bindTime();
  return inLane(async () => { if (b && boundNow(b)) await job(b); });
}
const TICK_GRACE_MS = 2 * 60_000;
if (typeof window !== "undefined") vaultStore.subscribe(() => {
  if (lookTimer === null) lookTimer = setTimeout(() => void recoverTime(), 1500);
  // Master 1.77: the learned expected times, once the vault is open and then at most every 6 hours (a daily task learns again on its new day).
  if (Date.now() - relearnAt > RELEARN_EVERY_MS && trackOn() && estOn()) { relearnAt = Date.now(); setTimeout(() => void inLane(() => relearnIn(vaultStore.get())), 4000); }
});

/** A Pomodoro phase changed on this device (src/pomodoro.ts): the phase that ended becomes a piece, with the tasks worked on. */
export function notePomo(was: Parameters<typeof T.pomoPiece>[0], next: Parameters<typeof T.pomoPiece>[1], working: string[]): void {
  const piece = T.pomoPiece(was, next, Date.now(), working);
  if (piece) void changeLive((l) => T.addPomo(l, piece, Date.now()));
  // Master 1.91: a Pomodoro break that ended, with its set length, for the suggestions (only while they are on, in this session).
  const cap = IS.capture(intelDeps);
  if (!cap) return;
  const s0 = vaultStore.get();
  const brk = R.breakFrom(was, next, Date.now(), pomoPrefs(settingsData(s0).pomodoro));
  if (brk) { const mo = T.monthOf(brk[1].s, zone(s0)); void inLane(async () => { await IS.recordBreak(intelDeps, cap, mo, brk).catch(() => false); }); }
}

/** The Start and Stop buttons (a task's menu and Edit), here or from the Tab list. */
export type TimeOp = { op: "start" | "stop"; id: string };
export function cleanTimeOp(v: unknown): TimeOp | null {
  const o = v && typeof v === "object" ? v as Record<string, unknown> : null;
  return o && (o.op === "start" || o.op === "stop") && typeof o.id === "string" && o.id.length <= 64 ? { op: o.op, id: o.id } : null;
}
export const runTimeOp = (o: TimeOp) => setWorkingOn(o.id, o.op === "start", undefined, "t").catch(() => {});

/** Learning, for a new task: the learned time of tasks with the same or a very similar name (Master 1.77: at least 5 clean finishes), or null. */
export function learnedEst(title: string, s: Snapshot = vaultStore.get()): number | null {
  if (!estOn(s) || s.status !== "unlocked") return null;
  const { months } = T.foldTime(docs(T.TE_KIND, null));
  return T.learnedFor(T.allDone([...months.values()].map((m) => m.rec)), title).min;   // Master 1.77: 5 or more clean finishes, else none
}
