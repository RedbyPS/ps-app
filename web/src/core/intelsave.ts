// Master Intelligence, the recorder's writes (Master 1.91). The rules of what is recorded are core/intelrec.ts; this file is HOW it is
// written, bound to one vault session (the manager's pre-merge review of 02de0b0b, 17 Dec 2026):
//  1. A capture is taken before the first wait: the account, its session (core/timesave.ts bumps it on every lock, unlock, sign
//     out, account switch and every turn of the setting) and that the setting is on. After EVERY wait the capture must still be
//     current (the same account and session, unlocked, owner, setting on), else nothing more is written.
//  2. Each month is folded from ONE snapshot, read right before its put with no wait in between, so the put is made on exactly
//     the copy that was folded (a copy that arrives later is merged by the vault's "ttime" merger, mergeTtime below).
//  3. Every put and remove carries expectedAccount and the capture's current check, so the vault itself refuses a stale write.
//  4. The Time Spent month record is written first and on its own; the recorder runs after it and its failure is swallowed
//     (afterTimeSpent), so it can never block or lose a Time Spent write.
//  5. Two devices writing the same month at once merge run by run (mergeTtime: every run of both, an untick on either wins).
// Pure apart from what it is given (deps), so tests/intelsave.test.ts can switch accounts or turn the setting off at each wait.
import { cleanLive, cleanTFix, cleanTMonth, mergeLive, mergeTFix, mergeTMonth } from "./timeest.ts";
import * as R from "./intelrec.ts";
import { mergeLessons, readLessons } from "./lessons.ts";

export interface VaultView { status: string; role: string | null; userId: string | null; docs: Map<string, { id: string; kind: string; data: unknown }> }
export interface SaveDeps {
  get(): VaultView;
  /** The setting (and Time spent) on for this snapshot. */
  enabled(s: VaultView): boolean;
  /** The vault session: changes on every lock, unlock, sign out, account switch and turn of the setting. */
  session(): number;
  put(kind: string, data: unknown, o: { id: string; ws: null; expectedAccount: string; current: () => boolean }): Promise<unknown>;
  /** seen (Master 1.91 r2, review 7): remove only that version of the record (as folded); a changed copy is kept. */
  remove(id: string, expectedAccount: string, current: () => boolean, seen?: unknown): Promise<unknown>;
  recId(account: string, what: string): string;
  now(): number;
}
export interface Capture { account: string; session: number }

/** The capture, or null when the recorder may not run now. */
export function capture(d: SaveDeps): Capture | null {
  const s = d.get();
  if (s.status !== "unlocked" || s.role !== "owner" || !s.userId || s.userId === "ps-overlay" || !d.enabled(s)) return null;
  return { account: s.userId, session: d.session() };
}
/** Still the same vault session with the setting on. */
export function isCurrent(d: SaveDeps, c: Capture): boolean {
  const s = d.get();
  return s.status === "unlocked" && s.role === "owner" && s.userId === c.account && d.session() === c.session && d.enabled(s);
}
const runsDocs = (s: VaultView) => [...s.docs.values()].filter((x) => x.kind === R.INTEL_KIND);
export const runsId = (d: SaveDeps, c: Capture, mo: string) => d.recId(c.account, `runs-${mo}`);

/** Change one month: `change` gets the month folded from the snapshot taken right now (and every kept run of that snapshot) and
 *  gives back the new month, or null for no change. Written under the fixed id (pruned, removed when empty), then every other
 *  month is brought to the window: whole months past it removed, and a month the window now cuts through (Master 1.91 r1, review 5:
 *  the boundary month) written again pruned. Returns false when the capture went stale at any point (nothing more was written).
 *  Master 1.91 r1 (review 6): a copy of a month under another id is removed only after the fixed id holds all of it (its put has
 *  resolved, so it is saved), or when nothing of that month is left in the window; on no change it is kept as it is. */
export async function changeMonth(d: SaveDeps, c: Capture, mo: string, change: (rec: R.TRuns | null, all: R.TRun[]) => R.TRuns | null): Promise<boolean> {
  const current = () => isCurrent(d, c);
  if (!current()) return false;
  if (!await writeMonth(d, c, mo, change)) return false;
  // The other months, each read again right before its own write.
  const now = d.now();
  for (const m of [...R.foldRuns(runsDocs(d.get())).keys()]) {
    if (m === mo) continue;
    if (!current()) return false;
    const had = R.foldRuns(runsDocs(d.get())).get(m);
    if (!had) continue;
    if (R.monthGone(m, now)) {
      for (const old of had.ids) { if (!current()) return false; await d.remove(old, c.account, current); }
      continue;
    }
    const kept = R.pruneRuns(had.rec, now);
    if (Object.keys(kept.r).length === Object.keys(had.rec.r).length && Object.keys(kept.b).length === Object.keys(had.rec.b).length) continue;
    if (!await writeMonth(d, c, m, (rec) => rec)) return false;
  }
  return current();
}
/** One month, folded from the snapshot taken right now and put with no wait in between. */
async function writeMonth(d: SaveDeps, c: Capture, mo: string, change: (rec: R.TRuns | null, all: R.TRun[]) => R.TRuns | null): Promise<boolean> {
  const current = () => isCurrent(d, c);
  if (!current()) return false;
  const s = d.get();
  const months = R.foldRuns(runsDocs(s));
  const had = months.get(mo);
  const next = change(had?.rec ?? null, R.allRuns([...months.values()].map((x) => x.rec)).runs);
  if (!next) return current();   // no change: every copy stays as it is
  const id = runsId(d, c, mo), now = d.now();
  // Master 1.91 r2 (review 7): each other copy as folded now; after the put it is removed only while it is still that version.
  const olds = (had?.ids ?? []).filter((x) => x !== id).map((x): [string, unknown] => [x, s.docs.get(x)?.data]);
  const kept = R.pruneRuns(next, now);
  kept.at = Math.max(kept.at, now);   // the window this write applied travels with it (core/intelrec.ts mergeRuns)
  if (R.isEmptyRuns(kept)) { if (s.docs.has(id)) olds.push([id, s.docs.get(id)!.data]); }
  else await d.put(R.INTEL_KIND, kept, { id, ws: null, expectedAccount: c.account, current });
  for (const [old, seen] of olds) {
    if (!current()) return false;
    if (seen === undefined || d.get().docs.get(old)?.data !== seen) continue;   // changed since the fold: kept, folded next time
    await d.remove(old, c.account, current, seen).catch(() => {});
  }
  return current();
}

/** A run at the tick (built from the live record as it was before the tick) added to its month; the overlap check against runs
 *  already recorded uses the same snapshot. */
export function recordRun(d: SaveDeps, c: Capture, i: Omit<R.RunIn, "recorded"> & { mo: string }): Promise<boolean> {
  // Master 1.91 r2 (review 6): a run of a finish another device already put in another month stays in that month (one key, one month).
  const there = [...R.foldRuns(runsDocs(d.get())).values()].find((x) => !!x.rec.r[R.runKey(i.id, i.f)])?.rec.mo;
  return changeMonth(d, c, there ?? i.mo, (rec, all) => {
    const since = i.f - R.INTEL_KEEP_DAYS * 86_400_000;
    const recorded = all.filter((r) => r.id !== i.id && r.f >= since).flatMap((r) => r.sp);
    const run = R.buildRun({ ...i, recorded });
    return run ? R.addRun(rec, there ?? i.mo, run, d.now()) : null;
  });
}
/** An untick (Master 1.91 r1, review 2): the run of exactly the finish Time spent took back, by its month and finish key
 *  (core/timeest.ts lastDoneOf), is marked; never another run of the task. Its month is found in the same snapshot. */
export async function undoRunSaved(d: SaveDeps, c: Capture, at: { mo: string; key: string }): Promise<boolean> {
  if (!isCurrent(d, c)) return false;
  // Master 1.91 r2 (review 6): every month holding that run (a zone or month edge can put one in two).
  const mos = [...R.foldRuns(runsDocs(d.get())).values()].filter((x) => !!x.rec.r[at.key]).map((x) => x.rec.mo);
  if (!mos.length) return true;   // no run of that finish here (yet): the engine leaves it out once it comes (core/intelflow.ts histOf)
  for (const mo of mos) if (!await changeMonth(d, c, mo, (rec) => (rec ? R.undoRun([rec], at.key, d.now())?.rec ?? null : null))) return false;
  return true;
}
/** Master 1.91 r3 (review 5): a finish Time spent recalculated (another device's intervals, a late span): the saved run of it gets the
 *  new minutes and is disqualified (fx: its spans and starters are no longer the whole of what was counted), in every month holding
 *  it, under the same capture as every recorder write. */
export async function correctRun(d: SaveDeps, c: Capture, key: string, m: number): Promise<boolean> {
  if (!isCurrent(d, c)) return false;
  const mos = [...R.foldRuns(runsDocs(d.get())).values()].filter((x) => !!x.rec.r[key]).map((x) => x.rec.mo);
  for (const mo of mos) if (!await changeMonth(d, c, mo, (rec) => (rec?.r[key] && (rec.r[key].m !== m || !rec.r[key].fx) ? { ...rec, r: { ...rec.r, [key]: { ...rec.r[key], m, fx: 1 } } } : null))) return false;
  return true;
}
export function recordBreak(d: SaveDeps, c: Capture, mo: string, b: [string, R.TBrk]): Promise<boolean> {
  return changeMonth(d, c, mo, (rec) => R.addBreak(rec, mo, b, d.now()));
}

/** The Time Spent write first, on its own; then the recorder, whose failure never reaches the caller. */
export async function afterTimeSpent(timeSpent: () => Promise<void>, recorder: (() => Promise<unknown>) | null): Promise<void> {
  await timeSpent();
  if (!recorder) return;
  try { await recorder(); } catch { /* the recorder is best effort; Time Spent is already saved */ }
}

/** The vault's merger for kind "ttime" (core/actions.ts setMerger): two copies of the same record, from two devices or an unsent
 *  change and the server's, merge. A live record with a live record, a Time Spent month with the same month, and (Master 1.91) a runs
 *  month with the same month: every run and break of both, an untick on either wins. Anything else keeps the first readable copy. */
export function mergeTtime(a: unknown, b: unknown): unknown {
  { const x = readLessons(a), y = readLessons(b); if (x || y) return x && y ? mergeLessons(x, y) : (x || y); }   // 2.00 lesson streaks (core/lessons.ts)
  if ((a as { t?: unknown })?.t === "live" && (b as { t?: unknown })?.t === "live") return mergeLive(cleanLive(a), cleanLive(b));
  // Master 1.91 retest (review 5): the corrected finishes (core/timeest.ts TFix): every mark of both.
  if ((a as { t?: unknown })?.t === "fix" || (b as { t?: unknown })?.t === "fix") { const x = cleanTFix(a), y = cleanTFix(b); return x && y ? mergeTFix(x, y) : (x || y || a); }
  const r1 = R.cleanRuns(a), r2 = R.cleanRuns(b);
  if (r1 || r2) return r1 && r2 && r1.mo === r2.mo ? R.mergeRuns(r1, r2) : (r1 || r2 || a);
  const x = cleanTMonth(a), y = cleanTMonth(b);
  return x && y && x.mo === y.mo ? mergeTMonth(x, y) : (x || y || a);
}
