// Master Intelligence, the engine (Master 1.91, the developer: "which task to focus next, or which to do before the selected one, ONLY if repeated
// comparable timed runs support it"). Pure: no vault, no clock of its own, no DOM, no network. tests/intel.test.ts checks every rule
// and every threshold at its edge. The recorder is core/intelrec.ts; the page side is src/intel.ts; the Mac draws the card.
//
// The rules (the coordinator and the manager, 17 Dec 2026):
//  - Only runs recorded since the setting was turned on (no back-fill, no estimate) and only "comparable" ones: started by a click
//    in Master on every span, ticked by a click in Master, no other clock or shared Pomodoro at the same time, no schedule (a due time, a
//    deadline, a do on day, a Send to day), no carried minutes from an untick, not caught up from another device, not unticked,
//    2 to 240 minutes, within the last 120 days. Everything else is left out, never guessed.
//  - Measured time only: a claim compares the MEDIAN minutes of two groups of runs of the same task (by its name, as Time spent
//    learns it). How often an order happened is never a reason (a frequent order with no time gain suggests nothing).
//  - A claim needs at least 5 runs in each group, a gap of at least 20 percent AND 5 minutes, and at least 75 percent of all pairs
//    (one run from each group) agreeing (ties count half). Weekday only narrows a claim that already holds, and only when that
//    weekday alone holds too.
//  - Order: "with" = runs of B that began within 30 minutes after a comparable run of A finished, with nothing else timed in
//    between. "without" = runs of B whose previous timed run (within 30 minutes) was not A, or that had none. A run right after A
//    that is not comparable is in neither group.
//  - Gym: "with" = runs that began 0 to 6 hours after a finished workout (Finish pressed, 10 minutes to 4 hours long); "without" =
//    runs with no workout ending in the 24 hours before and none going on. Missing activity is never a workout.
//  - Breaks: only Pomodoro breaks the timer ran to their set length. "with" = runs that began within 10 minutes after such a break of
//    one length L, nothing timed in between; "without" = runs that began within 10 minutes after another timed run with no break
//    in between. AFK, sleep and lock gaps are never breaks (they are not recorded as such).
import { nameKeyAll } from "./timeest.ts";
import { wall } from "./tz.ts";
import type { TBrk, TRun } from "./intelrec.ts";

const MIN = 60_000, H = 60 * MIN, DAY = 24 * H;
/** Every threshold in one place (the coordinator: "keep them in one constants block with tests at their edges"). */
export const INTEL = {
  perArm: 5,            // runs needed in each group
  gapPct: 0.2,          // the faster median at least 20 percent below the other
  gapMin: 5,            // and at least 5 minutes below it
  agree: 0.75,          // and at least 75 percent of pairs agreeing
  followMs: 30 * MIN,   // "right after": began within 30 minutes of the previous finish
  windowDays: 120,      // only runs in the last 120 days (the recorder keeps no more)
  minRunMin: 2, maxRunMin: 240,
  tinySpanMs: MIN,      // a span under a minute (a start straight undone) does not move a run's start
  gymFromMs: 0, gymToMs: 6 * H, gymNoneMs: 24 * H, gymMinMs: 10 * MIN, gymMaxMs: 4 * H,
  breakFollowMs: 10 * MIN, breakSlackMs: MIN,
  cooldownPairMs: 2 * H, cooldownAnyMs: 20 * MIN, maxPerDay: 3,
  showSessions: 20,     // sessions listed per group in the evidence view (the rest are counted)
} as const;

// ---------- the inputs ----------
export interface Workout { s: number; e: number }
/** A finished workout from a stored fwork record (core/fitness.ts FitWorkout): Finish pressed, 10 minutes to 4 hours. Else null. */
export function workoutOf(w: { startedAt?: unknown; endedAt?: unknown } | null | undefined): Workout | null {
  const s = typeof w?.startedAt === "string" ? Date.parse(w.startedAt) : NaN, e = typeof w?.endedAt === "string" ? Date.parse(w.endedAt) : NaN;
  if (!Number.isFinite(s) || !Number.isFinite(e) || e - s < INTEL.gymMinMs || e - s > INTEL.gymMaxMs) return null;
  return { s, e };
}
/** A workout started and not finished (it may be going on): only its start. */
export function openWorkoutOf(w: { startedAt?: unknown; endedAt?: unknown } | null | undefined): number | null {
  const s = typeof w?.startedAt === "string" ? Date.parse(w.startedAt) : NaN;
  return Number.isFinite(s) && !(typeof w?.endedAt === "string" && w.endedAt) ? s : null;
}
/** page: the list page the suggestion is for; ambiguous: name keys shared by two or more tasks on that page (matched by id only). */
export interface Hist { runs: TRun[]; breaks: TBrk[]; gym: Workout[]; gymOpen: number[]; now: number; tz: string; page: string; ambiguous: Set<string> }
/** An open task that may be suggested: on the list page in question, not done, no schedule. */
export interface Cand { id: string; title: string }

// ---------- comparable runs ----------
const keyMemo = new Map<string, string>();
/** A title's key (core/timeest.ts nameKeyAll: the words, lower case, no small words, letters and digits of every script; an ASCII
 *  title gives exactly nameKey), worked out once per title. Master 1.91 r1 (review 16): a Cyrillic or Georgian name is never empty
 *  and never only its digits. */
export function keyOfTitle(t: string): string {
  let v = keyMemo.get(t);
  if (v === undefined) { if (keyMemo.size > 20_000) keyMemo.clear(); v = nameKeyAll(t); keyMemo.set(t, v); }
  return v;
}
export const keyOf = (r: { n: string }) => keyOfTitle(r.n);
/** A run that may be compared (see the rules at the top). */
export function comparable(r: TRun, now: number): boolean {
  return r.by === "t" && r.tk === "t" && !r.o && !r.x && !r.fx && !r.c && !r.cu && !r.sc && !!keyOf(r)
    && r.m >= INTEL.minRunMin && r.m <= INTEL.maxRunMin && r.f >= now - INTEL.windowDays * DAY && r.f <= now + MIN;
}
/** When a run really began: its first span of a minute or more (a start straight taken back does not count). */
export function startOf(r: TRun): number {
  return r.sp.find(([s, e]) => e - s >= INTEL.tinySpanMs)?.[0] ?? r.s;
}

// ---------- which runs are of a task (the manager's engine review, 17 Dec 2026) ----------
// A run is of task T when it IS T (the same task id: a repeating task keeps its id), or when it has T's name AND was on the list
// page the suggestion is for AND that name is not shared by two tasks on that page (an ambiguous name is matched by id only).
// Runs of same-named tasks on other lists are never mixed into a comparison; they still count as "something was timed" for the
// overlap and the "nothing in between" checks.
export interface Who { id: string; key: string }
export const whoOf = (c: Cand): Who => ({ id: c.id, key: keyOfTitle(c.title) });
export function isOf(h: Hist, r: TRun, w: Who): boolean {
  if (r.id === w.id) return true;
  return !!w.key && r.pg === h.page && !h.ambiguous.has(w.key) && keyOf(r) === w.key;
}
/** Has T's name but is not known to be T (another list, or an ambiguous name): left out of both groups. */
const looksLike = (h: Hist, r: TRun, w: Who) => !!w.key && keyOf(r) === w.key && !isOf(h, r, w);

// ---------- an index of the history, made once per history (a click never waits on a full scan per run) ----------
interface Index { byF: TRun[]; fs: number[]; spans: { s: number; e: number; r: TRun }[]; ss: number[]; maxSpan: number; brk: TBrk[]; be: number[]; maxBrk: number }
const indexes = new WeakMap<Hist, Index>();
/** The last position in sorted `a` holding a value <= x (-1: none). */
function lastAtMost(a: number[], x: number): number {
  let lo = 0, hi = a.length - 1, out = -1;
  while (lo <= hi) { const m = (lo + hi) >> 1; if (a[m] <= x) { out = m; lo = m + 1; } else hi = m - 1; }
  return out;
}
function indexOf(h: Hist): Index {
  let x = indexes.get(h);
  if (x) return x;
  const byF = [...h.runs].sort((a, b) => a.f - b.f);
  const spans = h.runs.flatMap((r) => r.sp.map(([s, e]) => ({ s, e, r }))).sort((a, b) => a.s - b.s);
  const brk = [...h.breaks].sort((a, b) => a.e - b.e);
  x = { byF, fs: byF.map((r) => r.f), spans, ss: spans.map((p) => p.s), maxSpan: spans.reduce((m, p) => Math.max(m, p.e - p.s), 0),
    brk, be: brk.map((b) => b.e), maxBrk: brk.reduce((m, b) => Math.max(m, b.e - b.s), 0) };
  indexes.set(h, x);
  return x;
}
/** Any span of a run other than `skip` inside (a, b), exclusive. */
function busy(h: Hist, a: number, b: number, skip: TRun): boolean {
  const x = indexOf(h);
  for (let i = lastAtMost(x.ss, b - 1); i >= 0 && x.spans[i].s > a - x.maxSpan; i--) {
    const p = x.spans[i];
    if (p.r !== skip && p.s < b && p.e > a) return true;
  }
  return false;
}
/** The run finished last before `r` began (any run with time, comparable or not, any list), within 30 minutes, and whether
 *  something else was timed in between. */
export function prevOf(h: Hist, r: TRun): { p: TRun; clear: boolean } | null {
  const x = indexOf(h), s = startOf(r);
  let i = lastAtMost(x.fs, s);
  while (i >= 0 && x.byF[i] === r) i--;
  const p = i >= 0 ? x.byF[i] : null;
  if (!p || s - p.f > INTEL.followMs) return null;
  return { p, clear: !busy(h, p.f, s, r) };
}
/** The newest Pomodoro break that ended at or before `s`. */
function breakBefore(h: Hist, s: number): TBrk | null {
  const x = indexOf(h), i = lastAtMost(x.be, s);
  return i >= 0 ? x.brk[i] : null;
}
/** Any break between a and b. */
function breakBetween(h: Hist, a: number, b: number): boolean {
  const x = indexOf(h);
  for (let i = lastAtMost(x.be, b + x.maxBrk); i >= 0 && x.brk[i].e > a; i--) if (x.brk[i].s < b && x.brk[i].e > a) return true;
  return false;
}

// ---------- a claim ----------
export const median = (l: number[]) => { const x = [...l].sort((a, b) => a - b); return x.length % 2 ? x[(x.length - 1) / 2] : (x[x.length / 2 - 1] + x[x.length / 2]) / 2; };
export interface Claim { ok: boolean; withM: number; withoutM: number; nWith: number; nWithout: number; gap: number; pct: number; agree: number }
/** Two groups of minutes: does "with" hold as clearly faster? */
export function claimOf(withMin: number[], withoutMin: number[]): Claim {
  const nWith = withMin.length, nWithout = withoutMin.length;
  if (nWith < INTEL.perArm || nWithout < INTEL.perArm) return { ok: false, withM: 0, withoutM: 0, nWith, nWithout, gap: 0, pct: 0, agree: 0 };
  const withM = median(withMin), withoutM = median(withoutMin), gap = withoutM - withM, pct = withoutM > 0 ? gap / withoutM : 0;
  let wins = 0;
  for (const a of withMin) for (const b of withoutMin) wins += a < b ? 1 : a === b ? 0.5 : 0;
  const agree = wins / (nWith * nWithout);
  // A tiny slack so a gap of exactly 20 percent passes (floating point).
  const ok = gap >= INTEL.gapMin && pct >= INTEL.gapPct - 1e-9 && agree >= INTEL.agree - 1e-9;
  return { ok, withM, withoutM, nWith, nWithout, gap, pct, agree };
}

/** One session in the evidence: the target task's run, and what came before it. */
export interface Session { r: TRun; before: string }
export interface Groups { with: Session[]; without: Session[] }
/** The kind of comparison. */
export type Kind = "next" | "before" | "gym" | "break";
export interface Found { kind: Kind; target: Cand; other: Cand | null; len: number | null; claim: Claim; groups: Groups; weekday: number | null }

/** Weekday refine: the same groups narrowed to `wd`, used only if the full claim holds and the narrowed one holds too. */
function refine(g: Groups, full: Claim, wd: number): { claim: Claim; groups: Groups; weekday: number | null } {
  const ng = { with: g.with.filter((x) => x.r.wd === wd), without: g.without.filter((x) => x.r.wd === wd) };
  const c = claimOf(ng.with.map((x) => x.r.m), ng.without.map((x) => x.r.m));
  return c.ok ? { claim: c, groups: ng, weekday: wd } : { claim: full, groups: g, weekday: null };
}
const mins = (g: Session[]) => g.map((x) => x.r.m);
/** The comparable runs of `w`, the only ones a comparison is made of. */
const runsOf = (h: Hist, w: Who) => h.runs.filter((r) => comparable(r, h.now) && isOf(h, r, w));

/** Order: runs of `target` right after a run of `pred` against the others. The minutes are the target's own. */
export function orderGroups(h: Hist, target: Who, pred: Who): Groups {
  const out: Groups = { with: [], without: [] };
  for (const r of runsOf(h, target)) {
    const pv = prevOf(h, r);
    if (pv && isOf(h, pv.p, pred)) {
      if (pv.clear && comparable(pv.p, h.now)) out.with.push({ r, before: pv.p.n });
      continue;   // right after the other task but not comparable: in neither group
    }
    if (pv && looksLike(h, pv.p, pred)) continue;   // after a task of that name on another list: in neither group
    out.without.push({ r, before: pv ? pv.p.n : "" });
  }
  return out;
}
/** Gym: runs of `target` 0 to 6 hours after a finished workout against runs with no logged workout in the 24 hours before. */
export function gymGroups(h: Hist, target: Who): Groups {
  const out: Groups = { with: [], without: [] };
  for (const r of runsOf(h, target)) {
    const s = startOf(r);
    if (h.gym.some((w) => w.s <= s && w.e > s) || h.gymOpen.some((o) => o <= s && s - o <= INTEL.gymMaxMs)) continue;   // during one
    const after = h.gym.filter((w) => s - w.e >= INTEL.gymFromMs && s - w.e <= INTEL.gymToMs).sort((a, b) => b.e - a.e)[0];
    if (after) { out.with.push({ r, before: String(Math.max(0, Math.round((s - after.e) / MIN))) }); continue; }
    if (!h.gym.some((w) => s - w.e >= 0 && s - w.e <= INTEL.gymNoneMs)) out.without.push({ r, before: "" });
  }
  return out;
}
/** A Pomodoro break the timer ran to its set length. */
export const fullBreak = (b: TBrk) => b.e - b.s >= b.len * MIN - INTEL.breakSlackMs;
/** Breaks of length `len`: runs of `target` within 10 minutes after one against runs within 10 minutes after other work, no break. */
export function breakGroups(h: Hist, target: Who, len: number): Groups {
  const out: Groups = { with: [], without: [] };
  for (const r of runsOf(h, target)) {
    const s = startOf(r);
    const b = breakBefore(h, s);
    if (b && s - b.e <= INTEL.breakFollowMs) {
      if (fullBreak(b) && b.len === len && !busy(h, b.e, s, r)) out.with.push({ r, before: String(b.len) });
      continue;   // after another kind of break: in neither group
    }
    const pv = prevOf(h, r);
    if (pv && pv.clear && s - pv.p.f <= INTEL.breakFollowMs && !breakBetween(h, pv.p.f, s)) out.without.push({ r, before: pv.p.n });
  }
  return out;
}

const weekdayOf = (now: number, tz: string) => { const w = wall(now, tz); return new Date(Date.UTC(w.y, w.mo - 1, w.d)).getUTCDay(); };
function best(list: Found[]): Found | null {
  return list.sort((a, b) => b.claim.pct - a.claim.pct || b.claim.gap - a.claim.gap || a.target.id.localeCompare(b.target.id))[0] ?? null;
}
function found(h: Hist, kind: Kind, target: Cand, other: Cand | null, len: number | null, g: Groups): Found | null {
  const c = claimOf(mins(g.with), mins(g.without));
  if (!c.ok) return null;
  const r = refine(g, c, weekdayOf(h.now, h.tz));
  return { kind, target, other, len, claim: r.claim, groups: r.groups, weekday: r.weekday };
}

/** After a click ticked `done`: the open task (of `cands`) best done next, by measured time after it, or null. */
export function suggestNext(h: Hist, done: Cand, cands: Cand[]): Found | null {
  const p = whoOf(done);
  if (!p.key) return null;
  const out: Found[] = [];
  for (const c of cands) {
    const t = whoOf(c);
    if (!t.key || t.key === p.key || c.id === done.id) continue;
    const f = found(h, "next", c, done, null, orderGroups(h, t, p));
    if (f) out.push(f);
  }
  return best(out);
}
/** After a click chose `chosen` for Working on: an open task (of `cands`) that, done first, went with a faster `chosen`, or null. */
export function suggestBefore(h: Hist, chosen: Cand, cands: Cand[]): Found | null {
  const t = whoOf(chosen);
  if (!t.key) return null;
  const out: Found[] = [];
  for (const c of cands) {
    const p = whoOf(c);
    if (!p.key || p.key === t.key || c.id === chosen.id) continue;
    const f = found(h, "before", c, chosen, null, orderGroups(h, t, p));
    if (f) out.push(f);
  }
  return best(out);
}
/** After a click chose `chosen`: the gym first, when runs of it went faster after a finished workout. Null after one in the last
 *  6 hours or during one (nothing to suggest), or when history does not hold. */
export function suggestGym(h: Hist, chosen: Cand): Found | null {
  const t = whoOf(chosen);
  if (!t.key) return null;
  if (h.gym.some((w) => h.now - w.e >= 0 && h.now - w.e <= INTEL.gymToMs) || h.gymOpen.some((o) => o <= h.now && h.now - o <= INTEL.gymMaxMs)) return null;
  return found(h, "gym", chosen, null, null, gymGroups(h, t));
}
/** After a click ticked a task: a break of a length the history supports before one of `cands`, or null. */
export function suggestBreak(h: Hist, cands: Cand[]): Found | null {
  const lens = [...new Set(h.breaks.filter(fullBreak).map((b) => b.len))];
  if (!lens.length) return null;
  const out: Found[] = [];
  for (const c of cands) {
    const t = whoOf(c);
    if (!t.key) continue;
    for (const len of lens) { const f = found(h, "break", c, null, len, breakGroups(h, t, len)); if (f) out.push(f); }
  }
  return best(out);
}

// ---------- when a card may show (dedupe and cooldowns) ----------
export interface Seen { pair: Record<string, number>; any: number; day: string; count: number }
export const emptySeen = (): Seen => ({ pair: {}, any: 0, day: "", count: 0 });
export const pairKey = (f: Pick<Found, "kind" | "target" | "other" | "len">) => `${f.kind}|${f.target.id}|${f.other ? f.other.id : ""}|${f.len ?? ""}`;
export function cleanSeen(v: unknown): Seen {
  const o = (v && typeof v === "object" ? v : {}) as Record<string, unknown>;
  const pair: Record<string, number> = {};
  for (const [k, t] of Object.entries(o.pair && typeof o.pair === "object" ? o.pair as object : {})) if (typeof t === "number" && Number.isFinite(t) && k.length <= 400) pair[k] = t;
  return { pair, any: typeof o.any === "number" ? o.any : 0, day: typeof o.day === "string" ? o.day : "", count: typeof o.count === "number" ? o.count : 0 };
}
/** May this card show now? Not the same pair again on the same day or within 2 hours, not within 20 minutes of any card, at most 3 a day. */
export function mayShow(seen: Seen, key: string, now: number, day: string): boolean {
  const last = seen.pair[key];
  if (last !== undefined && (now - last < INTEL.cooldownPairMs || seen.pair[`${key}@`] === Date.parse(day))) return false;
  if (now - seen.any < INTEL.cooldownAnyMs) return false;
  return !(seen.day === day && seen.count >= INTEL.maxPerDay);
}
export function noteShown(seen: Seen, key: string, now: number, day: string): Seen {
  const pair: Record<string, number> = {};
  for (const [k, t] of Object.entries(seen.pair)) if (now - t < 2 * DAY) pair[k] = t;   // old marks go
  pair[key] = now; pair[`${key}@`] = Date.parse(day);
  return { pair, any: now, day, count: seen.day === day ? seen.count + 1 : 1 };
}

// ---------- the words (every one for the developer's approval) ----------
export const INTEL_WORDS = {
  yes: "Yes",
  no: "No",
  how: "Show me how you know",
  close: "Close",
  nextTitle: (k: string) => `Next: ${k}?`,
  nextLine: (p: string, k: string, c: Claim) => `Right after ${p}, ${k} took ${mn(c.withM)} (median of ${c.nWith}) against ${mn(c.withoutM)} otherwise (${c.nWithout}).`,
  beforeTitle: (a: string, b: string) => `${a} before ${b}?`,
  beforeLine: (a: string, b: string, c: Claim) => `When ${a} came right before it, ${b} took ${mn(c.withM)} (median of ${c.nWith}) against ${mn(c.withoutM)} otherwise (${c.nWithout}).`,
  gymTitle: (b: string) => `Gym before ${b}?`,
  gymLine: (b: string, c: Claim) => `${b} took ${mn(c.withM)} within 6 hours after a finished workout (median of ${c.nWith}) against ${mn(c.withoutM)} with no logged workout in the 24 hours before (${c.nWithout}).`,
  gymYes: "Yes opens Gym. Nothing is logged.",
  breakTitle: (len: number, k: string) => `A ${len} minute break before ${k}?`,
  breakLine: (len: number, k: string, c: Claim) => `After a ${len} minute Pomodoro break, ${k} took ${mn(c.withM)} (median of ${c.nWith}) against ${mn(c.withoutM)} straight after other work (${c.nWithout}).`,
  breakYes: (len: number) => `Yes starts your ${len} minute Pomodoro break.`,
  breakNoYes: (len: number) => `Advice only: your Pomodoro break is not ${len} minutes right now.`,
  onDay: (day: string) => `On ${day}s: `,
  // The evidence view
  evTitle: "How Master knows",
  evWith: { next: (p: string) => `Right after ${p}`, before: (p: string) => `Right after ${p}`, gym: () => "After a finished workout", break: (len: number) => `After a ${len} minute break` },
  evWithout: { next: () => "Otherwise", before: () => "Otherwise", gym: () => "No logged workout in the 24 hours before", break: () => "Straight after other work" },
  evGroup: (label: string, n: number, task: string, m: number) => `${label}: ${n} sessions of ${task}, median ${mn(m)} for ${task} alone`,
  evAfter: (t: string) => `after ${t}`,
  evFirst: "nothing timed just before",
  evGymAgo: (m: number) => `workout ended ${mn(m)} before`,
  evNoGym: "no logged workout",
  evBreak: (len: number) => `after a ${len} min break`,
  evMore: (n: number) => `and ${n} more`,
  evGap: (task: string, gap: number, pct: number) => `Difference: ${task} took ${mn(gap)} less (${Math.round(pct * 100)} percent) between the medians.`,
  evAgree: (pct: number) => `${Math.round(pct * 100)} percent of pairs went the same way.`,
  evProvenance: "From your own timed runs in this vault, recorded by Master from version 1.91 on, last 120 days. Only runs you started and ticked yourself, with no other task timed at the same time, no schedule, and not unticked.",
  evQualifier: "This is what happened before, not a promise. Something else may explain the difference.",
  weekdays: ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"],
  months: ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"],
} as const;
/** Minutes for the card: "32 min", "1 h 5 min". Halves (a median of an even count) are rounded. */
export function mn(m: number): string {
  const n = Math.max(0, Math.round(m)), h = Math.floor(n / 60), r = n % 60;
  return h === 0 ? `${r} min` : r === 0 ? `${h} h` : `${h} h ${r} min`;
}
const W = INTEL_WORDS;
/** "Tue 3 Dec". */
export function dayLabel(ts: number, tz: string): string {
  const w = wall(ts, tz), wd = new Date(Date.UTC(w.y, w.mo - 1, w.d)).getUTCDay();
  return `${W.weekdays[wd].slice(0, 3)} ${w.d} ${W.months[w.mo - 1]}`;
}

// ---------- what the Mac is sent ----------
export interface CardOut {
  pid: string; kind: Kind; title: string; line: string; note: string | null; yes: boolean;
  /** For Yes: the task to focus (next, before), or the Pomodoro op (break), or the Gym view (gym). */
  task: string | null;
  evidence: EvidenceOut;
}
export interface EvidenceOut {
  title: string;
  groups: { head: string; rows: { day: string; order: string; min: string }[]; more: string | null }[];
  gap: string; agree: string; provenance: string; qualifier: string; close: string;
}
function rowsOf(f: Found, list: Session[], side: "with" | "without", tz: string) {
  const sorted = [...list].sort((a, b) => b.r.s - a.r.s);
  const shown = sorted.slice(0, INTEL.showSessions);
  const order = (x: Session) => {
    if (f.kind === "gym") return side === "with" ? W.evGymAgo(Number(x.before)) : W.evNoGym;
    if (f.kind === "break" && side === "with") return W.evBreak(Number(x.before));
    return x.before ? W.evAfter(x.before) : W.evFirst;
  };
  return { rows: shown.map((x) => ({ day: dayLabel(x.r.s, tz), order: order(x), min: mn(x.r.m) })), more: sorted.length > shown.length ? W.evMore(sorted.length - shown.length) : null };
}
export function evidenceOf(f: Found, tz: string): EvidenceOut {
  const c = f.claim;
  const withLabel = f.kind === "gym" ? W.evWith.gym() : f.kind === "break" ? W.evWith.break(f.len ?? 0)
    : f.kind === "next" ? W.evWith.next(f.other!.title) : W.evWith.before(f.target.title);
  const withoutLabel = W.evWithout[f.kind]();
  const a = rowsOf(f, f.groups.with, "with", tz), b = rowsOf(f, f.groups.without, "without", tz);
  return {
    title: W.evTitle,
    groups: [{ head: W.evGroup(withLabel, c.nWith, f.kind === "before" ? f.other!.title : f.target.title, c.withM), ...a },
      { head: W.evGroup(withoutLabel, c.nWithout, f.kind === "before" ? f.other!.title : f.target.title, c.withoutM), ...b }],
    gap: W.evGap(f.kind === "before" ? f.other!.title : f.target.title, c.gap, c.pct), agree: W.evAgree(c.agree), provenance: W.evProvenance, qualifier: W.evQualifier, close: W.close,
  };
}
/** The card's words. `breakLen`: the Pomodoro break length a Yes would start now (null: no Yes). */
export function cardOf(f: Found, pid: string, tz: string, breakYes: number | null): CardOut {
  const c = f.claim, day = f.weekday !== null ? W.onDay(W.weekdays[f.weekday]) : "";
  const ev = evidenceOf(f, tz);
  switch (f.kind) {
    case "next": return { pid, kind: f.kind, title: W.nextTitle(f.target.title), line: day + W.nextLine(f.other!.title, f.target.title, c), note: null, yes: true, task: f.target.id, evidence: ev };
    case "before": return { pid, kind: f.kind, title: W.beforeTitle(f.target.title, f.other!.title), line: day + W.beforeLine(f.target.title, f.other!.title, c), note: null, yes: true, task: f.target.id, evidence: ev };
    case "gym": return { pid, kind: f.kind, title: W.gymTitle(f.target.title), line: day + W.gymLine(f.target.title, c), note: W.gymYes, yes: true, task: null, evidence: ev };
    case "break": {
      const yes = breakYes !== null && breakYes === f.len;
      return { pid, kind: f.kind, title: W.breakTitle(f.len!, f.target.title), line: day + W.breakLine(f.len!, f.target.title, c), note: yes ? W.breakYes(f.len!) : W.breakNoYes(f.len!), yes, task: null, evidence: ev };
    }
  }
}
/** The prompt's identity: what it suggests and the history it stands on. A Yes is refused when this no longer matches. */
export function promptId(account: string, page: string, f: Found): string {
  const ids = [...f.groups.with, ...f.groups.without].map((x) => `${x.r.id}.${x.r.f}`).sort().join(",");
  const str = `${account}|${page}|${pairKey(f)}|${f.target.id}|${f.other?.id ?? ""}|${ids}`;
  let h1 = 0x811c9dc5, h2 = 0x1b873593;
  for (let i = 0; i < str.length; i++) { h1 = Math.imul(h1 ^ str.charCodeAt(i), 0x01000193) >>> 0; h2 = Math.imul(h2 ^ str.charCodeAt(i), 0x5bd1e995) >>> 0; }
  return h1.toString(36) + h2.toString(36);
}
