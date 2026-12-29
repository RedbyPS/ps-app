// Lesson streaks, the page half (2.00; the rules are core/lessons.ts). Runs in the main page on the Mac, the phone and the website, for
// the vault's owner only; the Tab list and every other window only read.
//
// Quiet and cheap: it looks a few seconds after the vault changed and once right after a lesson ends, and writes only when the record
// really changed (a lesson that counted, one taken off, a day that got old), so a few hundred sealed bytes a day.
// The island: on the Mac the page says when a celebration is due ({type:"lessonStreak"}), the Mac app decides when it may come out (the
// call has really ended, nothing records, no card hangs there) and answers {type:"lessonStreakShown"}; only then is it done for the day.
// A Mac app that does not know the message does nothing, and nothing is marked as shown.
import type { Doc } from "./core/model";
import { put, vaultStore, type Snapshot } from "./core/vault";
import { settingsData } from "./core/select";
import { DEVICE_TZ } from "./core/tz";
import { dndMutes } from "./core/dnd";
import { teRecId } from "./core/timeest";
import { meetingEvents } from "./core/calpick";
import { calendarMeetings } from "./core/meetingselect";
import { isMeeting } from "./core/notescard";
import { routineCalendarDocs } from "./routinewatch";
import { screenRecNow } from "./screenrec";
import * as L from "./core/lessons";

const KIND = "ttime";
/** The record as this page holds it (one with a fixed id; a second copy is folded in). */
export function lessonsOf(s: Snapshot): L.LessonRec {
  let rec: L.LessonRec | null = null;
  for (const d of s.docs.values()) {
    if (d.kind !== KIND || (d as Doc<{ t?: unknown }>).data?.t !== L.LESSONS_T) continue;
    const r = L.readLessons(d.data);
    if (r) rec = rec ? L.mergeLessons(rec, r) : r;
  }
  return rec ?? L.emptyLessons();
}
/** The calendars the Meetings panel works with, only those set to Meetings (Settings, Calendars). */
export function lessonSources(s: Snapshot): L.Source[] {
  const st = settingsData(s);
  return routineCalendarDocs(s).map(({ data }) => ({ account: data.account, at: data.at, from: data.from, to: data.to, events: meetingEvents(data.events ?? [], st.calChoices) }));
}
export const lessonOpts = (s: Snapshot, now: number) => { const st = settingsData(s); return { now, tz: L.lessonZone(st.tmHomeTz, DEVICE_TZ), labels: st.routineLessons }; };
/** Lessons that have begun and are not over. */
export const goingNow = (sources: readonly L.Source[], o: L.CountOpts): L.Going[] => sources.flatMap((x) => x.events.flatMap((e) => {
  const subject = L.lessonIn(e, o.labels), start = Date.parse(e.start || ""), end = Date.parse(e.end || "");
  return subject && start <= o.now && end > o.now ? [{ subject, start, end }] : [];
}));

const ready = (s: Snapshot) => s.status === "unlocked" && s.role === "owner" && !!s.userId && s.userId !== "ps-overlay" && (!!s.local || !!s.lastSync);
let lane: Promise<unknown> = Promise.resolve();
/** One change of the record at a time, each on the newest copy. */
function change(f: (rec: L.LessonRec, s: Snapshot) => L.LessonRec | null): Promise<void> {
  const run = async () => {
    const s = vaultStore.get();
    if (!ready(s)) return;
    const was = lessonsOf(s), next = f(was, s);
    if (next && next !== was) await put(KIND, next, { id: teRecId(s.userId!, L.LESSONS_T), ws: null, expectedAccount: s.userId! });
  };
  const p = lane.then(run, run);
  lane = p.catch(() => {});
  return p;
}
const look = () => change((rec, s) => L.countIn(rec, lessonSources(s), lessonOpts(s, Date.now())));

/** "This lesson did not happen", or its Undo. */
export const lessonSaid = (o: L.LessonOp): Promise<void> => change((rec, s) => { const now = Date.now(); return L.markLesson(L.countIn(rec, lessonSources(s), lessonOpts(s, now)), o.key, o.on, now); });
/** The past, once: a sealed package with days only (core/lessons.ts addPast). Without a calendar here yet it waits for the next sync. */
export async function lessonPast(op: unknown): Promise<void> {
  const s = vaultStore.get(), froms = lessonSources(s).map((x) => Date.parse(x.from)).filter(Number.isFinite);
  if (!ready(s) || !froms.length) throw new Error("Calendar not loaded yet");
  await look();
  await change((rec, now) => L.addPast(rec, op, Math.min(...froms), Date.now(), lessonOpts(now, Date.now()).tz));
}

let post: ((m: object) => void) | null = null, sent = "", due: L.Party | null = null;
/** The Mac's bridge (src/master.ts): from now on a celebration that is due is handed to the island. */
export function setLessonIsland(f: (m: object) => void) { post = f; }
/** The island has shown it: done for this subject and day, on every device. */
export function lessonIslandShown(id: unknown) {
  const d = due;
  if (!d || d.id !== id) return;
  void change((rec) => L.partyDone(rec, d.subject, d.day)).catch(() => {});
}
function tellIsland() {
  const s = vaultStore.get();
  if (!post || !ready(s)) return;
  const st = settingsData(s), sources = lessonSources(s), o = lessonOpts(s, Date.now()), rec = screenRecNow()?.state;
  const call = calendarMeetings(s, true).some((e) => isMeeting(e) && Date.parse(e.start!) <= o.now && Date.parse(e.end!) > o.now);
  const free = L.partyFree({ call, recording: !!rec && rec !== "off" && rec !== "idle", card: false, quiet: dndMutes(st.dnd, "meetings", o.now, "mac", "meetings") });
  due = L.partyDue(lessonsOf(s), sources, { ...o, going: goingNow(sources, o) });
  const m = due && free ? { type: "lessonStreak", id: due.id, days: due.days, text: L.LESSON_WORDS.island(due.days), subject: st.privateMode ? null : L.subjectName(due.subject), until: due.endedAt + L.LS.freshMs } : { type: "lessonStreak", id: null };
  const key = JSON.stringify(m);
  if (key === sent || (!sent && !m.id)) return;   // only a change is told, and nothing at all to someone who takes no lessons
  sent = key;
  post(m);
}

/** Starts once per page: the main page on the Mac, the phone and the website. */
let started = false, timer = 0;
export function startLessons() {
  if (started) return;
  started = true;
  const run = async () => {
    try { await look(); tellIsland(); } catch { /* the next look tries again */ }
    plan();
  };
  /** The next look by itself: a second after the next lesson ends, else in 10 minutes. */
  const plan = () => {
    clearTimeout(timer);
    const s = vaultStore.get();
    if (!ready(s)) return;
    const now = Date.now(), o = lessonOpts(s, now);
    const ends = lessonSources(s).flatMap((x) => x.events).filter((e) => Date.parse(e.end || "") > now && L.lessonIn(e, o.labels)).map((e) => Date.parse(e.end!));
    timer = window.setTimeout(() => void run(), Math.max(1000, Math.min(10 * 60_000, ...ends.map((e) => e - now + 1000))));
  };
  vaultStore.subscribe(() => { if (!ready(vaultStore.get())) { clearTimeout(timer); return; } clearTimeout(timer); timer = window.setTimeout(() => void run(), 1200); });
  if (ready(vaultStore.get())) timer = window.setTimeout(() => void run(), 1200);
}
