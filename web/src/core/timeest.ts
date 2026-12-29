// Time estimates, real time spent and the overload warning (Master 1.65, request from the developer's AI, 17 Nov 2026: "A task can have
// an estimate (15 min, 30 min, 1 h, 2 h, or typed). Master measures how long a task really takes: from when the person starts it to the
// tick, minus AFK breaks, plus Pomodoro time spent on it. Kept only in the person's own vault, sealed ... Learning: when a task with
// the same or a very similar name is added again, Master shows 'Usually takes about 40 min' and fills in the estimate ... Overload
// warning: today's estimates against the free time today (working hours minus meetings). A line in the list, never a pop-up, never
// repeated.")
//
// What is here (pure: no vault, no clock of its own, no DOM; tests/timeest.test.ts checks every rule):
//  - the setting (three switches, all on, and the working hours), the estimate itself (choices, typed words, labels),
//  - the clock: spans of time per task (started by Working on or the Start button, stopped by taking Working on off, Stop or the
//    tick), Pomodoro pieces (work counts for the tasks being worked on, breaks are taken off), AFK breaks taken off,
//  - the two record shapes (kind "ttime", owner only, sealed with the vault key like the day log and Rewind) and how two devices
//    merge them: one "live" record (the clocks now) and one record per month (what each finished task really took),
//  - learning: similar names, the past times and "Usually takes about",
//  - free time today and the overload line, once per day.
// The page side (saving, the hooks in core/actions.ts) is src/timespent.ts; the screens are views/TimeEstimate.tsx.
import type { AwayEntry, Doc, Todo } from "./model";
import { wall, zonedToTs } from "./tz.ts";

export const TE_FEATURE = "time-estimates";
export const TE_KIND = "ttime";

// ---------- the setting ----------
/** est: estimates on tasks (and learning). track: real time spent. warn: the overload line. from, to: working hours ("HH:MM",
 *  a "to" before "from" runs past midnight, equal is the whole day). */
export interface TePrefs { est: boolean; track: boolean; warn: boolean; from: string; to: string }
export const TE_DEFAULT: TePrefs = { est: true, track: true, warn: true, from: "09:00", to: "17:00" };
const HHMM = /^([01]\d|2[0-3]):([0-5]\d)$/;
export function cleanTe(v: unknown): TePrefs {
  const o = (v && typeof v === "object" ? v : {}) as Record<string, unknown>;
  return {
    est: o.est !== false, track: o.track !== false, warn: o.warn !== false,
    from: typeof o.from === "string" && HHMM.test(o.from) ? o.from : TE_DEFAULT.from,
    to: typeof o.to === "string" && HHMM.test(o.to) ? o.to : TE_DEFAULT.to,
  };
}
const mins = (hm: string) => { const [h, m] = hm.split(":").map(Number); return h * 60 + m; };

// ---------- the words (every one for the developer's approval) ----------
export const TE_WORDS = {
  estimate: "Expected time",      // Master 1.77 (the developer: "expected time"); was "Estimate"
  noEstimate: "No time set",      // Master 1.77; was "No estimate"
  other: "Other",
  typeHint: "Type it, like 45 or 1h 30",
  set: "Set",
  start: "Start",
  stop: "Stop",
  running: "Timing",
  usually: (m: number) => `Usually takes about ${estLabel(m)}`,
  past: "Recent times",                   // Master 1.77; was "Past times"
  // Master 1.77 learning from real times (learnFrom): every one waits for the developer's approval
  learned: (n: number, m: number) => `Learned from your last ${n} times: ${estLabel(m)}`,
  learnsAfter: (n: number) => `Master learns the expected time after ${LEARN.need} times (${n} so far)`,
  learnIt: "Learn it",
  leftOut: "Left out",
  quick: "too quick",
  far: "far from the rest",
  learnedTip: "learned from your times",
  spentSoFar: (m: number) => `${estLabel(Math.max(1, m))} so far`,
  overload: (planned: number, free: number) => `You've planned ${hoursWords(planned)} with ${hoursWords(free)} free`,
  rethink: "Rethink",
  close: "Not now",
  settingsEst: "Time estimates",
  settingsEstLine: "Give a task an estimate. A new task with a name you used before gets its usual time.",
  settingsTrack: "Time spent",
  settingsTrackLine: "How long a task really takes, Working on or Start to the tick, less breaks. Only in your own vault.",
  settingsWarn: "Too much planned",
  settingsWarnLine: "A quiet line at the top of your list when today's estimates are more than your free time.",
  settingsHours: "Working hours",
  settingsHoursLine: "Free time is these hours minus your meetings. An end before the start runs past midnight.",
} as const;

// ---------- the estimate ----------
/** The quick picks (Master 1.77, the developer 23 Nov 2026: "10 min, 20 min, 30 min, 45 min, 1 h, 2 h, 5 h", and a box to type any time).
 *  Before 1.77: 15 min, 30 min, 1 h, 2 h. A stored 15 still shows, as a typed time. */
export const EST_CHOICES = [10, 20, 30, 45, 60, 120, 300] as const;
export const EST_MAX = 24 * 60;
/** A stored estimate: whole minutes from 1 to 24 hours, anything else is none. */
export function cleanEst(v: unknown): number | null {
  const n = typeof v === "number" ? v : NaN;
  return Number.isFinite(n) && n >= 1 ? Math.min(EST_MAX, Math.round(n)) : null;
}
/** "15 min", "1 h", "1 h 30 min", "2 h". */
export function estLabel(m: number): string {
  const n = Math.max(0, Math.round(m)), h = Math.floor(n / 60), r = n % 60;
  return h === 0 ? `${r} min` : r === 0 ? `${h} h` : `${h} h ${r} min`;
}
/** Short, for the badge on a task: "15m", "1h", "1h30". */
export function estShort(m: number): string {
  const n = Math.max(0, Math.round(m)), h = Math.floor(n / 60), r = n % 60;
  return h === 0 ? `${r}m` : r === 0 ? `${h}h` : `${h}h${String(r).padStart(2, "0")}`;
}
/** For the overload line: under an hour in minutes (to 5), from an hour in half hours ("1.5 h", "9 h"). */
export function hoursWords(m: number): string {
  const n = Math.max(0, m);
  if (n < 60) return `${Math.round(n / 5) * 5} min`;
  const h = Math.round(n / 30) / 2;
  return `${h} h`;
}
/** What a person typed as an estimate: "45", "45m", "45 min", "1h", "1.5h", "1h 30", "1h30m", "1:30", "90 minutes", "2 hours".
 *  A plain number is minutes. Null when it cannot be read or is out of range. */
export function parseEst(typed: unknown): number | null {
  if (typeof typed !== "string") return null;
  const s = typed.trim().toLowerCase().replace(/,/g, ".").replace(/\s+/g, " ");
  if (!s) return null;
  let m: RegExpExecArray | null;
  if ((m = /^(\d{1,2}):([0-5]\d)$/.exec(s))) return cleanEst(+m[1] * 60 + +m[2]);
  if ((m = /^(\d+(?:\.\d+)?) ?(m|min|mins|minute|minutes)?$/.exec(s))) return cleanEst(+m[1]);
  if ((m = /^(\d+(?:\.\d+)?) ?(h|hr|hrs|hour|hours)(?: ?(\d{1,2}) ?(m|min|mins|minute|minutes)?)?$/.exec(s))) {
    const total = +m[1] * 60 + (m[3] ? +m[3] : 0);
    return total >= 1 && total <= EST_MAX ? cleanEst(total) : null;
  }
  return null;
}

// ---------- spans of time ----------
export type Span = [number, number];   // [start ms, end ms]; an end of 0 is still running
/** Spans joined where they touch or overlap, in order. Running spans are closed at `now`. */
export function unionSpans(list: Span[], now = Infinity): Span[] {
  const l = list.map(([s, e]): Span => [s, e || now]).filter(([s, e]) => Number.isFinite(s) && Number.isFinite(e) && e > s).sort((a, b) => a[0] - b[0]);
  const out: Span[] = [];
  for (const [s, e] of l) {
    const last = out[out.length - 1];
    if (last && s <= last[1]) last[1] = Math.max(last[1], e);
    else out.push([s, e]);
  }
  return out;
}
export const spanTotal = (l: Span[]) => unionSpans(l).reduce((n, [s, e]) => n + (e - s), 0);
/** Master 1.91 r3: `a` without `b` (both closed spans), as disjoint spans. */
export function minusSpans(a: Span[], b: Span[]): Span[] {
  const x = unionSpans(a), y = unionSpans(b), out: Span[] = [];
  for (const [s0, e0] of x) {
    let s = s0;
    for (const [bs, be] of y) {
      if (be <= s || bs >= e0) continue;
      if (bs > s) out.push([s, Math.min(bs, e0)]);
      s = Math.max(s, be);
      if (s >= e0) break;
    }
    if (s < e0) out.push([s, e0]);
  }
  return out;
}
/** The time of `a` that `b` covers. */
export function overlapMs(a: Span[], b: Span[]): number {
  const x = unionSpans(a), y = unionSpans(b);
  let n = 0, j = 0;
  for (const [s, e] of x) {
    while (j < y.length && y[j][1] <= s) j++;
    for (let k = j; k < y.length && y[k][0] < e; k++) n += Math.max(0, Math.min(e, y[k][1]) - Math.max(s, y[k][0]));
  }
  return n;
}
/** AFK and other breaks (settings.awayLog, seconds) as spans in ms. */
export const awaySpans = (log: AwayEntry[] | undefined): Span[] =>
  (log || []).filter((a) => a && Number.isFinite(a.s) && Number.isFinite(a.e) && a.e > a.s).map((a): Span => [a.s * 1000, a.e * 1000]);

// ---------- the live record: the clocks running now ----------
/** One task's clock: its title (for the month record) and its spans since it was last finished. */
export interface TClock { n: string; sp: Span[]; by?: Record<string, "t" | "a" | "r"> }
// by (Master 1.91 Master Intelligence, core/intelrec.ts): who started each span, by the span's start in base 36 ("t" a click in Master, "a" the
// Task API, "r" a routine). Only written while Settings, Your list, Next task suggestions is on; an older build drops it, which only
// makes those spans "not known" (never counted by the suggestions).
/** A Pomodoro phase that ended: [start, end, 1 for a break, the tasks being worked on]. Keyed by the phase id (core/pomodoro.ts),
 *  which is the same on every device, so two devices noting it make one piece. */
export type TPomo = [number, number, 0 | 1, string[]];
export interface TLive {
  t: "live"; v: 1; at: number;
  run: Record<string, TClock>;
  /** When each task was last finished: spans that began before it belong to that round, not the next. */
  end: Record<string, number>;
  /** Time already counted for a task that was unticked again, added to its next finish: [minutes, when]. */
  carry: Record<string, [number, number]>;
  pomo: Record<string, TPomo>;
  /** Master 1.91 r2 (the finish ledger): per task, the last finish this record consumed: at (its completion, the tick's own time),
   *  from (the task's finish mark before it), sp (exactly the spans it counted, closed at `at`) and ms (what it counted). A span
   *  that began in (from, at] and is not in sp reached this record after that finish (another device's interval, merged late):
   *  it is kept, never dropped by the merge, and added to that same finish (core/timesave.ts). An older build drops this field,
   *  which only brings back its old rule (such a span is dropped). */
  fin?: Record<string, TFin>;
}
export interface TFin { at: number; from: number; sp: Span[]; ms: number; w?: Span[]; c?: number }
// w, c (Master 1.91 r3): the measured work itself (the task's own and Pomodoro work, less AFK and breaks, as disjoint spans) and the
// carried minutes it counted, so two copies of one finish combine interval by interval (never the larger total): ms is then
// always the total of w plus c (finMs). w is the full union, never cut to a count (a span split by many breaks, or two devices'
// ranges, are all kept), so no minute already counted can drop out; only sp, the spans' identities, is bounded (a span whose
// identity is not kept is only looked at again, and adds nothing its intervals do not already hold).
export const TL = { title: 80, spans: 60, tasks: 120, pomoKeepMs: 3 * 86_400_000, endKeepMs: 45 * 86_400_000, idleKeepMs: 14 * 86_400_000, carryMs: 12 * 3_600_000 };
export const emptyLive = (at = 0): TLive => ({ t: "live", v: 1, at, run: {}, end: {}, carry: {}, pomo: {} });

const num = (v: unknown) => (typeof v === "number" && Number.isFinite(v) ? v : NaN);
const cut = (s: unknown) => String(s ?? "").replace(/\s+/g, " ").trim().slice(0, TL.title);
const okSpan = (x: unknown): x is Span => Array.isArray(x) && x.length === 2 && num(x[0]) > 0 && (x[1] === 0 || num(x[1]) >= num(x[0]));

/** A stored live record read safely: anything odd is dropped, never thrown. */
export function cleanLive(v: unknown): TLive {
  const o = (v && typeof v === "object" ? v : {}) as Record<string, any>;
  const out = emptyLive(num(o.at) || 0);
  if (o.t !== "live") return out;
  for (const [id, c] of Object.entries(o.run && typeof o.run === "object" ? o.run : {})) {
    const sp = Array.isArray((c as TClock)?.sp) ? (c as TClock).sp.filter(okSpan).slice(-TL.spans) : [];
    if (sp.length) out.run[id] = withBy({ n: cut((c as TClock).n), sp: sp.map(([s, e]) => [s, e] as Span) }, (c as TClock).by);
  }
  for (const [id, t] of Object.entries(o.end && typeof o.end === "object" ? o.end : {})) if (num(t) > 0) out.end[id] = t as number;
  for (const [id, c] of Object.entries(o.carry && typeof o.carry === "object" ? o.carry : {}))
    if (Array.isArray(c) && num(c[0]) >= 0 && num(c[1]) > 0) out.carry[id] = [c[0], c[1]];
  for (const [id, p] of Object.entries(o.pomo && typeof o.pomo === "object" ? o.pomo : {}))
    if (Array.isArray(p) && num(p[0]) > 0 && num(p[1]) >= num(p[0]) && Array.isArray(p[3])) out.pomo[id] = [p[0], p[1], p[2] ? 1 : 0, p[3].filter((x: unknown) => typeof x === "string").slice(0, 20)];
  for (const [id, f] of Object.entries(o.fin && typeof o.fin === "object" ? o.fin : {})) {
    const x = cleanFin(f);
    if (x) (out.fin ??= {})[id] = x;
  }
  return out;
}
function cleanFin(v: unknown): TFin | null {
  const f = (v && typeof v === "object" ? v : null) as Record<string, any> | null;
  if (!f || !(num(f.at) > 0) || !(num(f.from) >= 0) || !(f.from <= f.at) || !(num(f.ms) >= 0)) return null;
  const sp = (Array.isArray(f.sp) ? f.sp : []).filter((x: unknown) => okSpan(x) && (x as Span)[1] !== 0).slice(-TL.spans).map(([a, b]: Span) => [a, b] as Span);
  const w = Array.isArray(f.w) ? unionSpans(f.w.filter((x: unknown) => okSpan(x) && (x as Span)[1] !== 0)) : undefined;
  return { at: f.at, from: f.from, sp, ms: f.ms, ...(w ? { w, c: num(f.c) >= 0 ? Math.round(f.c) : 0 } : {}) };
}
/** A ledger's total: its intervals and carry when it has them (Master 1.91 r3), else its stored total. */
export const finMs = (f: TFin) => (f.w ? spanTotal(f.w) + (f.c ?? 0) * 60_000 : f.ms);
/** Two ledgers of one task: the later finish; the same finish on both (two devices finished one tick): every span either counted,
 *  their measured work joined interval by interval and the total worked out again (Master 1.91 r3: never the larger of two totals; a
 *  ledger from before r3 has no intervals, and only then is the larger total kept). */
function mergeFin(p: TFin | undefined, q: TFin | undefined): TFin | undefined {
  if (!p || !q) return p ?? q;
  if (p.at !== q.at) return p.at > q.at ? p : q;
  const base = { at: p.at, from: Math.max(p.from, q.from), sp: mergeSpans(p.sp, q.sp) };
  if (p.w && q.w) { const w = unionSpans([...p.w, ...q.w]), c = Math.max(p.c ?? 0, q.c ?? 0); return { ...base, w, c, ms: spanTotal(w) + c * 60_000 }; }
  return { ...base, ms: Math.max(finMs(p), finMs(q)) };
}
/** A span that began before the task's finish mark but was not counted by it (merged in after that finish). */
const isLate = (f: TFin | undefined, end: number | undefined, s: number) => !!f && f.at === (end ?? 0) && s > f.from && s <= f.at && !f.sp.some(([a]) => a === s);

/** A clock with only the starters of its own spans kept (none: no `by` at all, so a record without the feature stays as before). */
function withBy(c: TClock, ...maps: (TClock["by"] | undefined)[]): TClock {
  const keys = new Set(c.sp.map(([s]) => Math.round(s).toString(36)));
  const by: Record<string, "t" | "a" | "r"> = {};
  for (const m of maps) if (m && typeof m === "object") for (const [k, v] of Object.entries(m)) if (keys.has(k) && (v === "t" || v === "a" || v === "r") && !by[k]) by[k] = v;
  return Object.keys(by).length ? { ...c, by } : { n: c.n, sp: c.sp };
}
/** Spans of one task from two copies: the same start is the same span (a stop seen on either copy wins: the earlier end). */
function mergeSpans(a: Span[], b: Span[]): Span[] {
  const by = new Map<number, number>();
  for (const [s, e] of [...a, ...b]) {
    if (!by.has(s)) { by.set(s, e); continue; }
    const had = by.get(s)!;
    by.set(s, had === 0 ? e : e === 0 ? had : Math.min(had, e));
  }
  return [...by].sort((x, y) => x[0] - y[0]).map(([s, e]) => [s, e] as Span).slice(-TL.spans);
}
/** Spans that began after the task's last finish (the ones before belong to a round already counted). */
const afterEnd = (sp: Span[], end: number | undefined) => (end ? sp.filter(([s]) => s > end) : sp);

/** Two copies of the live record into one, whichever came first. Merging a copy with itself changes nothing. */
export function mergeLive(x: TLive, y: TLive): TLive {
  const a = cleanLive(x), b = cleanLive(y);
  const out = emptyLive(Math.max(a.at, b.at));
  for (const id of new Set([...Object.keys(a.end), ...Object.keys(b.end)])) out.end[id] = Math.max(a.end[id] ?? 0, b.end[id] ?? 0);
  for (const id of new Set([...Object.keys(a.carry), ...Object.keys(b.carry)])) {
    const p = a.carry[id], q = b.carry[id];
    out.carry[id] = !p ? q! : !q ? p : p[1] >= q[1] ? p : q;
  }
  for (const id of new Set([...Object.keys(a.fin ?? {}), ...Object.keys(b.fin ?? {})])) {
    const f = mergeFin(a.fin?.[id], b.fin?.[id]);
    if (f) (out.fin ??= {})[id] = f;
  }
  for (const id of new Set([...Object.keys(a.run), ...Object.keys(b.run)])) {
    const p = a.run[id], q = b.run[id];
    // Master 1.91 r2: a span merged in after the finish that did not count it is kept (the ledger), never dropped under the mark.
    const sp = mergeSpans(p?.sp ?? [], q?.sp ?? []).filter(([s]) => !out.end[id] || s > out.end[id] || isLate(out.fin?.[id], out.end[id], s));
    if (sp.length) out.run[id] = withBy({ n: (p && q ? (a.at >= b.at ? p.n : q.n) : (p ?? q)!.n), sp }, p?.by, q?.by);
  }
  for (const id of new Set([...Object.keys(a.pomo), ...Object.keys(b.pomo)])) {
    const p = a.pomo[id], q = b.pomo[id];
    out.pomo[id] = !p ? q! : !q ? p : [Math.min(p[0], q[0]), Math.max(p[1], q[1]), (p[2] || q[2]) as 0 | 1, [...new Set([...p[3], ...q[3]])].slice(0, 20)];
  }
  return out;
}

/** Old things out: Pomodoro pieces after 3 days, finish marks after 45, a clock with nothing running after 14, carries after 12 hours;
 *  at most 120 clocks (the oldest go). */
export function pruneLive(l: TLive, now: number, pending: ReadonlyMap<string, number> = new Map()): TLive {
  // Master 1.91 closeout (sweep): what a completed tick still waiting for its finish will count (pending: task id to its doneAt) is
  // never pruned for its age (a long shutdown): its clock and the Pomodoro work done on it before the tick.
  // Master 1.91 retest (review 2): a break record names no task (pomoPiece), so it is judged by time: kept while it overlaps measured work
  // of a pending tick (its own spans or Pomodoro work in its window), so that work is counted without it, and only for as long as
  // that tick is pending.
  const work: Span[] = [];
  for (const [id, at] of pending) {
    const end = l.end[id] ?? 0;
    for (const [s0, e0] of l.run[id]?.sp ?? []) if (s0 > end && s0 <= at) work.push([s0, e0 === 0 ? at : Math.min(e0, at)]);
    for (const q of Object.values(l.pomo)) if (!q[2] && q[3].includes(id) && q[0] > end && q[0] < at) work.push([q[0], Math.min(q[1], at)]);
  }
  const needed = (p: TPomo) => p[2] ? overlapMs([[p[0], p[1]]], work) > 0
    : p[3].some((id) => { const at = pending.get(id); return at !== undefined && p[0] > (l.end[id] ?? 0) && p[0] < at; });
  const out = structuredClone(l);
  for (const [id, p] of Object.entries(out.pomo)) if (now - p[1] > TL.pomoKeepMs && !needed(p)) delete out.pomo[id];
  for (const [id, t] of Object.entries(out.end)) if (now - t > TL.endKeepMs) delete out.end[id];
  for (const [id, c] of Object.entries(out.carry)) if (now - c[1] > TL.carryMs) delete out.carry[id];
  // Master 1.91 retest (review 2): the ledger lives as long as the finish mark it describes (until a newer finish, or the mark's own 45
  // days), never less: a finish consumed long after its tick (a long shutdown) keeps what it counted.
  for (const [id, f] of Object.entries(out.fin ?? {})) if ((out.end[id] ?? 0) !== f.at) delete out.fin![id];
  if (out.fin && !Object.keys(out.fin).length) delete out.fin;
  for (const [id, c] of Object.entries(out.run)) {
    const last = Math.max(...c.sp.map(([s, e]) => e || Infinity));
    if (last !== Infinity && now - last > TL.idleKeepMs && !pending.has(id)) delete out.run[id];
  }
  const ids = Object.keys(out.run);
  if (ids.length > TL.tasks) {
    const lastOf = (id: string) => Math.max(...out.run[id].sp.map(([s, e]) => e || now + s));
    for (const id of ids.sort((p, q) => lastOf(p) - lastOf(q)).slice(0, ids.length - TL.tasks)) delete out.run[id];
  }
  return out;
}

/** Clocks of tasks that are gone (deleted, cleared) are let go, once their newest span is 6 hours old (a task made on another device
 *  may reach this one after its clock does). */
export function dropGone(l: TLive, exists: (id: string) => boolean, now: number): TLive {
  const gone = Object.keys(l.run).filter((id) => !exists(id) && now - Math.max(...l.run[id].sp.map(([s]) => s)) > 6 * 3_600_000);
  if (!gone.length) return l;
  const out = structuredClone(l);
  for (const id of gone) delete out.run[id];
  return out;
}

/** Is this task's clock running now? */
export const isRunning = (l: TLive, id: string) => !!l.run[id]?.sp.some(([, e]) => e === 0);
/** The task ids with a clock running. */
export const runningIds = (l: TLive) => Object.keys(l.run).filter((id) => isRunning(l, id));

/** Start a task's clock (Working on, or Start). Already running: unchanged (null). by (Master 1.91): who started it, kept only when given. */
export function startClock(l: TLive, id: string, title: string, now: number, by?: "t" | "a" | "r"): TLive | null {
  if (isRunning(l, id)) return null;
  const out = structuredClone(l);
  const c = out.run[id] ?? { n: cut(title), sp: [] };
  c.n = cut(title) || c.n;
  // A start inside the moment of the last finish (a tick and a start in the same millisecond) is moved just past it.
  const at = Math.max(now, (out.end[id] ?? 0) + 1);
  c.sp = [...c.sp, [at, 0] as Span].slice(-TL.spans);
  if (by) c.by = { ...(c.by ?? {}), [Math.round(at).toString(36)]: by };
  out.run[id] = withBy(c, c.by);
  out.at = now;
  return out;
}
/** Stop a task's clock (Working on taken off, or Stop). Not running: unchanged (null). */
export function stopClock(l: TLive, id: string, now: number): TLive | null {
  if (!isRunning(l, id)) return null;
  const out = structuredClone(l);
  out.run[id].sp = out.run[id].sp.map(([s, e]): Span => [s, e === 0 ? Math.max(s, now) : e]);
  out.at = now;
  return out;
}

/** Master 1.91 r3: the ONE rule for a carry, used to count it and to consume it: an untick's carry belongs to the task's next finish
 *  after the untick: it counts toward a finish at `at` only when its untick (its own event time) is after the task's mark and no
 *  later than `at`; the finish that counts it consumes exactly it. */
export function carryFor(l: TLive, id: string, at: number): number {
  const c = l.carry[id], end = l.end[id] ?? 0;
  // Master 1.91 closeout (review 2): judged at the tick it counts toward, by the untick's and the tick's own times (the released 12
  // hours), never by when this runs, so a retick made in time keeps its carry however late it is processed.
  return c && c[1] > end && c[1] <= at && at - c[1] <= TL.carryMs ? Math.max(0, c[0]) : 0;
}
/** The task's measured work up to `at` from spans `own` (its Pomodoro work pieces in (from, at) added), less AFK and Pomodoro
 *  breaks, as disjoint spans (Master 1.91 r3: what a finish stores). */
export function netWork(l: TLive, id: string, own: Span[], from: number, at: number, away: Span[]): Span[] {
  const mine = own.map(([s, e]): Span => [s, e === 0 ? at : Math.min(e, at)]).filter(([s, e]) => e > s);
  const pieces = Object.values(l.pomo).filter((p) => p[0] > from && p[0] < at);
  const work = unionSpans([...mine, ...pieces.filter((p) => !p[2] && p[3].includes(id)).map((p): Span => [p[0], Math.min(p[1], at)])]);
  const off = [...away, ...pieces.filter((p) => p[2]).map((p): Span => [p[0], p[1]])];
  return minusSpans(work, off);
}
/** The minutes a task took this round: its spans and the Pomodoro work done on it, without AFK breaks and Pomodoro breaks,
 *  plus any time carried over from an untick. Spans still running count up to `now`. */
export function spentMin(l: TLive, id: string, now: number, away: Span[]): number {
  return Math.max(0, Math.round(spentMs(l, id, now, away) / 60_000));
}
/** The same in milliseconds (Master 1.77, the island's progress check-ins and task timers, core/islandprogress.ts): the island counts
 *  on from it by itself, so it must not jump by the rounding each time the page sends it. Carried minutes count as whole minutes. */
export function spentMs(l: TLive, id: string, now: number, away: Span[]): number {
  const end = l.end[id] ?? 0;
  const own = afterEnd(l.run[id]?.sp ?? [], end).map(([s, e]): Span => [s, e === 0 ? now : Math.min(e, now)]);
  const pieces = Object.values(l.pomo).filter((p) => p[0] > end && p[0] < now);
  const work = unionSpans([...own, ...pieces.filter((p) => !p[2] && p[3].includes(id)).map((p): Span => [p[0], Math.min(p[1], now)])]);
  const off = [...away, ...pieces.filter((p) => p[2]).map((p): Span => [p[0], p[1]])];
  const ms = spanTotal(work) - overlapMs(work, off);
  const carry = carryFor(l, id, now);
  return Math.max(0, ms + carry * 60_000);
}
/** When this round of a task began: its first span since it was last finished (null: never started this round). */
export function roundStart(l: TLive, id: string): number | null {
  const own = afterEnd(l.run[id]?.sp ?? [], l.end[id] ?? 0);
  return own.length ? Math.min(...own.map(([s]) => s)) : null;
}

/** The tick: the round's minutes are worked out, the clock is cleared and the finish is marked. `minutes` null: nothing was timed
 *  (never started), so nothing is recorded. */
export function finishClock(l: TLive, id: string, now: number, away: Span[]): { live: TLive; minutes: number | null; title: string } {
  const timed = afterEnd(l.run[id]?.sp ?? [], l.end[id]).length > 0 || Object.values(l.pomo).some((p) => !p[2] && p[3].includes(id) && p[0] > (l.end[id] ?? 0))
    || carryFor(l, id, now) > 0;
  const title = l.run[id]?.n ?? "";
  if (!timed) return { live: l, minutes: null, title };
  const minutes = spentMin(l, id, now, away);
  const out = structuredClone(l);
  delete out.run[id];
  delete out.carry[id];
  out.end[id] = Math.max(now, out.end[id] ?? 0);
  out.at = now;
  return { live: out, minutes, title };
}
/** Clocks still running on tasks that are already ticked: the tick happened on a device that had not yet seen the clock start (it
 *  recorded nothing), so this device's clock would run on for days and the next tick of a repeating task would count all of it.
 *  "finish": the clock started before the tick, so the round ends at the tick. "stop": it started after the tick (a start on a copy
 *  that did not know yet), so it just stops. */
export function tickedElsewhere(l: TLive, doneAt: (id: string) => number | null): { id: string; at: number; how: "finish" | "stop" }[] {
  const out: { id: string; at: number; how: "finish" | "stop" }[] = [];
  for (const id of runningIds(l)) {
    const at = doneAt(id);
    if (at === null || !Number.isFinite(at) || at <= 0) continue;
    const start = Math.min(...afterEnd(l.run[id].sp, l.end[id]).filter(([, e]) => e === 0).map(([s0]) => s0));
    if (!Number.isFinite(start)) continue;
    out.push({ id, at, how: start < at ? "finish" : "stop" });
  }
  return out;
}
/** Master 1.91 r2: a finish consumes exactly what it counted: the spans that began after the task's mark and by the tick (`at`), and a
 *  carry made before it. Later work (a span begun after the tick, a newer occurrence) stays. The ledger keeps what was counted. */
export function consumeFinish(l: TLive, id: string, at: number, away: Span[]): TLive {
  const out = structuredClone(l);
  const from = out.end[id] ?? 0;
  const c = out.run[id];
  const counted = afterEnd(c?.sp ?? [], from).filter(([s]) => s <= at).map(([s, e]): Span => [s, e === 0 || e > at ? at : e]);
  const w = netWork(l, id, counted, from, at, away), carried = carryFor(l, id, at);
  if (c) {
    const keep = c.sp.filter(([s]) => s > at);
    if (keep.length) out.run[id] = withBy({ n: c.n, sp: keep }, c.by); else delete out.run[id];
  }
  if (carried || (out.carry[id] && out.carry[id][1] <= from)) delete out.carry[id];   // the carry counted (the same rule), or a stale one
  if (at > from) {
    out.end[id] = at;
    (out.fin ??= {})[id] = { at, from, sp: counted.slice(-TL.spans), w, c: carried, ms: spanTotal(w) + carried * 60_000 };
  }
  out.at = Math.max(out.at, at);
  return out;
}
/** Master 1.91 r3: what a finish at `at` counts now: its measured work (disjoint spans), the carry it takes and the total (ms). */
export function finishParts(l: TLive, id: string, at: number, away: Span[]): { w: Span[]; c: number; ms: number; ss: number[] } {
  const from = l.end[id] ?? 0;
  const own = afterEnd(l.run[id]?.sp ?? [], from).filter(([s]) => s <= at);
  const w = netWork(l, id, own, from, at, away), c = carryFor(l, id, at);
  return { w, c, ms: spanTotal(w) + c * 60_000, ss: [...new Set(own.map(([s]) => s))].sort((a, b) => a - b) };
}
/** Spans merged in after the task's last finish that it did not count (see TFin). */
export function lateSpans(l: TLive, id: string): Span[] {
  const f = l.fin?.[id];
  return (l.run[id]?.sp ?? []).filter(([s]) => isLate(f, l.end[id], s));
}
/** The task's own measured work in `sp` (with its Pomodoro work pieces), less AFK and Pomodoro breaks, up to `at`. */
function workMs(l: TLive, id: string, sp: Span[], from: number, at: number, away: Span[]): number {
  const own = sp.map(([s, e]): Span => [s, e === 0 ? at : Math.min(e, at)]);
  const pieces = Object.values(l.pomo).filter((p) => p[0] > from && p[0] < at);
  const work = unionSpans([...own, ...pieces.filter((p) => !p[2] && p[3].includes(id)).map((p): Span => [p[0], Math.min(p[1], at)])]);
  const off = [...away, ...pieces.filter((p) => p[2]).map((p): Span => [p[0], p[1]])];
  return Math.max(0, spanTotal(work) - overlapMs(work, off));
}
/** The late spans added to the finish that missed them: its new total (ms) and the live record with them counted (consumed). */
export function reconcileLate(l: TLive, id: string, away: Span[]): { at: number; ms: number; live: TLive } | null {
  const f = l.fin?.[id], late = lateSpans(l, id);
  if (!f || !late.length) return null;
  const add = late.map(([s, e]): Span => [s, e === 0 || e > f.at ? f.at : e]);
  const out = structuredClone(l);
  const starts = new Set(late.map(([s]) => s));
  const c = out.run[id];
  const keep = c.sp.filter(([s]) => !starts.has(s));
  if (keep.length) out.run[id] = withBy({ n: c.n, sp: keep }, c.by); else delete out.run[id];
  if (f.w) {
    const w = unionSpans([...f.w, ...netWork(l, id, add, f.from, f.at, away)]);
    out.fin![id] = { ...f, sp: mergeSpans(f.sp, add), w, ms: spanTotal(w) + (f.c ?? 0) * 60_000 };
  } else {
    const ms = f.ms + workMs(l, id, [...f.sp, ...add], f.from, f.at, away) - workMs(l, id, f.sp, f.from, f.at, away);
    out.fin![id] = { ...f, sp: mergeSpans(f.sp, add), ms: Math.max(f.ms, Math.round(ms)) };
  }
  return { at: f.at, ms: out.fin![id].ms, live: out };
}
/** Master 1.91 r2/r3: an untick's carry, derived from what is durable: its journal on the task (Todo.tu, written with the untick
 *  itself: the completion and the untick's own event time) once that finish is taken back, or a tombstone's untick time (TDone.u).
 *  The newest untick of the task not yet consumed by a finish (after its mark) and within 12 hours of the untick. Applied as many
 *  times as needed, never twice (the same untick time is the same carry). */
export function withCarry(l: TLive, months: Iterable<TMonth>, now: number, journal: { id: string; tu: Untick[] }[] = []): TLive {
  const best = new Map<string, [number, number]>();
  const take = (id: string, m: number, u: number) => {
    // Master 1.91 closeout (review 2): derived from what is durable whatever its age; whether it counts is decided at the tick it would
    // count toward (carryFor), never by the clock of the moment this runs.
    void now;
    if (u <= (l.end[id] ?? 0)) return;
    const had = best.get(id);
    if (!had || u > had[1] || (u === had[1] && m > had[0])) best.set(id, [Math.max(0, Math.round(m)), u]);
  };
  const ms = [...months];
  for (const m of ms) for (const [k, d] of Object.entries(m.r)) if (d.x && d.u) take(k.slice(0, k.lastIndexOf(".")), d.m, d.u);
  for (const j of journal) for (const [doneAt, u] of j.tu) {
    const c = completionOf(ms, j.id, doneAt, u);
    if (c && c.d.x) take(j.id, c.d.m, u);
  }
  let out: TLive | null = null;
  for (const [id, c] of best) {
    const cur = l.carry[id];
    if (cur && (cur[1] > c[1] || (cur[1] === c[1] && cur[0] >= c[0]))) continue;
    out ??= structuredClone(l);
    out.carry[id] = c;
  }
  return out ?? l;
}
/** Master 1.91 r3 (the untick's journal, Todo.tu): [the completion taken back (its doneAt), the untick's own event time], written in
 *  the same encrypted todo write as the untick, so a close, a lock or a busy timing lane can never lose it (recoverTime replays it).
 *  An older build keeps the field as it is stored (it spreads the task).
 *  Master 1.91 closeout (review 1): how long an entry is kept is separate from whether it is eligible (the 12 hours between the finish
 *  and the untick, completionOf): an entry leaves the journal only once it is settled (untickSettled: applied and saved, its carry
 *  consumed by a later finish or past its time), never because a later untick came, however long after. */
export type Untick = [number, number];
/** A bound for a damaged record only (an entry is never dropped for it while it is pending; addUntick keeps every pending one). */
const TU_READ_MAX = 256;
export function cleanTu(v: unknown): Untick[] {
  return (Array.isArray(v) ? v : []).filter((x): x is Untick => Array.isArray(x) && x.length === 2 && num(x[0]) > 0 && num(x[1]) > 0).slice(-TU_READ_MAX);
}
export function addUntick(list: unknown, doneAt: number, u: number, settled: (e: Untick) => boolean = () => false): Untick[] {
  return [...cleanTu(list).filter((e) => e[0] !== doneAt && !settled(e)), [doneAt, u] as Untick];
}
/** An entry that has done all it can: its finish taken back in every copy and its carry consumed by a later finish of the task, or
 *  the carry's own time past (no tick can count it any more: 12 hours after the untick); or no finish of it at all and older than the
 *  finish marks are kept (45 days: a finish of it from another device could still arrive until then). */
export function untickSettled(months: TMonth[], live: TLive, id: string, e: Untick, now: number): boolean {
  const [doneAt, u] = e, c = completionOf(months, id, doneAt, u);
  if (!c) return now - u > TL.endKeepMs;
  if (monthsWith(months, c.key).some((x) => !x.d.x)) return false;
  return (live.end[id] ?? 0) > u || now - u > TL.carryMs;
}
/** An untick soon after a tick: the minutes recorded come back as a carry, added to the next finish. */
export function carryBack(l: TLive, id: string, minutes: number, now: number): TLive {
  const out = structuredClone(l);
  out.carry[id] = [Math.max(0, Math.round(minutes)), now];
  out.at = now;
  return out;
}

/** A Pomodoro run changed from `was` to `next` (core/pomodoro.ts PomoRun, on the device that made the change or saw a phase end).
 *  The phase that ended or paused becomes a piece: start from its id, end when it stopped (its own end when it ran out). */
export function pomoPiece(was: { id: string; phase: string; endsAt: number; left: number | null; wait: boolean } | null,
  next: { id: string; left: number | null } | null, now: number, working: string[]): [string, TPomo] | null {
  if (!was || was.wait || was.left !== null) return null;   // only a phase that was running
  if (next && next.id === was.id && next.left === null) return null;   // still the same phase, still running
  const m = /^[wsl]([0-9a-z]{1,12})$/.exec(was.id);
  const start = m ? parseInt(m[1], 36) : NaN;
  if (!Number.isFinite(start) || start <= 0) return null;
  const end = Math.min(now, was.endsAt > 0 ? was.endsAt : now);
  if (end <= start) return null;
  return [was.id, [start, end, was.phase === "work" ? 0 : 1, was.phase === "work" ? working.slice(0, 20) : []]];
}
export function addPomo(l: TLive, piece: [string, TPomo], now: number): TLive {
  // Master 1.91 retest (review 2): no pruning of its own: the record is pruned where it is saved (core/timesave.ts writeLive), with the
  // pending ticks' policy, so no entry point drops what a pending finish still needs.
  return mergeLive(l, { ...emptyLive(now), pomo: { [piece[0]]: piece[1] } });
}

// ---------- the month records: what each finished task really took ----------
/** One finished task: title, minutes, the estimate it had (0 = none), when it was ticked; x: unticked again (not counted). */
export interface TDone { n: string; m: number; e: number; at: number; x?: 1; u?: number; w?: Span[]; c?: number; f?: number; rc?: 1; ss?: number[] }
// f (Master 1.91 closeout, review 4): the total a copy without intervals (an older build's, or one made before 1.91 r3) held: a floor the
// minutes never go below, kept through every merge (a self merge and a repeated mixed one too), so intervals that only account for
// part of it can never bring it down. rc (review 5): what this finish counted changed after it was first saved (an interval that
// reached it late, another device's): its run in the suggestions is never compared, whatever the minutes. ss: the starts of the
// spans it counted (their identities): two copies of one finish that counted different spans (another device's span inside the same
// minutes) are joined with rc, so a change of what was counted is seen even when the minutes stay the same.
// w, c (Master 1.91 r3): the finish's measured work as disjoint spans and its carried minutes, so two copies of one finish (two devices
// finished one tick) join interval by interval: m is then worked out from them (doneMin), never the larger of two totals. An older
// build keeps n, m, e, at and x only; a copy without w keeps its m as it is.
// u (Master 1.91 r2): when a 1.91 untick took the finish back (only with x): its minutes carry to the task's next finish (withCarry).
export interface TMonth { t: "month"; v: 1; mo: string; at: number; r: Record<string, TDone> }
const MONTH = /^\d{4}-(0[1-9]|1[0-2])$/;
export const TM = { perMonth: 600, keepMonths: 24 };

export function cleanTMonth(v: unknown): TMonth | null {
  const o = (v && typeof v === "object" ? v : null) as Record<string, any> | null;
  if (!o || o.t !== "month" || typeof o.mo !== "string" || !MONTH.test(o.mo)) return null;
  const r: Record<string, TDone> = {};
  for (const [k, x] of Object.entries(o.r && typeof o.r === "object" ? o.r : {})) {
    const d = x as Partial<TDone>;
    if (!d || typeof d !== "object" || !(num(d.m) >= 0) || !(num(d.at) > 0)) continue;
    const w = Array.isArray(d.w) ? unionSpans(d.w.filter((x: unknown) => okSpan(x) && (x as Span)[1] !== 0)) : null;
    r[k] = { n: cut(d.n), m: Math.round(d.m!), e: cleanEst(d.e) ?? 0, at: d.at!, ...(d.x ? { x: 1 as const } : {}), ...(d.x && num(d.u) > 0 ? { u: d.u } : {}),
      ...(w ? { w, c: num(d.c) >= 0 ? Math.round(d.c!) : 0 } : {}), ...(w && num(d.f) > 0 ? { f: Math.round(d.f!) } : {}), ...(d.rc ? { rc: 1 as const } : {}),
      ...(Array.isArray(d.ss) ? { ss: [...new Set((d.ss as unknown[]).filter((x): x is number => num(x) > 0))].sort((a, b) => a - b) } : {}) };
  }
  return { t: "month", v: 1, mo: o.mo, at: num(o.at) || 0, r };
}
/** Two copies of a month into one: every finish from both, an untick seen on either wins. */
export function mergeTMonth(x: TMonth, y: TMonth): TMonth {
  const a = cleanTMonth(x), b = cleanTMonth(y);
  if (!a || !b) return (a || b || x)!;
  const r: Record<string, TDone> = { ...a.r };
  for (const [k, d] of Object.entries(b.r)) r[k] = !r[k] ? d : sameDone(r[k], d);
  const keys = Object.keys(r).sort((p, q) => r[q].at - r[p].at).slice(0, TM.perMonth);
  return { t: "month", v: 1, mo: a.mo, at: Math.max(a.at, b.at), r: Object.fromEntries(keys.map((k) => [k, r[k]])) };
}
/** Master 1.91 r2: two copies of the same finish (its key): an untick on either wins (its time kept, the later), and the larger total
 *  (a finish only grows when intervals that reached it late are added), the same in either order. */
function sameDone(p: TDone, q: TDone): TDone {
  const x = !!(p.x || q.x), u = Math.max(p.u ?? 0, q.u ?? 0);
  const ss = p.ss && q.ss ? [...new Set([...p.ss, ...q.ss])].sort((a, b) => a - b) : p.ss ?? q.ss;
  // Two copies that counted different spans (the union is larger than either): what was counted changed (rc).
  const rc = !!(p.rc || q.rc || (p.ss && q.ss && (ss!.length > p.ss.length || ss!.length > q.ss.length)));
  const base = { n: p.n || q.n, e: Math.max(p.e, q.e), at: p.at, ...(x ? { x: 1 as const } : {}), ...(x && u > 0 ? { u } : {}), ...(rc ? { rc: 1 as const } : {}), ...(ss ? { ss } : {}) };
  // Master 1.91 r3: both with their intervals: joined, and the minutes worked out from them. Closeout (review 4): a copy without
  // intervals (an older build, which kept the full minutes it saw) is a floor, and every floor either copy carries stays one.
  const floor = Math.max(p.w ? p.f ?? 0 : p.m, q.w ? q.f ?? 0 : q.m);
  if (p.w && q.w) { const w = unionSpans([...p.w, ...q.w]), c = Math.max(p.c ?? 0, q.c ?? 0); return { ...base, m: Math.max(doneMin(w, c), floor), w, c, ...(floor > 0 ? { f: floor } : {}) }; }
  const one = p.w ? p : q.w ? q : null;
  if (!one) return { ...base, m: floor };
  return { ...base, m: Math.max(doneMin(one.w!, one.c ?? 0), floor, one.m), w: one.w, c: one.c, ...(floor > 0 ? { f: floor } : {}) };
}
/** Master 1.91 r3: two copies of one finish joined (as the month merge does). */
export const mergeDone = (p: TDone, q: TDone): TDone => sameDone(p, q);
/** Master 1.91 r3: a finish's minutes from its intervals and carry. */
export const doneMin = (w: Span[], c = 0) => Math.max(0, Math.round((spanTotal(w) + c * 60_000) / 60_000));
/** The month a finish belongs to, in the person's zone. */
export function monthOf(ts: number, tz: string): string { const w = wall(ts, tz); return `${w.y}-${String(w.mo).padStart(2, "0")}`; }
export const doneKey = (id: string, at: number) => `${id}.${Math.round(at).toString(36)}`;
/** A finish added to its month. */
export function addDone(m: TMonth | null, mo: string, id: string, d: TDone): TMonth {
  const base = m ?? { t: "month" as const, v: 1 as const, mo, at: 0, r: {} };
  return mergeTMonth(base, { t: "month", v: 1, mo, at: d.at, r: { [doneKey(id, d.at)]: d } });
}
/** The newest finish of a task not yet unticked, within the last 12 hours (for an untick): its key and record. */
export function lastDoneOf(months: TMonth[], id: string, now: number): { mo: string; key: string; d: TDone } | null {
  let best: { mo: string; key: string; d: TDone } | null = null;
  for (const m of months) for (const [k, d] of Object.entries(m.r))
    if (k.startsWith(id + ".") && !d.x && now - d.at <= TL.carryMs && d.at <= now + 60_000 && (!best || d.at > best.d.at)) best = { mo: m.mo, key: k, d };
  return best;
}
export function undoDone(m: TMonth, key: string, now: number): TMonth {
  const out = cleanTMonth(m)!;
  // Master 1.91 r2: the untick's time goes with it (its carry, withCarry); one already taken back is left as it is (a retry).
  if (out.r[key] && !out.r[key].x) out.r[key] = { ...out.r[key], x: 1, u: now };
  out.at = now;
  return out;
}
// ---------- Master 1.91 retest (review 5): the corrected finishes (their own record) ----------
/** The finishes whose counted inputs changed after they were first saved (TDone.rc), by key, with when that was seen. Kept in their
 *  own owner-only record (t "fix", one per person, fixed id): the released 1.90 fold skips it and its writer never rewrites it (it
 *  writes only the live record and month records), so a 1.90 month update that drops TDone.rc leaves this mark. Time spent keeps it
 *  with the suggestions on or off; the suggestions' reader never compares a run of a finish it names. */
export interface TFix { t: "fix"; v: 1; at: number; r: Record<string, number> }
export const emptyFix = (at = 0): TFix => ({ t: "fix", v: 1, at, r: {} });
export function cleanTFix(v: unknown): TFix | null {
  const o = (v && typeof v === "object" ? v : null) as Record<string, any> | null;
  if (!o || o.t !== "fix") return null;
  const out = emptyFix(num(o.at) || 0);
  for (const [k, t] of Object.entries(o.r && typeof o.r === "object" ? o.r : {})) if (typeof k === "string" && k.length <= 80 && k.includes(".") && num(t) > 0) out.r[k] = t as number;
  return out;
}
/** Two copies: every mark of both (a mark never goes away by a merge; only its age does, at a write: fixKeep). */
export function mergeTFix(x: TFix, y: TFix): TFix {
  const a = cleanTFix(x) ?? emptyFix(), b = cleanTFix(y) ?? emptyFix();
  const r = { ...a.r };
  for (const [k, t] of Object.entries(b.r)) r[k] = Math.max(r[k] ?? 0, t);
  return { t: "fix", v: 1, at: Math.max(a.at, b.at), r };
}
/** How long a mark is kept: past the suggestions' own window (core/intelrec.ts INTEL_KEEP_DAYS, 120), with a margin. */
export const FIX_KEEP_MS = 130 * 86_400_000;
/** Master 1.91 r2: a finish written or corrected (its total), under its key, keeping an untick. */
export function putDone(m: TMonth | null, mo: string, key: string, d: TDone): TMonth {
  const out = m ? cleanTMonth(m)! : { t: "month" as const, v: 1 as const, mo, at: 0, r: {} };
  const had = out.r[key];
  out.r[key] = had ? sameDone(had, d) : d;
  out.at = Math.max(out.at, d.at);
  return mergeTMonth(out, out);
}
/** Master 1.91 r2: every month holding finish `key` (one completion has one key; a zone or month edge can put it in two months). */
export function monthsWith(months: Iterable<TMonth>, key: string): { mo: string; d: TDone }[] {
  const out: { mo: string; d: TDone }[] = [];
  for (const m of months) if (m.r[key]) out.push({ mo: m.mo, d: m.r[key] });
  return out.sort((a, b) => a.mo.localeCompare(b.mo));
}
/** Master 1.91 r2: the finish of the completion ticked at `doneAt` (the task's own doneAt, taken before the untick cleared it): its
 *  exact key. An older build keyed a finish made more than a minute after the tick by when it was made: then the earliest finish of
 *  the task made from that tick on, within 12 hours (no later completion of the task can exist, it is the one being unticked).
 *  Null: that completion has no finish (it was never timed), and the history is left alone. */
export function completionOf(months: TMonth[], id: string, doneAt: number, u: number): { key: string; mos: string[]; d: TDone } | null {
  // Master 1.91 r3: only a finish the released 12 hour window allows, measured at the untick's own event time (tests/fixtures/
  // timeest-190.ts lastDoneOf): an old task reopened later never takes its finish back.
  const inWindow = (at: number) => u - at <= TL.carryMs && at <= u + 60_000;
  const exact = monthsWith(months, doneKey(id, doneAt));
  if (exact.length) return inWindow(exact[0].d.at) ? { key: doneKey(id, doneAt), mos: exact.map((x) => x.mo), d: exact.reduce((a, b) => sameDone(a, b.d), exact[0].d) } : null;
  let best: { key: string; d: TDone } | null = null;
  for (const m of months) for (const [k, d] of Object.entries(m.r))
    if (k.startsWith(id + ".") && k.slice(id.length + 1).length && d.at >= doneAt && d.at - doneAt <= TL.carryMs && inWindow(d.at) && (!best || d.at < best.d.at)) best = { key: k, d };
  if (!best) return null;
  const all = monthsWith(months, best.key);
  return { key: best.key, mos: all.map((x) => x.mo), d: all.reduce((a, b) => sameDone(a, b.d), all[0].d) };
}

/** The fixed record id for a person's live record or one month (a valid v4 shaped id made from both, so every device writes the same one). */
export function teRecId(userId: string, what: string): string {
  const str = `ttime|${userId}|${what}`;
  const h = [0x811c9dc5, 0x1b873593, 0xcc9e2d51, 0x85ebca6b];
  for (let i = 0; i < str.length; i++) for (let k = 0; k < 4; k++) { h[k] = Math.imul(h[k] ^ (str.charCodeAt(i) + k * 31), 0x01000193 + 2 * k) >>> 0; h[k] ^= h[(k + 1) % 4] >>> 13; }
  const x = h.map((n) => (n >>> 0).toString(16).padStart(8, "0")).join("");
  return `${x.slice(0, 8)}-${x.slice(8, 12)}-4${x.slice(13, 16)}-8${x.slice(17, 20)}-${x.slice(20, 32)}`;
}

/** Every stored "ttime" record folded: one live record and one per month (several copies, from older builds or two devices, merge). */
export function foldTime(stored: { id: string; data: unknown }[]): { live: TLive; liveIds: string[]; months: Map<string, { rec: TMonth; ids: string[] }>; fix: { rec: TFix; ids: string[] } } {
  let live = emptyLive();
  const liveIds: string[] = [];
  const months = new Map<string, { rec: TMonth; ids: string[] }>();
  const fix = { rec: emptyFix(), ids: [] as string[] };
  for (const d of stored) {
    const o = d.data as { t?: unknown } | null;
    if (o?.t === "live") { live = mergeLive(live, cleanLive(o)); liveIds.push(d.id); continue; }
    if (o?.t === "fix") { const x = cleanTFix(o); if (x) { fix.rec = mergeTFix(fix.rec, x); fix.ids.push(d.id); } continue; }
    const m = cleanTMonth(o);
    if (!m) continue;
    const had = months.get(m.mo);
    months.set(m.mo, had ? { rec: mergeTMonth(had.rec, m), ids: [...had.ids, d.id] } : { rec: m, ids: [d.id] });
  }
  return { live, liveIds, months, fix };
}

// ---------- learning: the same or a very similar name ----------
const STOP = new Set(["a", "an", "the", "to", "for", "of", "on", "in", "at", "my", "and", "with", "about"]);
/** A title's words for matching: lower case, no accents, no punctuation, small words and plural s off. */
export function nameWords(title: string): string[] {
  return String(title || "").normalize("NFKD").replace(/[̀-ͯ]/g, "").toLowerCase().replace(/[^a-z0-9\s]/g, " ")
    .split(/\s+/).filter((w) => w && !STOP.has(w)).map((w) => (w.length > 3 && w.endsWith("s") && !w.endsWith("ss") ? w.slice(0, -1) : w));
}
export const nameKey = (title: string) => nameWords(title).join(" ");
/** Master 1.88 (review finding 9): the same words, but letters and digits of every script are kept (nameWords keeps only a to z and
 *  0 to 9, so "Письмо 1" and "Тренировка 1" were both "1"). An ASCII title gives exactly nameKey. Used by the check-ins' history. */
export function nameKeyAll(title: string): string {
  return String(title || "").normalize("NFKD").replace(/\p{M}/gu, "").toLowerCase().replace(/[^\p{L}\p{N}\s]/gu, " ")
    .split(/\s+/).filter((w) => w && !STOP.has(w)).map((w) => (w.length > 3 && w.endsWith("s") && !w.endsWith("ss") ? w.slice(0, -1) : w)).join(" ");
}
function bigrams(s: string): Map<string, number> {
  const m = new Map<string, number>();
  const t = ` ${s} `;
  for (let i = 0; i < t.length - 1; i++) { const g = t.slice(i, i + 2); m.set(g, (m.get(g) ?? 0) + 1); }
  return m;
}
/** How alike two titles are, 0 to 1: the same words (in any order) is 1, otherwise the letter pairs they share. */
export function likeness(a: string, b: string): number {
  const ka = nameKey(a), kb = nameKey(b);
  if (!ka || !kb) return 0;
  if (ka === kb) return 1;
  const wa = [...new Set(ka.split(" "))].sort().join(" "), wb = [...new Set(kb.split(" "))].sort().join(" ");
  if (wa === wb) return 1;
  const x = bigrams(ka), y = bigrams(kb);
  let both = 0, all = 0;
  for (const [g, n] of x) { both += Math.min(n, y.get(g) ?? 0); all += n; }
  for (const n of y.values()) all += n;
  return all ? (2 * both) / all : 0;
}
/** Very similar: at least this alike, and both names long enough to judge (a short name must match exactly). */
export const LIKE_MIN = 0.82;
export const similar = (a: string, b: string) => {
  const ka = nameKey(a), kb = nameKey(b);
  if (!ka || !kb) return false;
  if (ka.length < 5 || kb.length < 5) return ka === kb;
  return likeness(a, b) >= LIKE_MIN;
};

/** Every finish kept (not unticked), newest first. */
export function allDone(months: Iterable<TMonth>): (TDone & { id: string })[] {
  // Master 1.91 r2: one finish once, by its key, whichever months hold it (a zone or month edge); an untick on any copy wins.
  const byKey = new Map<string, TDone>();
  for (const m of months) for (const [k, d] of Object.entries(m.r)) { const had = byKey.get(k); byKey.set(k, had ? sameDone(had, d) : d); }
  const out: (TDone & { id: string })[] = [];
  for (const [k, d] of byKey) if (!d.x && d.m > 0) out.push({ ...d, id: k.split(".")[0] });
  return out.sort((a, b) => b.at - a.at);
}
/** The past times of tasks with this name (the same task's earlier rounds count too), newest first, at most `n`. Same name first;
 *  only when there is none, the most alike very similar name. */
/** Each title's key, worked out once and kept (titles repeat a lot; Master 1.77 relearns every open task after a finish). */
const keyMemo = new Map<string, string>();
function memoKey(t: string): string {
  let v = keyMemo.get(t);
  if (v === undefined) { if (keyMemo.size > 5000) keyMemo.clear(); v = nameKey(t); keyMemo.set(t, v); }
  return v;
}
export function pastTimes(done: (TDone & { id: string })[], title: string, o: { n?: number; id?: string } = {}): number[] {
  const n = o.n ?? 6, key = nameKey(title);
  if (!key) return [];
  // Runs on every new task (core/actions.ts addTodo, on the main thread) over up to 24 months of finishes: each title's key is
  // worked out once, and each distinct name is compared once (not twice per finish, as before 17 Nov).
  const k = memoKey;
  const exact = done.filter((d) => (o.id && d.id === o.id) || k(d.n) === key);
  if (exact.length) return exact.slice(0, n).map((d) => d.m);
  let best = 0, bestKey = "";
  const seen = new Set<string>();
  for (const d of done) {
    const dk = k(d.n);
    if (!dk || seen.has(dk)) continue;
    seen.add(dk);
    if (!similar(d.n, title)) continue;
    const l = likeness(d.n, title);
    if (l > best) { best = l; bestKey = dk; }
  }
  return bestKey ? done.filter((d) => k(d.n) === bestKey).slice(0, n).map((d) => d.m) : [];
}
/** "Usually takes about": the middle of the past times, rounded (to 5 minutes under 2 hours, then 10, then 15 from 4 hours). Null with none. */
export function usualMin(times: number[]): number | null {
  const l = times.filter((x) => Number.isFinite(x) && x > 0).sort((a, b) => a - b);
  if (!l.length) return null;
  const mid = l.length % 2 ? l[(l.length - 1) / 2] : (l[l.length / 2 - 1] + l[l.length / 2]) / 2;
  const step = mid < 120 ? 5 : mid < 240 ? 10 : 15;
  return Math.max(5, Math.round(mid / step) * step);
}
// ---------- learning from how long a task really took (Master 1.77, the developer, 23 Nov 2026) ----------
// "after lets say 5 times of you completing the same task, it will say the expected time on the task which is the most common/
// average time you usually complete that same task. Also ignore abnormalies ... if you tick it in 2 mins then ignore that, pick
// the most accurate data."
//  - quick: a finish under 2 minutes is a quick tick, not real work (left out).
//  - far: a finish more than 3 times the middle of the recent ones, or under a third of it, is far from the rest (left out). A
//    ratio, not the IQR fence: task times spread by ratio (30 to 45 minutes, sometimes an hour), and with only 5 to 10 finishes
//    the quartiles are too shaky (the fence then drops ordinary times or keeps the 5 hour one). Middle x 3 keeps every normal
//    day and drops the 5 hour day of a 30 to 45 minute task; middle / 3 drops a 10 minute rush of a 40 minute task.
//  - Then the newest 20 clean finishes; with at least 5 of them, the expected time is their middle, rounded as usualMin does.
//  - Fewer than 5 clean finishes: no learned time at all.
export const LEARN = { need: 5, keep: 20, look: 60, quickMin: 2, far: 3 } as const;
export interface LeftOut { m: number; why: "quick" | "far" }
export interface Learned { min: number | null; used: number[]; out: LeftOut[] }
const middle = (l: number[]) => { const x = [...l].sort((a, b) => a - b); return x.length % 2 ? x[(x.length - 1) / 2] : (x[x.length / 2 - 1] + x[x.length / 2]) / 2; };
/** The learned time from past finishes (minutes, newest first): what was used, what was left out and why (only the left out ones
 *  among the finishes looked at, newest first, for Edit). */
export function learnFrom(times: number[]): Learned {
  const all = times.filter((x) => Number.isFinite(x) && x > 0).slice(0, LEARN.look);
  const real = all.filter((x) => x >= LEARN.quickMin);
  if (!real.length) return { min: null, used: [], out: all.map((m) => ({ m, why: "quick" as const })) };
  const mid = middle(real.slice(0, LEARN.keep));
  const isFar = (x: number) => x > mid * LEARN.far || x < mid / LEARN.far;
  const used: number[] = [], out: LeftOut[] = [];
  for (const m of all) {
    if (used.length >= LEARN.keep) break;
    if (m < LEARN.quickMin) out.push({ m, why: "quick" });
    else if (isFar(m)) out.push({ m, why: "far" });
    else used.push(m);
  }
  return { min: used.length >= LEARN.need ? usualMin(used) : null, used, out };
}
/** The learned time for a task: its own earlier rounds and tasks with the same (or, with none, a very similar) name. */
export const learnedFor = (done: (TDone & { id: string })[], title: string, id?: string): Learned => learnFrom(pastTimes(done, title, { n: LEARN.look, id }));

/** Whose expected time a task has: "own" (picked or typed, or No time set picked: Master never touches it), "learned" (Master's, from real
 *  times), or "none" yet (Master may learn one). */
export function estOwner(t: Pick<Todo, "est" | "estBy">): "own" | "learned" | "none" {
  if (t.estBy === "off") return "own";
  if (t.estBy === "past") return cleanEst(t.est) ? "learned" : "none";
  return cleanEst(t.est) ? "own" : "none";
}
/** The changes that bring each open task's learned time up to date: a new or changed learned time, or a learned time taken off
 *  (fewer than 5 clean finishes, including old ones learned from a single time before 1.77). Own times are never touched. */
export function relearn(tasks: { id: string; data: Pick<Todo, "title" | "est" | "estBy" | "done" | "example"> }[], done: (TDone & { id: string })[]): { id: string; est: number | null; estBy: "past" | null }[] {
  const out: { id: string; est: number | null; estBy: "past" | null }[] = [];
  for (const { id, data: t } of tasks) {
    if (t.done || t.example || estOwner(t) === "own") continue;
    const m = learnedFor(done, t.title, id).min;
    const had = t.estBy === "past" ? cleanEst(t.est) : null;
    if (m === had) continue;
    out.push(m ? { id, est: m, estBy: "past" } : { id, est: null, estBy: null });
  }
  return out;
}

/** "2 min (too quick), 5 h (far from the rest)". */
export const outWords = (l: LeftOut[]) => l.map((o) => `${estLabel(o.m)} (${o.why === "quick" ? TE_WORDS.quick : TE_WORDS.far})`).join(", ");
/** "35, 50, 40 min" (newest first), or "1 h 10 min, 50 min" when any is an hour or more. */
export function pastWords(times: number[]): string {
  if (!times.length) return "";
  return times.some((m) => m >= 60) ? times.map(estLabel).join(", ") : `${times.join(", ")} min`;
}

// ---------- free time today and the overload line ----------
/** The working hours that hold `now`, or the next ones that start today, in the person's zone: [start, end] and the day they
 *  started on ("YYYY-MM-DD"). Hours past midnight (22:00 to 06:00) at 02:00 are last night's. Equal hours: the whole day. */
export function workWindow(now: number, p: Pick<TePrefs, "from" | "to">, tz: string): { s: number; e: number; day: string } {
  const a = mins(p.from), b = mins(p.to);
  const at = (dayOffset: number, m: number) => { const w = wall(now, tz); const d = new Date(Date.UTC(w.y, w.mo - 1, w.d + dayOffset)); return zonedToTs(d.getUTCFullYear(), d.getUTCMonth() + 1, d.getUTCDate(), Math.floor(m / 60), m % 60, tz); };
  const dayAt = (dayOffset: number) => { const w = wall(now, tz); const d = new Date(Date.UTC(w.y, w.mo - 1, w.d + dayOffset)); return d.toISOString().slice(0, 10); };
  const yS = at(-1, a), yE = at(0, b);
  if (b <= a && now < yE && now >= yS) return { s: yS, e: yE, day: dayAt(-1) };
  const s = at(0, a);
  return { s, e: at(b <= a ? 1 : 0, b), day: dayAt(0) };
}
/** Free minutes left in the working hours: from now (or their start) to their end, less the meetings in that time (overlapping
 *  meetings count once, all day events never). */
export function freeMin(win: { s: number; e: number }, now: number, busy: { start: number; end: number; allDay?: boolean }[]): number {
  const from = Math.max(win.s, now);
  if (from >= win.e) return 0;
  const taken = unionSpans(busy.filter((b) => !b.allDay).map((b): Span => [Math.max(b.start, from), Math.min(b.end, win.e)]));
  return Math.max(0, Math.round(((win.e - from) - spanTotal(taken)) / 60_000));
}
/** The estimates still to do today: open tasks on today's list with an estimate, less the time already spent on the ones running. */
export function plannedMin(tasks: { id: string; est?: number | null; done?: boolean }[], spent: (id: string) => number = () => 0): number {
  let n = 0;
  for (const t of tasks) { const e = cleanEst(t.est); if (!t.done && e) n += Math.max(0, e - spent(t.id)); }
  return n;
}
/** Too much: at least 15 minutes more planned than free. */
export const OVER_MIN = 15;
/** The overload line: shown while today has more planned than free, the working hours are not over, and it was not already
 *  closed, acted on or gone by itself today (`seenDay`, synced). Null: no line. */
export function overloadLine(f: { on: boolean; planned: number; free: number; now: number; win: { s: number; e: number; day: string }; seenDay?: string | null }): { text: string; day: string } | null {
  if (!f.on || f.now >= f.win.e || f.seenDay === f.win.day) return null;
  if (f.planned - f.free < OVER_MIN || f.planned <= 0) return null;
  return { text: TE_WORDS.overload(f.planned, f.free), day: f.win.day };
}

/** Today's tasks for the plan: open, not due on a later day. (The list's own rule picks the repeating ones that are due.) */
export function todayTasks(list: Doc<Todo>[], today: string): Doc<Todo>[] {
  return list.filter((d) => !d.data.done && !(typeof d.data.due === "string" && d.data.due.slice(0, 10) > today));
}
