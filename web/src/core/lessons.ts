// Lesson streaks (2.00): how many days in a row there was a lesson in one subject, with any tutor.
//
// One piece of code from the calendar to the number, for the Mac, the phones and the Rewind (core/rewind.ts uses heldCall):
//   events -> lessonIn: is it a lesson, and in what? The address of the lesson room first (preply.com/edu/<subject>/classroom-v2/...),
//   then the type the person gave that tutor (Routines, "Name a Preply lesson"), then the words of the title.
//   lessons -> countIn: the days with a lesson that ended and was not cancelled or declined go into one small record.
//   record -> streakOf: the days in a row up to today, or up to yesterday while today is not over.
//
// A day is a calendar day in the person's own zone, not the day that ends at a set hour. The day of a lesson is decided once,
// when it is counted, and stays: a journey to another zone never moves the lessons of last week to other days.
//
// The record (kind "ttime", fixed id, owner only, sealed with the vault key like every record; builds before 2.00 skip it):
//   l  the lessons of the last 26 days: a short hash of the event id, never a tutor, a title or an address
//      [subject, day, start in minutes, when the calendar said so in seconds, 1 counts or 0 gone from the calendar, a hash of the calendar]
//   r  older days, folded together per subject: [[first, last], ...]. Only what the row of today can still reach.
//   n  "this lesson did not happen": seconds, or minus the seconds when it was undone
//   c  the last day the island celebrated a subject, so it does that once, whichever device it was
// Two devices merge without going backwards: every part is a union, or the newer word by its own time. The calendar's word carries the
// calendar's own time, so an old copy on a phone never beats a newer one on the Mac. What a newer build adds is kept as it is.
//
// Pure: no vault, no clock, no DOM. src/lessons.ts reads and saves.
import type { CalEvent } from "./model";
import { preplyTutor } from "./routines.ts";
import { shortHash } from "./meetalerts.ts";
import { validTz, wall } from "./tz.ts";

export const LESSONS_T = "lessons";
export const LS = {
  from: 3,            // a row is shown from this many days on
  keepDays: 26,       // lessons kept one by one: the calendar copy goes back 22 days, and a few to spare
  runDays: 60,        // an older row that ended this long ago can not come back into a count
  freshMs: 3 * 3600_000,   // the island celebrates at most this long after the end
  longestMs: 12 * 3600_000,
} as const;

const MIN = 60_000, DAY_MS = 86_400_000;
const pad = (n: number) => String(n).padStart(2, "0");
const DAY = /^\d{4}-(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])$/;
const SUBJECT = /^[\p{L}\p{N}][\p{L}\p{N}-]{1,39}$/u;
const ts = (v: unknown) => (typeof v === "string" ? Date.parse(v) : NaN);

// ---------- days ----------
/** The calendar day of a moment in a zone. */
export function dayIn(at: number, tz: string): string { const w = wall(at, tz); return `${w.y}-${pad(w.mo)}-${pad(w.d)}`; }
/** A day some days on. Days are counted as dates, never as 24 hours, so summer time changes nothing. */
export const shiftDay = (day: string, n: number) => new Date(Date.parse(`${day}T00:00:00Z`) + n * DAY_MS).toISOString().slice(0, 10);
/** The person's own zone (Settings, Time zones), else this device's. */
export const lessonZone = (home: unknown, device: string) => (typeof home === "string" && home && validTz(home) ? home : device);

// ---------- calls that happened (the Rewind counts its meetings with this too) ----------
/** A timed event that has ended, not declined, not longer than half a day. Null: not one. */
export function heldCall(e: CalEvent, now: number): { start: number; end: number } | null {
  if (!e || e.attendees?.some((x) => x.self && x.rsvp === "declined")) return null;
  const start = ts(e.start), end = ts(e.end);
  if (!Number.isFinite(end) || end > now || end - start > LS.longestMs) return null;
  return { start, end };
}

// ---------- the subject ----------
/** Subjects known by their words, in English and in the language itself. Anything else keeps the name it came with. */
const WORDS: Record<string, string> = {
  spanish: "spanish|espa[nñ]ol|castellano|испанский", russian: "russian|русский", english: "english|английский|ingl[eé]s", french: "french|fran[cç]ais|французский",
  german: "german|deutsch|немецкий", italian: "italian|italiano|итальянский", portuguese: "portuguese|portugu[eê]s", georgian: "georgian|ქართული|грузинский",
  arabic: "arabic", turkish: "turkish|t[uü]rk[cç]e", polish: "polish|polski", ukrainian: "ukrainian|українська", dutch: "dutch|nederlands", greek: "greek",
  hebrew: "hebrew", hindi: "hindi", japanese: "japanese|日本語", chinese: "chinese|mandarin|中文", korean: "korean|한국어", swedish: "swedish|svenska",
  norwegian: "norwegian|norsk", danish: "danish|dansk", finnish: "finnish|suomi", czech: "czech", romanian: "romanian", hungarian: "hungarian", serbian: "serbian",
  croatian: "croatian", bulgarian: "bulgarian", persian: "persian|farsi", latin: "latin", thai: "thai", vietnamese: "vietnamese", indonesian: "indonesian",
  psychology: "psychology|психология|psicolog[ií]a", sociology: "sociology|социология|sociolog[ií]a", philosophy: "philosophy", maths: "maths?|mathematics", physics: "physics",
  chemistry: "chemistry", biology: "biology", history: "history", economics: "economics", programming: "programming|coding", music: "music", piano: "piano", guitar: "guitar",
};
const word = (alts: string) => new RegExp(`(?:^|[^\\p{L}\\p{N}])(?:${alts})(?=$|[^\\p{L}\\p{N}])`, "iu");
const KNOWN = Object.entries(WORDS).map(([id, alts]) => ({ id, rx: word(alts) }));
const LESSON = word("lessons?|class|classes|tutor|tutoring|tutorial|course|clase|clases|урок|уроки|занятие|cours|unterricht|lezione|aula|გაკვეთილი");
const ROOM = /^https?:\/\/(?:www\.)?preply\.com\/(?:[a-z]{2}\/)?edu\/([a-z0-9-]{2,40})\/classroom/i;

function known(text: string): string | null {
  let best: { id: string; at: number } | null = null;
  for (const k of KNOWN) { const m = k.rx.exec(text); if (m && (!best || m.index < best.at)) best = { id: k.id, at: m.index }; }
  return best?.id ?? null;
}
/** The subject in an address of a lesson room, whatever tutor it is with. */
export function subjectOfRoom(url: unknown): string | null {
  const m = typeof url === "string" ? ROOM.exec(url.trim()) : null;
  return m ? m[1].toLowerCase() : null;
}
/** The subject in the type a person gave a tutor ("Spanish", "Russian lesson, B1", "Chess"). */
export function subjectOfLabel(label: unknown): string | null {
  if (typeof label !== "string") return null;
  const id = known(label);
  if (id) return id;
  const rest = label.normalize("NFKC").toLowerCase().split(/[^\p{L}\p{N}]+/u).filter((w) => w && !LESSON.test(w)).join("-").slice(0, 40).replace(/-+$/, "");
  return SUBJECT.test(rest) ? rest : null;
}
/** The subject in a title of a lesson outside Preply. A subject alone in a longer title is not enough ("Call with the Spanish client"):
 *  it needs a word for a lesson too, or nothing but the subject and who it is with. */
export function subjectOfTitle(title: unknown): string | null {
  if (typeof title !== "string" || preplyTutor(title)) return null;   // what follows "Preply lesson" is a tutor's name, never a subject
  const id = known(title);
  if (!id) return newSubject(title);
  if (LESSON.test(title)) return id;
  return new RegExp(`^\\s*(?:${WORDS[id]})\\s*(?:(?:with|con|avec|mit|с)\\s+.{1,60})?$`, "iu").test(title) ? id : null;
}
/** A subject this file has never heard of, only when the title says it plainly: "Acting lesson", "Chess class with Ann", "Drawing lesson - Ann".
 *  One word in front of the word lesson, and not one that says when or what kind. */
const PLAIN = /^\s*([\p{L}][\p{L}-]{2,29})\s+(?:lessons?|class|tutoring)\s*(?:$|(?:with|[-:|(]).*)/iu;
const NO_SUBJECT = new Set(("first last next new old my our your the this that one free trial demo test extra private online live group open final weekly daily monthly morning evening afternoon " +
  "monday tuesday wednesday thursday friday saturday sunday preply video zoom world business high upper middle working second third cancelled canceled moved make-up missed short long").split(" "));
function newSubject(title: string): string | null {
  const w = PLAIN.exec(title.normalize("NFKC"))?.[1].toLowerCase();
  return w && !NO_SUBJECT.has(w) && SUBJECT.test(w) ? w : null;
}
export type Labels = Readonly<Record<string, string>> | null | undefined;
/** What this event teaches, or null when it is no lesson or nobody knows in what. */
export function lessonIn(e: CalEvent, labels?: Labels): string | null {
  if (!e || e.allDay || !e.start) return null;
  const tutor = typeof e.title === "string" ? preplyTutor(e.title) : null;
  return subjectOfRoom(e.link) ?? subjectOfRoom(e.place) ?? (tutor ? subjectOfLabel(labels?.[tutor.key]) : null) ?? subjectOfTitle(e.title);
}
/** "spanish" as it is shown: "Spanish". */
export const subjectName = (s: string) => { const t = s.replace(/-/g, " "); return t.charAt(0).toUpperCase() + t.slice(1); };

// ---------- the record ----------
/** [subject, day, start (minutes), the calendar's time (seconds), 1 or 0, calendar]. A newer build may add to the end. */
export type LessonRow = [string, string, number, number, 0 | 1, string, ...unknown[]];
export type Run = [string, string];
export interface LessonRec {
  t: typeof LESSONS_T; v: number;
  l: Record<string, LessonRow>;
  r: Record<string, Run[]>;
  n: Record<string, number>;
  c: Record<string, string>;
  [more: string]: unknown;
}
export const emptyLessons = (): LessonRec => ({ t: LESSONS_T, v: 1, l: {}, r: {}, n: {}, c: {} });
const obj = (v: unknown): Record<string, unknown> => (v && typeof v === "object" && !Array.isArray(v) ? v as Record<string, unknown> : {});
const okRow = (v: unknown): v is LessonRow => Array.isArray(v) && v.length >= 6 && typeof v[0] === "string" && typeof v[1] === "string" && DAY.test(v[1])
  && Number.isFinite(v[2]) && Number.isFinite(v[3]) && (v[4] === 0 || v[4] === 1) && typeof v[5] === "string";
const okRun = (v: unknown): v is Run => Array.isArray(v) && v.length === 2 && DAY.test(String(v[0])) && DAY.test(String(v[1])) && v[0] <= v[1];
const keep = <T>(v: unknown, ok: (x: unknown) => x is T) => Object.fromEntries(Object.entries(obj(v)).filter((e): e is [string, T] => ok(e[1]))) as Record<string, T>;
/** A stored record, read safely: null when it is not one. Fields this build does not know stay on it. */
export function readLessons(v: unknown): LessonRec | null {
  const o = obj(v);
  if (o.t !== LESSONS_T) return null;
  const r: Record<string, Run[]> = {};
  for (const [s, list] of Object.entries(obj(o.r))) if (Array.isArray(list)) r[s] = joinRuns(list.filter(okRun));
  return { ...o, t: LESSONS_T, v: typeof o.v === "number" ? o.v : 1, l: keep(o.l, okRow), r,
    n: keep(o.n, (x): x is number => Number.isFinite(x)), c: keep(o.c, (x): x is string => typeof x === "string" && DAY.test(x)) };
}
/** Days in a row next to each other or over each other become one. */
export function joinRuns(list: readonly Run[]): Run[] {
  const out: Run[] = [];
  for (const [a, b] of [...list].sort((x, y) => (x[0] < y[0] ? -1 : x[0] > y[0] ? 1 : 0))) {
    const last = out[out.length - 1];
    if (last && a <= shiftDay(last[1], 1)) { if (b > last[1]) last[1] = b; } else out.push([a, b]);
  }
  return out;
}
/** Of two words about the same thing the later one; at the same time the one that sorts later, so both devices pick the same. */
const later = <T>(a: T, b: T, at: (x: T) => number): T => (at(a) !== at(b) ? (at(a) > at(b) ? a : b) : JSON.stringify(a) >= JSON.stringify(b) ? a : b);
function both<T>(a: Record<string, T>, b: Record<string, T>, pick: (x: T, y: T) => T): Record<string, T> {
  const out = { ...a };
  for (const [k, v] of Object.entries(b)) out[k] = k in out ? pick(out[k], v) : v;
  return out;
}
/** Two copies into one. Order does not matter, and merging with itself changes nothing. */
export function mergeLessons(a: LessonRec, b: LessonRec): LessonRec {
  const more = JSON.stringify(a) >= JSON.stringify(b) ? { ...b, ...a } : { ...a, ...b };
  return { ...more, t: LESSONS_T, v: Math.max(a.v, b.v),
    // The day of a lesson is the one first decided: two devices in two zones agree on the earlier one.
    l: both(a.l, b.l, (x, y) => { const w = later(x, y, (q) => q[3]); return x[2] === y[2] && x[1] !== y[1] ? [w[0], x[1] < y[1] ? x[1] : y[1], ...w.slice(2)] as LessonRow : w; }),
    r: both(a.r, b.r, (x, y) => joinRuns([...x, ...y])),
    n: both(a.n, b.n, (x, y) => later(x, y, Math.abs)),
    c: both(a.c, b.c, (x, y) => (x > y ? x : y)) };
}

export const lessonKey = (eventId: string) => shortHash(eventId);
/** "Did not happen" belongs to a lesson at its time: moved to another day it is a new one. */
export const noKey = (key: string, startMin: number) => `${key}.${startMin}`;
const counts = (rec: LessonRec, key: string, x: LessonRow) => x[4] === 1 && !((rec.n[noKey(key, x[2])] ?? 0) > 0);

// ---------- from the calendar into the record ----------
/** One copy of a calendar: whose, when it was read, and from when to when it goes. */
export interface Source { account: string; at: string; from: string; to: string; events: readonly CalEvent[] }
export interface CountOpts { now: number; tz: string; labels?: Labels }
/** The record with everything these calendars say by now. The same record back when nothing changed. */
export function countIn(rec: LessonRec, sources: readonly Source[], o: CountOpts): LessonRec {
  const l = { ...rec.l }, today = dayIn(o.now, o.tz), oldest = shiftDay(today, -LS.keepDays);
  const seen = new Set<string>();
  for (const s of sources) {
    const at = Math.floor(ts(s.at) / 1000), src = shortHash(s.account).slice(0, 5), from = ts(s.from), to = ts(s.to);
    if (!Number.isFinite(at)) continue;
    const here = new Set<string>();
    for (const e of s.events) {
      const subject = lessonIn(e, o.labels), start = ts(e.start);
      if (!subject || !e.id || !Number.isFinite(start) || /^cancell?ed$/i.test(e.status || "")) continue;
      if (e.attendees?.some((x) => x.self && x.rsvp === "declined")) continue;
      const key = lessonKey(e.id), m = Math.round(start / MIN), cur = l[key];
      here.add(key);
      const day = cur && cur[2] === m ? cur[1] : dayIn(start, o.tz);
      if (!heldCall(e, o.now)) {   // still ahead, or going on: moved there after it was counted, it is not counted yet
        if (cur && cur[2] !== m && cur[4] === 1 && at > cur[3]) { l[key] = [cur[0], cur[1], cur[2], at, 0, cur[5], ...cur.slice(6)] as LessonRow; }
        continue;
      }
      if (day < oldest || seen.has(key)) continue;
      seen.add(key);
      if (cur && cur[0] === subject && cur[2] === m && cur[4] === 1) continue;
      if (!cur || at > cur[3] || (at === cur[3] && cur[4] === 1 && cur[0] !== subject)) l[key] = [subject, day, m, at, 1, src, ...(cur?.slice(6) ?? [])] as LessonRow;
    }
    // Gone from the same calendar, read later, over the same hours: taken off or cancelled afterwards. A calendar that suddenly shows
    // no lesson at all (another account, an empty answer) takes nothing away.
    if (here.size) for (const [key, x] of Object.entries(l)) {
      if (x[4] !== 1 || x[5] !== src || here.has(key) || at <= x[3] || x[2] * MIN < from || x[2] * MIN >= to) continue;
      l[key] = [x[0], x[1], x[2], at, 0, x[5], ...x.slice(6)] as LessonRow;
    }
  }
  const next = fold({ ...rec, l }, today);
  return JSON.stringify(next) === JSON.stringify(rec) ? rec : next;
}
/** Lessons older than the calendar copy become days, and rows that ended long ago go. */
function fold(rec: LessonRec, today: string): LessonRec {
  const oldest = shiftDay(today, -LS.keepDays), gone = shiftDay(today, -LS.runDays);
  const l: Record<string, LessonRow> = {}, add: Record<string, Run[]> = {};
  for (const [k, x] of Object.entries(rec.l)) {
    if (x[1] >= oldest) l[k] = x; else if (counts(rec, k, x)) (add[x[0]] ??= []).push([x[1], x[1]]);
  }
  const r: Record<string, Run[]> = {};
  for (const s of new Set([...Object.keys(rec.r), ...Object.keys(add)])) { const runs = joinRuns([...(rec.r[s] ?? []), ...(add[s] ?? [])]).filter((x) => x[1] >= gone); if (runs.length) r[s] = runs; }
  const min = Date.parse(`${shiftDay(oldest, -1)}T00:00:00Z`) / MIN;
  const n = Object.fromEntries(Object.entries(rec.n).filter(([k]) => !(Number(k.slice(k.lastIndexOf(".") + 1)) < min)));
  const c = Object.fromEntries(Object.entries(rec.c).filter(([, d]) => d >= gone));
  return { ...rec, l, r, n, c };
}

/** "This lesson did not happen" (on), or its Undo. Every copy of the lesson in every calendar: the same subject at the same time. */
export function markLesson(rec: LessonRec, key: string, on: boolean, now: number): LessonRec {
  const x = rec.l[key];
  if (!x) return rec;
  const n = { ...rec.n };
  for (const [k, y] of Object.entries(rec.l)) if (y[0] === x[0] && y[2] === x[2]) {
    const id = noKey(k, y[2]), at = Math.max(Math.floor(now / 1000), Math.abs(n[id] ?? 0) + 1);   // always after the word before it
    n[id] = on ? at : -at;
  }
  return { ...rec, n };
}
export interface LessonOp { key: string; on: boolean }
/** One press, as it travels from the Tab list to the page that holds the vault. */
export function cleanLessonOp(v: unknown): LessonOp | null {
  const o = obj(v);
  return typeof o.key === "string" && /^[a-z0-9]{1,12}$/.test(o.key) && typeof o.on === "boolean" ? { key: o.key, on: o.on } : null;
}

// ---------- the past, once ----------
/** What the one read of the past brings: for each subject the days in a row that reach into what the app sees itself. Nothing else:
 *  no tutor, no title, no hour. */
export interface PastOp { op: "lessonDays"; days: Record<string, Run[]> }
/** The days before the app's own calendar copy (its first day included, which it holds only in part). What the app sees itself it
 *  counts itself, so a day the person took off never comes back this way. Null: not a package of this kind. */
export function addPast(rec: LessonRec, op: unknown, calendarFrom: number, now: number, tz: string): LessonRec | null {
  const days = obj(obj(op).days), last = dayIn(Math.min(calendarFrom, now), tz);
  const good = Object.entries(days).filter(([s, runs]) => SUBJECT.test(s) && Array.isArray(runs) && runs.length <= 60 && runs.every(okRun)) as [string, Run[]][];
  if (!good.length || good.length !== Object.keys(days).length || good.length > 40) return null;
  const r = { ...rec.r };
  for (const [s, runs] of good) r[s] = joinRuns([...(r[s] ?? []), ...runs.filter((x) => x[0] <= last).map(([a, b]): Run => [a, b < last ? b : last])]);
  return fold({ ...rec, r }, dayIn(now, tz));
}
/** The package itself, made from the events of a longer read by the same rules (scripts/lesson-past.ts). */
export function pastOf(events: readonly CalEvent[], o: CountOpts): PastOp {
  const by: Record<string, Run[]> = {};
  for (const e of events) {
    const s = lessonIn(e, o.labels), h = s ? heldCall(e, o.now) : null;
    if (!s || !h || /^cancell?ed$/i.test(e.status || "")) continue;
    const d = dayIn(h.start, o.tz);
    (by[s] ??= []).push([d, d]);
  }
  const reach = shiftDay(dayIn(o.now, o.tz), -LS.keepDays);
  return { op: "lessonDays", days: Object.fromEntries(Object.entries(by).map(([s, runs]) => [s, joinRuns(runs).filter((x) => x[1] >= reach)] as const).filter(([, runs]) => runs.length)) };
}
/** Subjects whose row begins on the first day the app can see: only for these is there more to find in the past. */
export function reachesBack(rec: LessonRec, calendarFrom: number, now: number, tz: string): string[] {
  const edge = shiftDay(dayIn(calendarFrom, tz), 1);
  return [...streaks(rec, now, tz)].filter(([, s]) => s.first <= edge).map(([k]) => k).sort();
}

// ---------- the number ----------
export interface Streak { days: number; first: string; last: string }
export interface Going { subject: string; start: number; end: number }
/** Days in a row in one subject. Today without a lesson yet, or with one still ahead: up to yesterday, because it is not lost before the
 *  day is over. `going`: lessons that have begun and not ended (one from before midnight still holds its day). */
export function streakOf(rec: LessonRec, subject: string, now: number, tz: string, going: readonly Going[] = []): Streak | null {
  const days = new Set<string>();
  for (const [k, x] of Object.entries(rec.l)) if (x[0] === subject && counts(rec, k, x)) days.add(x[1]);
  const runs = rec.r[subject] ?? [];
  const had = (d: string) => days.has(d) || runs.some((x) => x[0] <= d && d <= x[1]);
  const today = dayIn(now, tz), yesterday = shiftDay(today, -1);
  // After a flight to the west the last lesson can lie on "tomorrow".
  let last = [shiftDay(today, 1), today, yesterday].find(had);
  if (!last && going.some((g) => g.subject === subject && g.start <= now && g.end > now && dayIn(g.start, tz) === yesterday) && had(shiftDay(today, -2))) last = shiftDay(today, -2);
  if (!last) return null;
  let first = last, n = 1;
  for (let d = shiftDay(last, -1); had(d); d = shiftDay(d, -1)) { first = d; n++; }
  return { days: n, first, last };
}
export function streaks(rec: LessonRec, now: number, tz: string, going: readonly Going[] = []): Map<string, Streak> {
  const out = new Map<string, Streak>();
  for (const s of new Set([...Object.values(rec.l).map((x) => x[0]), ...Object.keys(rec.r)])) { const v = streakOf(rec, s, now, tz, going); if (v) out.set(s, v); }
  return out;
}
/** What stands beside a lesson: the number from 3 on, else nothing. */
export const shownDays = (s: Streak | null | undefined) => (s && s.days >= LS.from ? s.days : 0);

/** Which lessons of the list wear the fire: today's and tomorrow's, and always the next one of a subject. Further ahead the number would
 *  be a guess. */
export function wearsFire(list: readonly { key: string; subject: string | null; start: number }[], now: number, tz: string): Set<string> {
  const tomorrow = shiftDay(dayIn(now, tz), 1), next = new Set<string>(), out = new Set<string>();
  for (const m of [...list].sort((a, b) => a.start - b.start)) {
    if (!m.subject) continue;
    if (!next.has(m.subject) || dayIn(m.start, tz) <= tomorrow) out.add(m.key);
    next.add(m.subject);
  }
  return out;
}

export interface PastLesson { key: string; start: number; day: string; no: boolean }
/** The last lessons of a subject, newest first, one per time: what the person can take off again. */
export function lastLessons(rec: LessonRec, subject: string, max = 3): PastLesson[] {
  const at = new Map<number, PastLesson>();
  for (const [key, x] of Object.entries(rec.l)) if (x[0] === subject && x[4] === 1 && !at.has(x[2])) at.set(x[2], { key, start: x[2] * MIN, day: x[1], no: !counts(rec, key, x) });
  return [...at.values()].sort((a, b) => b.start - a.start).slice(0, max);
}

// ---------- the island, after the lesson ----------
export interface Party { id: string; subject: string; days: number; day: string; endedAt: number }
export interface PartyOpts extends CountOpts { going?: readonly Going[] }
/** The celebration that is due: a lesson of the last hours that made or kept a row of 3 or more, once per subject and day. */
export function partyDue(rec: LessonRec, sources: readonly Source[], o: PartyOpts): Party | null {
  let best: Party | null = null;
  for (const s of sources) for (const e of s.events) {
    const subject = lessonIn(e, o.labels), h = subject ? heldCall(e, o.now) : null;
    if (!subject || !h || o.now - h.end > LS.freshMs) continue;
    const key = lessonKey(e.id), x = rec.l[key];
    if (!x || x[2] !== Math.round(h.start / MIN) || !counts(rec, key, x) || (rec.c[subject] ?? "") >= x[1]) continue;
    const row = streakOf(rec, subject, o.now, o.tz, o.going);
    if (!row || row.days < LS.from || row.last !== x[1]) continue;
    if (!best || h.end > best.endedAt) best = { id: `ls:${shortHash(`${subject}|${x[1]}`)}`, subject, days: row.days, day: x[1], endedAt: h.end };
  }
  return best;
}
/** It has been shown (the Mac says so): not again today, on any device. */
export const partyDone = (rec: LessonRec, subject: string, day: string): LessonRec => ((rec.c[subject] ?? "") >= day ? rec : { ...rec, c: { ...rec.c, [subject]: day } });
/** May it come out now? Never over a call, into a recording, over a card that hangs there, or while the person wants quiet. */
export const partyFree = (g: { call: boolean; recording: boolean; card: boolean; quiet: boolean }) => !g.call && !g.recording && !g.card && !g.quiet;

// ---------- the words ----------
export const LESSON_WORDS = {
  row: (days: number, subject: string | null) => (subject ? `${days} days of ${subjectName(subject)} in a row` : `${days} days in a row`),
  island: (days: number) => `You've now done ${days} days in a row`,
  no: "Did not happen", off: "Not counted", undo: "Undo",
  noFull: "This lesson did not happen",
} as const;
