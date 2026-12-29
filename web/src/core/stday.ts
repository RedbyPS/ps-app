// What the new Screen time says about a day (2.00, src/master/screentime/): one set of numbers for one stretch of time, so the same app never
// shows two. It only reads what is counted already (core/screentime.ts records, core/stline.ts line). Nothing is counted or saved here.
//  - Today starts when the person's day starts: the app's own rule (core/resetday.ts, the time of the automatic Reset, midnight unless changed).
//    From midnight it is the day's record. With another start it is added up from the line, which always reaches back 24 hours.
//  - "More or less" is only ever the same length of day: yesterday until the same time. A whole day is only held against whole days.
//  - Minutes are shared out so the rows add up to the number above them.
// Pure: no vault, no clock, no React. tests/stday.test.ts.
import type { AwayEntry, Doc, ScreenTimeApp, ScreenTimeDay, ScreenTimeDevice } from "./model";
import { belongsTo } from "./screentime.ts";
import type { Timeline } from "./stline.ts";
import { addDays, dayStartAt, resetDayOf } from "./resetday.ts";

const MIN = 60_000, HOUR = 60 * MIN;
export const secsOf = (apps: ScreenTimeApp[]) => apps.reduce((n, a) => n + a.secs, 0);

/** The date and the midnight a device counts by: its own clock, as the records do. */
export function clockDay(now: number): { day: string; start: number } {
  const d = new Date(now), p = (n: number) => String(n).padStart(2, "0");
  return { day: `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`, start: new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime() };
}

/** The apps in a line between two moments, longest first. */
export function lineApps(tl: Timeline, device: ScreenTimeDevice, from: number, to: number): ScreenTimeApp[] {
  const keep = belongsTo(device), sum = new Map<string, ScreenTimeApp>();
  for (const [i, s, e] of tl.segs) {
    const a = tl.apps[i], ms = Math.min(e, to) - Math.max(s, from);
    if (!a || ms <= 0) continue;
    const was = sum.get(a.id);
    if (was) was.secs += ms / 1000; else sum.set(a.id, { id: a.id, name: a.name, secs: ms / 1000 });
  }
  return [...sum.values()].map((a) => ({ ...a, secs: Math.round(a.secs) })).filter((a) => a.secs > 0 && keep(a)).sort((x, y) => y.secs - x.secs);
}
const lineSecs = (tl: Timeline, device: ScreenTimeDevice, from: number, to: number) => (to > from ? secsOf(lineApps(tl, device, from, to)) : 0);
const reaches = (tl: Timeline | null, from: number): tl is Timeline => !!tl && tl.from <= from + MIN;

export type Days = Map<string, Pick<Doc<ScreenTimeDay>, "data">>;
export interface TodayView { day: string; start: number; apps: ScreenTimeApp[]; secs: number; from: "record" | "line";
  /** His day starts at another time, but the line does not reach back that far (yet): these numbers are since midnight. */
  midnight?: boolean }

export function todayView(o: { device: ScreenTimeDevice; days: Days; tl: Timeline | null; now: number; tz: string; atMin: number }): TodayView {
  const { device, days, tl, now } = o, clock = clockDay(now);
  const day = resetDayOf(now, o.tz, o.atMin), start = dayStartAt(day, o.tz, o.atMin);
  const record = (): ScreenTimeApp[] => [...(days.get(clock.day)?.data.apps ?? [])].filter((a) => a.secs > 0).sort((x, y) => y.secs - x.secs);
  if (Math.abs(start - clock.start) < MIN) { const apps = record(); return { day, start, apps, secs: secsOf(apps), from: "record" }; }
  if (reaches(tl, start)) { const apps = lineApps(tl, device, start, now); return { day, start, apps, secs: secsOf(apps), from: "line" }; }
  const apps = record();
  return { day: clock.day, start: clock.start, apps, secs: secsOf(apps), from: "record", midnight: true };
}

export interface Compare { dir: "more" | "less" | "same"; secs: number; about?: boolean }
const NEAR = 5 * 60, LITTLE = 10 * 60;
function compare(a: number, b: number, unsure = 0): Compare {
  const diff = a - b;
  if (Math.abs(diff) < Math.max(NEAR, unsure)) return { dir: "same", secs: 0 };
  return { dir: diff > 0 ? "more" : "less", secs: Math.abs(diff), ...(unsure > 120 ? { about: true } : {}) };
}

/**
 * Today so far against yesterday until the same time. Null when that cannot be said honestly: nothing counted yesterday, both too short to mean
 * anything, or the line does not reach back.
 *  - `past`: a line that reaches yesterday's start (the Mac keeps 48 hours itself): both days measured the same way, to the second.
 *  - else yesterday's record less what the line shows of yesterday evening. `saved`: the line comes from the vault, cut into hours, where the hour
 *    running now has taken the place of yesterday's same hour, so that hour is not known.
 */
export function compareNow(o: { device: ScreenTimeDevice; view: TodayView; days: Days; tl: Timeline | null; past?: Timeline | null; saved?: boolean; now: number; tz: string; atMin: number }): Compare | null {
  const { device, view, tl, now } = o;
  const atMin = view.midnight ? 0 : o.atMin, tz = o.tz;
  const before = view.midnight ? clockDay(view.start - 12 * HOUR).start : dayStartAt(addDays(view.day, -1), tz, atMin), then = before + (now - view.start);
  if (o.past && reaches(o.past, before) && o.past.now >= then && tl) {
    if (!o.past.segs.some(([, s]) => s < view.start)) return null;   // nothing at all before today: not a day to hold it against
    const a = lineSecs(tl, device, view.start, now), b = lineSecs(o.past, device, before, then);
    return Math.max(a, b) < LITTLE ? null : compare(a, b);
  }
  if (view.from !== "record" || !tl) return null;
  const rec = o.days.get(clockDay(view.start - 12 * HOUR).day);
  if (!rec || !rec.data.apps.length) return null;
  const known = o.saved ? Math.ceil(then / HOUR) * HOUR : then;
  if (!o.saved && !reaches(tl, then)) return null;
  const upTo = Math.max(0, secsOf(rec.data.apps) - lineSecs(tl, device, known, view.start)), gap = Math.max(0, known - then) / 1000;
  // The Mac's record counts up to five minutes of sitting still before each break, its line does not (core/stline.ts away).
  const still = device === "mac" ? 300 * tl.away.filter(([s, e]) => e > known && s < view.start).length : 0;
  const low = Math.max(0, upTo - gap - still);
  if (Math.max(view.secs, upTo) < LITTLE) return null;
  return compare(view.secs, (low + upTo) / 2, (upTo - low) / 2);
}

/** A usual whole day: the middle one of the last two weeks' counted days. Null under three of them. Never with today, which is not over. */
export function usualDay(days: Days, today: string): number | null {
  const from = addDays(today, -14);
  const l = [...days].filter(([k]) => k >= from && k < today).map(([, d]) => secsOf(d.data.apps)).filter((s) => s >= LITTLE).sort((a, b) => a - b);
  if (l.length < 3) return null;
  const m = l.length >> 1;
  return l.length % 2 ? l[m] : (l[m - 1] + l[m]) / 2;
}
export const compareWhole = (secs: number, usual: number | null): Compare | null => (usual === null ? null : compare(secs, usual));

export interface Row { id: string; name: string; secs: number; min: number; part: number }
/** The rows in whole minutes, shared out so they add up to the total's whole minutes (the biggest leftovers get the spare ones). */
export function rowsOf(apps: ScreenTimeApp[]): { rows: Row[]; min: number } {
  const secs = secsOf(apps), min = Math.floor(secs / 60);
  const rows = [...apps].sort((a, b) => b.secs - a.secs || a.name.localeCompare(b.name)).map((a) => ({ id: a.id, name: a.name, secs: a.secs, min: Math.floor(a.secs / 60), part: secs ? a.secs / secs : 0 }));
  let spare = min - rows.reduce((n, r) => n + r.min, 0);
  for (const r of [...rows].sort((a, b) => (b.secs % 60) - (a.secs % 60) || b.secs - a.secs)) { if (spare <= 0) break; r.min++; spare--; }
  return { rows, min };
}
/** The few that took most, and what the rest come to. One left over is shown itself. */
export function fewOf(rows: Row[], n = 4): { top: Row[]; rest: { n: number; min: number } | null } {
  if (rows.length <= n + 1) return { top: rows, rest: null };
  const rest = rows.slice(n);
  return { top: rows.slice(0, n), rest: { n: rest.length, min: rest.reduce((x, r) => x + r.min, 0) } };
}

/** The seven days up to today: today as it is shown, the others their own whole days. */
export function weekOf(days: Days, view: TodayView): { day: string; secs: number; today: boolean }[] {
  return Array.from({ length: 7 }, (_, i) => { const day = addDays(view.day, i - 6), today = i === 6; return { day, secs: today ? view.secs : secsOf(days.get(day)?.data.apps ?? []), today }; });
}

// ---------- being away ----------
/** The AFK timer writes its own name on a break by itself. Not a reason someone gave. */
export const AUTO_REASON = "AFK";
const isAt = (x: AwayEntry, startMs: number) => Math.abs(x.s - startMs / 1000) < 90;
export const reasonAt = (log: AwayEntry[], startMs: number) => log.find((x) => isAt(x, startMs))?.reason;
/** The question is open: the last break ended today and nothing is written on it yet. */
export function openBreak(last: [number, number] | null, log: AwayEntry[], start: number): [number, number] | null {
  return last && last[1] > last[0] && last[1] >= start && !reasonAt(log, last[0]) ? last : null;
}
/** Reasons used before, the most used first, then the ones on the list that were never used. */
export function reasonsBefore(log: AwayEntry[], saved: string[]): string[] {
  const n = new Map<string, { r: string; n: number }>();
  for (const x of log) { const r = x.reason.trim(), k = r.toLowerCase(); if (!r || r === AUTO_REASON) continue; const was = n.get(k); if (was) was.n++; else n.set(k, { r, n: 1 }); }
  const used = [...n.values()].sort((a, b) => b.n - a.n).map((x) => x.r);
  return [...used, ...saved.filter((r) => r.trim() && !n.has(r.trim().toLowerCase()))];
}
/** Today's breaks by reason, each only as far as it lies in today. */
export function awayToday(log: AwayEntry[], start: number, now: number): [string, number][] {
  const sum = new Map<string, number>();
  for (const x of log) { const secs = Math.min(x.e, now / 1000) - Math.max(x.s, start / 1000); if (secs > 0) sum.set(x.reason, (sum.get(x.reason) ?? 0) + secs); }
  return [...sum].sort((a, b) => b[1] - a[1]);
}
