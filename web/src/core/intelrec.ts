// Master Intelligence, the recorder (Master 1.91, the developer: "a local-only historical recommendation ... ONLY if repeated comparable timed
// runs support it"). This file only RECORDS, from the day the setting is turned on; the engine that reads it is core/intel.ts.
//
// Why a new record: the Time spent month records (core/timeest.ts TDone) keep only a title, the minutes and the tick time of each
// finish. The spans are dropped at the tick, so whether a run overlapped another, who started it and when it began cannot be known
// afterwards. Nothing here is back-filled or estimated from that older history (the manager, 17 Dec 2026).
//
// What it stores (kind "ttime", like Time spent: owner only, sealed with the vault key, never shared with the G Squad, the hub or
// anyone; one record per month with a fixed id, so two devices merge into one; older builds read only t "live" and t "month" and
// skip this one, so they can never strip it):
//  - per tick of a task whose clock ran (a "run"): the task id, its title (80 characters), the spans its clock ran (at most 20),
//    the minutes Time spent counted, who started each span (a click in Master, the Task API, a routine, unknown), who ticked it (a
//    click in Master or anything else), and flags: another task's clock or a shared Pomodoro ran at the same time (overlap), the task
//    had a schedule (a due time, a deadline, a "do on" day or a Send to day), minutes carried over from an untick, a tick caught
//    up from another device, Pomodoro work in it, unticked again. Plus the list page it was on and its day in the home zone.
//  - per finished Pomodoro break: when it began and ended, its set length and whether it was the short or long break.
// On by default (the developer, 17 Dec 2026: "ON BY DEFAULT in 1.91, because the data is end-to-end encrypted"): a missing or null setting is
// on, only a saved Off (settings.intel.on === false) is off, and an older Master that does not know the setting keeps it as stored
// (core/cardsync.ts settingsWrite spreads the stored record, mergeSettings takes only the keys a device changed). It also needs
// Time spent on (recorderOn): with Time spent off nothing is recorded, and nothing here ever turns Time spent or anything else on.
// Nothing is read or written while it is off. Everything older than 120 days is pruned at each write (INTEL_KEEP_DAYS), and a
// month record with nothing left is removed. Nothing is back-filled and nothing travels beyond the vault's own encrypted sync.
//
// Pure: no vault, no clock of its own, no DOM. tests/intelrec.test.ts checks every rule. The saving half is core/timesave.ts.
import { carryFor, cleanTe, overlapMs, unionSpans, type Span, type TLive } from "./timeest.ts";
import { wall } from "./tz.ts";

export const INTEL_KIND = "ttime";
/** The analysis window, and how long anything is kept. */
export const INTEL_KEEP_DAYS = 120;
export const INTEL_CAP = { title: 80, spans: 20, runsPerMonth: 600, breaksPerMonth: 400 } as const;
const DAY = 86_400_000;

// ---------- the setting ----------
/** settings.intel: on unless a saved Off (the developer, 17 Dec 2026: on by default). Missing, null or anything odd is on. */
export interface IntelPrefs { on: boolean }
export const intelPrefs = (v: unknown): IntelPrefs => ({ on: !(v && typeof v === "object" && (v as { on?: unknown }).on === false) });
/** The recorder may run for these settings: Next task suggestions on AND Time spent on (its saved Off is respected, never changed).
 *  The caller also needs an unlocked owner vault and the time estimates feature (core/timesave.ts intelOn). */
export const recorderOn = (st: { intel?: unknown; timeEst?: unknown }): boolean => intelPrefs(st.intel).on && cleanTe(st.timeEst).track;

// ---------- who started a span ----------
/** t: a click in Master (the Tab list, the island, Start, the task map). a: the Task API (PUT /v1/focus). r: a routine or another
 *  automatic start. u: not known (a span from before the setting, from an older build, or put back after an untick). */
export type StartBy = "t" | "a" | "r" | "u";
export const cleanBy = (v: unknown): StartBy => (v === "t" || v === "a" || v === "r" ? v : "u");
/** The key a span's starter is kept under in the live clock (core/timeest.ts TClock.by): the span's start in base 36. */
export const byKey = (start: number) => Math.round(start).toString(36);

// ---------- the record ----------
/** One run, finished by a tick. s: first span start, f: the tick, m: minutes Time spent counted, sp: the spans (ms). by: who started
 *  the spans ("t" only when every span was a click). tk: "t" a click ticked it, "o" anything else. o: overlap. sc: scheduled.
 *  c: carried minutes from an untick. cu: a tick caught up from another device. pm: Pomodoro work in it. x: unticked again.
 *  pg: the list page. d: the day in the home zone ("YYYY-MM-DD"), wd: its weekday (0 Sunday). */
export interface TRun {
  id: string; n: string; s: number; f: number; m: number; sp: Span[]; by: StartBy; tk: "t" | "o";
  o?: 1; sc?: 1; c?: 1; cu?: 1; pm?: 1; x?: 1; pg?: string; d: string; wd: number;
  /** Master 1.91 r3: Time spent recalculated this finish after the run was saved (another device's intervals, a late span): its spans and
   *  starters are not the whole of what was counted, so it is never compared. */
  fx?: 1;
}
/** One Pomodoro break that ended: s, e (ms), its set length in minutes, the short or the long break. */
export interface TBrk { s: number; e: number; len: number; ph: "short" | "long" }
export interface TRuns { t: "runs"; v: 1; mo: string; at: number; r: Record<string, TRun>; b: Record<string, TBrk> }

const num = (v: unknown) => (typeof v === "number" && Number.isFinite(v) ? v : NaN);
const cut = (s: unknown, n: number) => String(s ?? "").replace(/\s+/g, " ").trim().slice(0, n);
const MONTH = /^\d{4}-(0[1-9]|1[0-2])$/, DAYRX = /^\d{4}-\d{2}-\d{2}$/, ID = /^[A-Za-z0-9_-]{1,64}$/;
export const emptyRuns = (mo: string, at = 0): TRuns => ({ t: "runs", v: 1, mo, at, r: {}, b: {} });

function cleanRun(v: unknown): TRun | null {
  const o = (v && typeof v === "object" ? v : null) as Record<string, any> | null;
  if (!o || typeof o.id !== "string" || !ID.test(o.id)) return null;
  const s = num(o.s), f = num(o.f), m = num(o.m);
  if (!(s > 0) || !(f >= s) || !(m >= 0) || typeof o.d !== "string" || !DAYRX.test(o.d)) return null;
  const sp = (Array.isArray(o.sp) ? o.sp : []).filter((x: unknown): x is Span => Array.isArray(x) && x.length === 2 && num(x[0]) > 0 && num(x[1]) >= num(x[0]))
    .slice(0, INTEL_CAP.spans).map(([a, b]: Span) => [a, b] as Span);
  if (!sp.length) return null;
  const wd = num(o.wd);
  const out: TRun = { id: o.id, n: cut(o.n, INTEL_CAP.title), s, f, m: Math.round(m), sp, by: cleanBy(o.by), tk: o.tk === "t" ? "t" : "o", d: o.d, wd: wd >= 0 && wd <= 6 ? Math.round(wd) : 0 };
  for (const k of ["o", "sc", "c", "cu", "pm", "x", "fx"] as const) if (o[k]) out[k] = 1;
  if (typeof o.pg === "string" && o.pg.length <= 64) out.pg = o.pg;
  return out;
}
function cleanBrk(v: unknown): TBrk | null {
  const o = (v && typeof v === "object" ? v : null) as Record<string, any> | null;
  if (!o) return null;
  const s = num(o.s), e = num(o.e), len = num(o.len);
  if (!(s > 0) || !(e > s) || !(len >= 1 && len <= 120)) return null;
  return { s, e, len: Math.round(len), ph: o.ph === "long" ? "long" : "short" };
}
/** A stored runs record read safely: anything odd is dropped, never thrown. Null when it is not one. */
export function cleanRuns(v: unknown): TRuns | null {
  const o = (v && typeof v === "object" ? v : null) as Record<string, any> | null;
  if (!o || o.t !== "runs" || typeof o.mo !== "string" || !MONTH.test(o.mo)) return null;
  const out = emptyRuns(o.mo, num(o.at) || 0);
  for (const [k, x] of Object.entries(o.r && typeof o.r === "object" ? o.r : {})) { const r = cleanRun(x); if (r) out.r[k] = r; }
  for (const [k, x] of Object.entries(o.b && typeof o.b === "object" ? o.b : {})) { const b = cleanBrk(x); if (b) out.b[k] = b; }
  return out;
}
/** Master 1.91 r1 (review 15): two copies of the same run (a direct tick and a catch up share a finish key) into one, the same in
 *  either order: the copy that sorts first by its stored form gives the measured fields, and every piece of evidence that keeps a
 *  run out of a comparison is taken from either copy (overlap, schedule, carried minutes, caught up, unticked; not a click on
 *  either; Pomodoro work on either). Merging a run with itself changes nothing. */
function mergeRun(p: TRun, q: TRun): TRun {
  const jp = JSON.stringify(p), jq = JSON.stringify(q);
  if (jp === jq) return p;
  const [a, b] = jp < jq ? [p, q] : [q, p];
  const out: TRun = { ...a };
  for (const k of ["o", "sc", "c", "cu", "pm", "x", "fx"] as const) { if (a[k] || b[k]) out[k] = 1; else delete out[k]; }
  out.by = a.by === b.by ? a.by : a.by === "t" ? b.by : b.by === "t" ? a.by : "u";
  out.tk = a.tk === "t" && b.tk === "t" ? "t" : "o";
  return out;
}
/** Two copies of a month into one: every run and break from both; an untick seen on either wins. Merging a copy with itself changes
 *  nothing. Master 1.91 r1 (review 5): the window is applied to the result, counted from the newer copy's last write (`at`), so an
 *  older copy never brings back what that write had pruned. */
export function mergeRuns(x: TRuns, y: TRuns): TRuns {
  const a = cleanRuns(x), b = cleanRuns(y);
  if (!a || !b) return (a || b || x)!;
  const r: Record<string, TRun> = { ...a.r };
  for (const [k, d] of Object.entries(b.r)) r[k] = !r[k] ? d : mergeRun(r[k], d);
  const bk: Record<string, TBrk> = { ...a.b };
  for (const [k, d] of Object.entries(b.b)) if (!bk[k] || d.e < bk[k].e) bk[k] = d;   // the earlier end: a stop seen on either copy
  const rk = Object.keys(r).sort((p, q) => r[q].f - r[p].f).slice(0, INTEL_CAP.runsPerMonth);
  const bks = Object.keys(bk).sort((p, q) => bk[q].s - bk[p].s).slice(0, INTEL_CAP.breaksPerMonth);
  const at = Math.max(a.at, b.at);
  const out: TRuns = { t: "runs", v: 1, mo: a.mo, at, r: Object.fromEntries(rk.map((k) => [k, r[k]])), b: Object.fromEntries(bks.map((k) => [k, bk[k]])) };
  return at > 0 ? pruneRuns(out, at) : out;
}
/** Everything older than the window out (a run by its tick, a break by its end). */
export function pruneRuns(m: TRuns, now: number, keepDays = INTEL_KEEP_DAYS): TRuns {
  const cutAt = now - keepDays * DAY;
  return {
    ...m,
    r: Object.fromEntries(Object.entries(m.r).filter(([, d]) => d.f >= cutAt)),
    b: Object.fromEntries(Object.entries(m.b).filter(([, d]) => d.e >= cutAt)),
  };
}
export const isEmptyRuns = (m: TRuns) => !Object.keys(m.r).length && !Object.keys(m.b).length;
/** "YYYY-MM" of a month that ended before the window: a record of it holds nothing the engine may use. */
export function monthGone(mo: string, now: number, keepDays = INTEL_KEEP_DAYS): boolean {
  const [y, m] = mo.split("-").map(Number);
  const end = Date.UTC(y, m, 1) + DAY;   // a day of slack for zones ahead of UTC
  return end < now - keepDays * DAY;
}
export const runKey = (id: string, f: number) => `${id}.${Math.round(f).toString(36)}`;

/** Every stored runs record folded by month (several copies merge). */
export function foldRuns(stored: { id: string; data: unknown }[]): Map<string, { rec: TRuns; ids: string[] }> {
  const out = new Map<string, { rec: TRuns; ids: string[] }>();
  for (const d of stored) {
    const m = cleanRuns(d.data);
    if (!m) continue;
    const had = out.get(m.mo);
    out.set(m.mo, had ? { rec: mergeRuns(had.rec, m), ids: [...had.ids, d.id] } : { rec: m, ids: [d.id] });
  }
  return out;
}
/** Every run and break kept, oldest first. */
export function allRuns(months: Iterable<TRuns>): { runs: TRun[]; breaks: (TBrk & { k: string })[] } {
  // Master 1.91 r2 (review 6): one run once, by its key, whichever months hold it (merged as two copies of it: mergeRun); one break once.
  const byKey = new Map<string, TRun>(), brk = new Map<string, TBrk>();
  for (const m of months) {
    for (const [k, r] of Object.entries(m.r)) { const had = byKey.get(k); byKey.set(k, had ? mergeRun(had, r) : r); }
    for (const [k, b] of Object.entries(m.b)) { const had = brk.get(k); if (!had || b.e < had.e) brk.set(k, b); }
  }
  const runs = [...byKey.values()], breaks = [...brk].map(([k, b]) => ({ ...b, k }));
  return { runs: runs.sort((a, b) => a.s - b.s), breaks: breaks.sort((a, b) => a.s - b.s) };
}

// ---------- building a run at the tick ----------
/** A task "has a schedule" (the coordinator, 17 Dec 2026): a due with a clock time, a deadline, a "do on" day or a Send to day.
 *  A repeat rule has no clock time in Master (core/repeat.ts Repeat), so a plain repeating task is not scheduled. */
export function hasSchedule(t: { due?: string | null; deadline?: unknown; doOn?: string | null; sentTo?: string | null }): boolean {
  return (typeof t.due === "string" && /T\d{2}:\d{2}/.test(t.due)) || !!t.deadline || !!t.doOn || !!t.sentTo;
}

export interface RunIn {
  id: string; title: string;
  /** The live record just before the tick (core/timeest.ts finishClock clears it). */
  live: TLive;
  /** The tick time and the minutes Time spent counted. */
  f: number; minutes: number;
  /** A click in Master ticked it (true), anything else (false). A catch up from another device's tick. */
  tap: boolean; catchup: boolean;
  scheduled: boolean; page?: string | null;
  /** Spans of runs already recorded (this window), for the overlap check against tasks finished earlier. */
  recorded: Span[];
  tz: string;
}
/** The run as stored, or null when nothing was timed. */
export function buildRun(i: RunIn): TRun | null {
  const l = i.live, end = l.end[i.id] ?? 0;
  const c = l.run[i.id];
  const own = (c?.sp ?? []).filter(([s]) => s > end).map(([s, e]): Span => [s, e === 0 ? i.f : Math.min(e, i.f)]).filter(([s, e]) => e > s);
  const pieces = Object.values(l.pomo).filter((p) => p[0] > end && p[0] < i.f);
  const mine = pieces.filter((p) => !p[2] && p[3].includes(i.id)).map((p): Span => [p[0], Math.min(p[1], i.f)]);
  const sp = unionSpans([...own, ...mine]).slice(-INTEL_CAP.spans);
  if (!sp.length) return null;
  // Who started it: every own span a click, and no Pomodoro piece shared with another task.
  const bys = (c?.sp ?? []).filter(([s]) => s > end).map(([s]) => cleanBy(c?.by?.[byKey(s)]));
  const by: StartBy = bys.length && bys.every((b) => b === "t") ? "t" : bys.find((b) => b !== "t") ?? "u";
  // Overlap: another task's clock (still in the live record), a Pomodoro piece for another task, or a run already recorded.
  const others: Span[] = [];
  for (const [oid, oc] of Object.entries(l.run)) if (oid !== i.id) for (const [s, e] of oc.sp) others.push([s, e === 0 ? i.f : e]);
  for (const p of pieces) if (!p[2] && p[3].some((x) => x !== i.id)) others.push([p[0], p[1]]);
  others.push(...i.recorded);
  const o = overlapMs(sp, others) > 0;
  const w = wall(sp[0][0], i.tz);
  const d = `${w.y}-${String(w.mo).padStart(2, "0")}-${String(w.d).padStart(2, "0")}`;
  const out: TRun = { id: i.id, n: cut(i.title, INTEL_CAP.title), s: sp[0][0], f: i.f, m: Math.max(0, Math.round(i.minutes)), sp, by, tk: i.tap ? "t" : "o", d, wd: new Date(Date.UTC(w.y, w.mo - 1, w.d)).getUTCDay() };
  if (o) out.o = 1;
  if (i.scheduled) out.sc = 1;
  if (carryFor(l, i.id, i.f) > 0) out.c = 1;   // Master 1.91 r3: the same rule that counts the carry
  if (i.catchup) out.cu = 1;
  if (mine.length) out.pm = 1;
  if (i.page) out.pg = cut(i.page, 64);
  return out;
}
/** A run added to its month (pruned to the window). */
export function addRun(m: TRuns | null, mo: string, r: TRun, now: number): TRuns {
  const base = m ?? emptyRuns(mo);
  return pruneRuns(mergeRuns(base, { ...emptyRuns(mo, now), r: { [runKey(r.id, r.f)]: r } }), now);
}
/** An untick: the run of exactly the finish Time spent took back (Master 1.91 r1, review 2: its finish key, core/timeest.ts doneKey,
 *  which is the run's own key) is marked x (never counted again). Never another run of the task: when that finish has no run here
 *  (yet), nothing is marked, and the engine still leaves it out once it comes (unticked, below). Null when there is none to mark. */
export function undoRun(months: TRuns[], key: string, now: number): { mo: string; rec: TRuns } | null {
  const m = months.find((x) => !!x.r[key]);
  if (!m || m.r[key].x) return null;
  const out = cleanRuns(m)!;
  out.r[key] = { ...out.r[key], x: 1 };
  out.at = Math.max(out.at, now);
  return { mo: m.mo, rec: out };
}
/** Master 1.91 r1 (review 2): the finishes Time spent took back (an untick on any device: a 1.90 one, one made while the suggestions
 *  were off, or one made before the run arrived), by finish key, from the Time spent month records (core/timeest.ts TMonth). */
export function unticked(months: Iterable<{ r: Record<string, { x?: 1 }> }>): Set<string> {
  const out = new Set<string>();
  for (const m of months) for (const [k, d] of Object.entries(m.r)) if (d.x) out.add(k);
  return out;
}
/** Every run whose finish was taken back in Time spent counts as unticked. */
export function withUnticked(runs: TRun[], gone: Set<string>): TRun[] {
  return gone.size ? runs.map((r) => (!r.x && gone.has(runKey(r.id, r.f)) ? { ...r, x: 1 as const } : r)) : runs;
}

// ---------- Pomodoro breaks ----------
/** The break that just ended (core/pomodoro.ts PomoRun, `was` before the change, `next` after), with its set length. Null when the
 *  change was not a running break ending. A break of less than a minute is not one. */
export function breakFrom(was: { id: string; phase: string; endsAt: number; left: number | null; wait: boolean } | null,
  next: { id: string; left: number | null } | null, now: number, setLen: { short: number; long: number }): [string, TBrk] | null {
  if (!was || was.wait || was.left !== null || (was.phase !== "short" && was.phase !== "long")) return null;
  if (next && next.id === was.id && next.left === null) return null;
  const m = /^[sl]([0-9a-z]{1,12})$/.exec(was.id);
  const s = m ? parseInt(m[1], 36) : NaN;
  if (!Number.isFinite(s) || s <= 0) return null;
  const e = Math.min(now, was.endsAt > 0 ? was.endsAt : now);
  if (e - s < 60_000) return null;
  const len = Math.round(was.phase === "long" ? setLen.long : setLen.short);
  if (!(len >= 1 && len <= 120)) return null;
  return [was.id, { s, e, len, ph: was.phase }];
}
export function addBreak(m: TRuns | null, mo: string, b: [string, TBrk], now: number): TRuns {
  const base = m ?? emptyRuns(mo);
  return pruneRuns(mergeRuns(base, { ...emptyRuns(mo, now), b: { [b[0]]: b[1] } }), now);
}
