// Master Intelligence, from the vault to a card and back (Master 1.91). Pure: a vault view in, a suggestion or a verdict out (no clock of
// its own, no DOM, no network, no writes). tests/intelflow.test.ts checks it; src/intel.ts is the page side that calls it.
//
//  - The history: the runs and breaks the recorder kept (core/intelrec.ts), finished workouts (Fitness "fwork" records, Finish
//    pressed), nothing else. Read only while the setting is on (the caller checks before calling).
//  - The tasks it may name: open tasks on the same list page as the task that was ticked or chosen, not done, not cleared, not an
//    example, not in the AI Inbox, no schedule, not being worked on (for "next"), with a name.
//  - After a click ticked a task: the best of "next" and "a break first". After a click chose Working on: the best of "do this
//    first" and "gym first". Only the strongest measured claim shows; none when history does not hold.
//  - A Yes is checked again against the vault as it is at that moment (verdictYes): the same account, the setting still on, no
//    private mode, the task still open on the same page, and the same suggestion on the same history (the prompt id). Anything
//    else is refused and nothing changes.
import type { Settings, Todo } from "./model.ts";
import { workingIdsOf } from "./model.ts";
import * as R from "./intelrec.ts";
import { cleanTFix, cleanTMonth, mergeDone, type TDone, type TMonth } from "./timeest.ts";
import * as I from "./intel.ts";
import { cleanGroups } from "./groups.ts";
import { cleanPages, pageOfTask } from "./lists.ts";
import { cleanRun, isBreak, nextPhase, pomoPrefs, resolve } from "./pomodoro.ts";

/** The vault as the page holds it, and its settings (core/select.ts settingsData, which folds several settings copies). */
export interface FlowView { status: string; role: string | null; userId: string | null; docs: Map<string, { id: string; kind: string; data: unknown }>; st: Partial<Settings> }
export type Trigger = { kind: "tick" | "work"; id: string };
export interface Prompt { pid: string; account: string; page: string; trigger: Trigger; found: I.Found }

const settingsOf = (v: FlowView): Partial<Settings> => v.st ?? {};
const todoOf = (v: FlowView, id: string): Todo | null => { const d = v.docs.get(id); return d?.kind === "todo" ? (d.data as Todo) : null; };
export function pageOfIn(st: Partial<Settings>, t: Todo): string {
  return pageOfTask(t, new Set(cleanGroups(st.tmGroups).map((g) => g.id)), cleanPages(st.tmPages));
}
/** An open task that may be named in a suggestion. */
export function eligible(t: Todo | null): t is Todo {
  return !!t && !t.done && !t.clearedAt && !t.example && !t.aiInbox && !R.hasSchedule(t) && !!t.title?.trim();
}

/** Name keys shared by two or more tasks on `page` (not cleared): matched by task id only (core/intel.ts isOf). */
export function ambiguousOn(v: FlowView, page: string): Set<string> {
  const st = settingsOf(v), seen = new Set<string>(), out = new Set<string>();
  for (const d of v.docs.values()) {
    if (d.kind !== "todo") continue;
    const t = d.data as Todo;
    if (t.clearedAt || !t.title?.trim() || pageOfIn(st, t) !== page) continue;
    const k = I.keyOfTitle(t.title);
    if (!k) continue;
    if (seen.has(k)) out.add(k); else seen.add(k);
  }
  return out;
}
/** The history the engine reads, for a suggestion on list page `page`. */
/** Master 1.91 r1 (review 2): a run whose finish Time spent took back (its month record, an untick from any device or build, made
 *  with the suggestions on or off, before or after the run arrived) is unticked here too. */
export function histOf(v: FlowView, now: number, tz: string, page: string): I.Hist {
  const tt = [...v.docs.values()].filter((d) => d.kind === R.INTEL_KIND);
  const all = R.allRuns([...R.foldRuns(tt).values()].map((x) => x.rec)), breaks = all.breaks;
  const tms = tt.map((d) => cleanTMonth(d.data)).filter((m): m is TMonth => !!m);
  const fixed = new Set<string>();
  for (const d of tt) { const x = cleanTFix(d.data); if (x) for (const k of Object.keys(x.r)) fixed.add(k); }
  // Master 1.91 r3 (review 5): a run whose finish Time spent now counts differently (recalculated after the run was saved, on any
  // device, with the suggestions on or off) is disqualified on read too.
  const total = new Map<string, TDone>();
  for (const m of tms) for (const [k, d] of Object.entries(m.r)) { const had = total.get(k); total.set(k, had ? mergeDone(had, d) : d); }
  const runs = R.withUnticked(all.runs, R.unticked(tms)).map((r) => {
    const k = R.runKey(r.id, r.f), d = total.get(k);
    // Closeout (review 5): also when what the finish counted changed at the same minutes (Time spent's own mark, rc). Retest: or
    // when Time spent's corrected finishes record names it (kept where a 1.90 month update cannot drop it).
    return ((d && (d.m !== r.m || d.rc)) || fixed.has(k)) && !r.fx ? { ...r, fx: 1 as const } : r;
  });
  const gym: I.Workout[] = [], gymOpen: number[] = [];
  for (const d of v.docs.values()) {
    if (d.kind !== "fwork") continue;
    const w = I.workoutOf(d.data as { startedAt?: unknown; endedAt?: unknown });
    if (w) gym.push(w);
    else { const o = I.openWorkoutOf(d.data as { startedAt?: unknown; endedAt?: unknown }); if (o !== null) gymOpen.push(o); }
  }
  return { runs, breaks, gym, gymOpen, now, tz, page, ambiguous: ambiguousOn(v, page) };
}
/** The open tasks on `page`, but `not`. */
export function candsOf(v: FlowView, page: string, not: Set<string>): I.Cand[] {
  const st = settingsOf(v), out: I.Cand[] = [];
  for (const d of v.docs.values()) {
    if (d.kind !== "todo" || not.has(d.id)) continue;
    const t = d.data as Todo;
    if (eligible(t) && pageOfIn(st, t) === page) out.push({ id: d.id, title: t.title.trim() });
  }
  return out.sort((a, b) => a.id.localeCompare(b.id));
}

/** The page's gates (the Mac adds its own: 1Password or Signal in front, the screen locked, a card already out, Reduce Motion for
 *  the look): an unlocked owner vault, the setting and Time spent on (`enabled`), no private mode, Do Not Disturb not muting the
 *  island (`dndIsland`). */
export function pageGate(v: FlowView, enabled: boolean, dndIsland: boolean): boolean {
  return v.status === "unlocked" && v.role === "owner" && !!v.userId && enabled && !settingsOf(v).privateMode && !dndIsland;
}

/** The suggestion for a click, or null. */
export function suggestFor(v: FlowView, trig: Trigger, now: number, tz: string): Prompt | null {
  if (v.status !== "unlocked" || v.role !== "owner" || !v.userId) return null;
  const t = todoOf(v, trig.id);
  if (!t || !t.title?.trim() || t.example) return null;
  const st = settingsOf(v), page = pageOfIn(st, t), h = histOf(v, now, tz, page);
  const self: I.Cand = { id: trig.id, title: t.title.trim() };
  let found: I.Found | null = null;
  if (trig.kind === "tick") {
    if (!t.done) return null;
    const cands = candsOf(v, page, new Set([trig.id, ...workingIdsOf(st)]));
    found = pickBest([I.suggestNext(h, self, cands), I.suggestBreak(h, cands)]);
  } else {
    if (!eligible(t)) return null;
    const cands = candsOf(v, page, new Set([trig.id]));
    found = pickBest([I.suggestBefore(h, self, cands), I.suggestGym(h, self)]);
  }
  if (!found) return null;
  return { pid: I.promptId(v.userId, page, found), account: v.userId, page, trigger: trig, found };
}
const pickBest = (l: (I.Found | null)[]) => l.filter((x): x is I.Found => !!x).sort((a, b) => b.claim.pct - a.claim.pct || (a.kind === "next" || a.kind === "before" ? -1 : 1))[0] ?? null;

/** The working set after a Yes (core/actions.ts swapWorkingOn, one write): `off` out, `on` first, every other task as it was. */
export function swapWorking(ids: readonly string[], off: string | null, on: string): string[] {
  return [on, ...ids.filter((x) => x !== on && x !== off)];
}

/** The Pomodoro op a break Yes would use now, and the length it would start (minutes): a break waiting to start ("begin"), or a
 *  running work session whose next phase is a break ("skip"). Null: no Pomodoro break is there to start. */
export function breakNow(st: Partial<Settings>, now: number): { op: "begin" | "skip"; len: number } | null {
  const prefs = pomoPrefs(st.pomodoro);
  if (!prefs.on) return null;
  const r = resolve(cleanRun(st.pomoRun), prefs, now);
  if (!r) return null;
  if (r.wait && isBreak(r.phase)) return { op: "begin", len: r.phase === "long" ? prefs.long : prefs.short };
  if (!r.wait && r.left === null && r.phase === "work") {
    const nx = nextPhase(r, prefs);
    if (isBreak(nx.phase)) return { op: "skip", len: nx.phase === "long" ? prefs.long : prefs.short };
  }
  return null;
}

export type Verdict =
  | { ok: true; act: "focus"; task: string; off: string | null }
  | { ok: true; act: "gym" }
  | { ok: true; act: "break"; op: "begin" | "skip"; len: number }
  | { ok: false; why: "vault" | "off" | "private" | "stale" | "task" | "page" | "nobreak" };
/** A Yes on the card with prompt `p`: checked against the vault now. `enabled`: the setting (and Time spent) on now. */
export function verdictYes(p: Prompt, pid: string, v: FlowView, enabled: boolean, now: number, tz: string): Verdict {
  if (v.status !== "unlocked" || v.role !== "owner" || v.userId !== p.account) return { ok: false, why: "vault" };
  if (!enabled) return { ok: false, why: "off" };
  const st = settingsOf(v);
  if (st.privateMode) return { ok: false, why: "private" };
  if (pid !== p.pid) return { ok: false, why: "stale" };
  const f = p.found;
  if (f.kind === "next" || f.kind === "before") {
    const t = todoOf(v, f.target.id);
    if (!eligible(t) || t.title.trim() !== f.target.title) return { ok: false, why: "task" };
    if (pageOfIn(st, t) !== p.page) return { ok: false, why: "page" };
  }
  // The same suggestion, on the same history, for the same click.
  const again = suggestFor(v, p.trigger, now, tz);
  if (!again || again.pid !== p.pid) return { ok: false, why: "stale" };
  if (f.kind === "next") return { ok: true, act: "focus", task: f.target.id, off: null };
  if (f.kind === "before") {
    // The task chosen a moment ago steps aside for the one to do first (both through Working on), so the two never run at once.
    const chosen = todoOf(v, p.trigger.id);
    return { ok: true, act: "focus", task: f.target.id, off: chosen && workingIdsOf(st).includes(p.trigger.id) ? p.trigger.id : null };
  }
  if (f.kind === "gym") return { ok: true, act: "gym" };
  const b = breakNow(st, now);
  if (!b || b.len !== f.len) return { ok: false, why: "nobreak" };
  return { ok: true, act: "break", op: b.op, len: b.len };
}
