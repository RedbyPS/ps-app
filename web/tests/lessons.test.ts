// Lesson streaks (core/lessons.ts): from calendar events to the days in a row. Every tutor, title and address here is made up.
// Run: node --import ./tests/silent-preload.mjs --experimental-strip-types tests/lessons.test.ts
import assert from "node:assert/strict";
import { test } from "node:test";
import type { CalEvent } from "../src/core/model.ts";
import * as L from "../src/core/lessons.ts";
import { mergeTtime } from "../src/core/intelsave.ts";
import { foldTime } from "../src/core/timeest.ts";
import { foldRuns } from "../src/core/intelrec.ts";
import * as R from "../src/core/rewind.ts";
import { zonedToTs } from "../src/core/tz.ts";

const TBS = "Asia/Dubai", NY = "America/New_York", LON = "Europe/London", MIN = 60_000, H = 60 * MIN;
const T = (day: string, hm: string, tz = TBS) => { const [y, mo, d] = day.split("-").map(Number), [h, mi] = hm.split(":").map(Number); return zonedToTs(y, mo, d, h, mi, tz); };
const iso = (ms: number) => new Date(ms).toISOString();
const room = (s: string, n = 1) => `https://preply.com/edu/${s}/classroom-v2/${1000 + n}?sig=made-up`;
let id = 0;
const ev = (start: number, link: string | null, x: Partial<CalEvent> = {}, mins = 50): CalEvent => ({ id: `made-up-${++id}`, title: "Preply lesson - Made U.", start: iso(start), end: iso(start + mins * MIN), allDay: false, link, attendees: [], ...x });
const cal = (events: CalEvent[], now: number, x: Partial<L.Source> = {}): L.Source => ({ account: "me@example.example", at: iso(now - MIN), from: iso(now - 22 * 24 * H), to: iso(now + 45 * 24 * H), events, ...x });
const count = (events: CalEvent[], now: number, tz = TBS, rec = L.emptyLessons(), x: Partial<L.Source> = {}) => L.countIn(rec, [cal(events, now, x)], { now, tz });
const days = (rec: L.LessonRec, s: string, now: number, tz = TBS) => L.streakOf(rec, s, now, tz)?.days ?? 0;
/** One lesson a day at noon, the last one on `to`. */
const row = (s: string, to: string, n: number, hm = "12:00", tz = TBS) => Array.from({ length: n }, (_, i) => ev(T(L.shiftDay(to, -i), hm, tz), room(s, i)));

test("the four real times: 21 at 01:00, 22 at 03:00, 23 at 23:00, 24 at 03:00 are 4 days in a row", () => {
  const four = [ev(T("2026-12-21", "01:00"), room("spanish", 1), { title: "Preply lesson - Aaa A." }), ev(T("2026-12-22", "03:00"), room("spanish", 2), { title: "Preply lesson - Bbb B." }),
    ev(T("2026-12-23", "23:00"), room("spanish", 3), { title: "Preply lesson - Ccc C." }), ev(T("2026-12-24", "03:00"), room("spanish", 4), { title: "Preply lesson - Ddd D." })];
  const now = T("2026-12-24", "04:30");
  assert.equal(days(count(four, now), "spanish", now), 4, "four tutors, one subject");
  assert.equal(days(count(four, T("2026-12-24", "03:20")), "spanish", T("2026-12-24", "03:20")), 3, "the fourth is still going on: up to yesterday");
  assert.equal(L.dayIn(T("2026-12-21", "01:00"), "UTC"), "2026-12-20", "in UTC the first is another day, so the zone matters");
});

test("the subject: the address first, then the tutor's type, then the title", () => {
  const at = T("2026-12-20", "10:00"), labels = { "t:made u.": "Russian lesson, B1" };
  assert.equal(L.lessonIn(ev(at, room("psychology")), labels), "psychology", "the address wins over the type");
  assert.equal(L.lessonIn(ev(at, null, { place: room("sociology") }), labels), "sociology", "the Mac's Calendar has the address in the place");
  assert.equal(L.lessonIn(ev(at, null), labels), "russian");
  assert.equal(L.lessonIn(ev(at, "https://call.example/x"), null), null, "no address, no type: nobody knows, so nothing is guessed");
  assert.equal(L.lessonIn(ev(at, null, { title: "Preply lesson - German P." })), null, "a tutor's name is no subject");
  assert.equal(L.lessonIn(ev(at, null, { title: "Spanish lesson" })), "spanish");
  assert.equal(L.lessonIn(ev(at, null, { title: "Урок: русский" })), "russian");
  assert.equal(L.lessonIn(ev(at, null, { title: "Clase de español" })), "spanish");
  assert.equal(L.lessonIn(ev(at, null, { title: "Spanish with Made Up" })), "spanish");
  for (const title of ["Call with the Spanish client", "Russian doll order", "History", "Polishing the site", "Physics of pricing, talk"].filter((x) => x !== "History")) assert.equal(L.lessonIn(ev(at, null, { title })), null, title);
  assert.equal(L.lessonIn(ev(at, null, { title: "Chess" }), {}), null);
  assert.equal(L.subjectOfLabel("Chess lessons"), "chess");
  assert.equal(L.subjectOfLabel("Lesson"), null);
  assert.equal(L.subjectOfRoom("https://preply.com.example.example/edu/spanish/classroom-v2/1"), null, "a lookalike address");
  assert.equal(L.subjectOfRoom("https://preply.com/en/online/spanish-tutors"), null);
  assert.equal(L.lessonIn(ev(at, room("spanish"), { allDay: true })), null);
  assert.equal(L.subjectName("business-modeling"), "Business modeling");
});

test("a day missed ends the row; before three days nothing is shown", () => {
  const now = T("2026-12-24", "20:00"), all = row("spanish", "2026-12-24", 8), gap = all.filter((_, i) => i !== 4);
  assert.equal(days(count(all, now), "spanish", now), 8);
  assert.equal(days(count(gap, now), "spanish", now), 4);
  assert.equal(L.shownDays({ days: 2, first: "", last: "" }), 0); assert.equal(L.shownDays({ days: 3, first: "", last: "" }), 3); assert.equal(L.shownDays(null), 0);
});

test("today without a lesson, or with one still ahead, counts up to yesterday; it is lost only when the day is over", () => {
  const past = row("spanish", "2026-12-23", 5), ahead = ev(T("2026-12-24", "21:00"), room("spanish"));
  assert.equal(days(count([...past, ahead], T("2026-12-24", "09:00")), "spanish", T("2026-12-24", "09:00")), 5);
  assert.equal(days(count(past, T("2026-12-24", "23:59")), "spanish", T("2026-12-24", "23:59")), 5);
  assert.equal(days(count(past, T("2026-12-25", "00:00")), "spanish", T("2026-12-25", "00:00")), 0, "midnight: the 24th had none");
});

test("midnight: a lesson counts for the day it began, and one that runs over midnight still holds its day", () => {
  const past = row("spanish", "2026-12-22", 4), over = ev(T("2026-12-23", "23:40"), room("spanish")), all = [...past, over];
  const at0010 = T("2026-12-24", "00:10"), rec = count(all, at0010), going = [{ subject: "spanish", start: T("2026-12-23", "23:40"), end: T("2026-12-24", "00:30") }];
  assert.equal(L.streakOf(rec, "spanish", at0010, TBS, going)?.days, 4, "not lost while the lesson of the 23rd goes on");
  assert.equal(L.streakOf(rec, "spanish", at0010, TBS)?.days ?? 0, 0);
  const at0040 = T("2026-12-24", "00:40"), done = count(all, at0040);
  assert.equal(days(done, "spanish", at0040), 5); assert.equal(Object.values(done.l).some((x) => x[1] === "2026-12-24"), false);
  const zero = count([ev(T("2026-12-24", "00:00"), room("spanish"))], T("2026-12-24", "01:00"));
  assert.deepEqual(Object.values(zero.l).map((x) => x[1]), ["2026-12-24"]);
});

test("several on one day count once, with any tutor; two subjects on one day count each for itself", () => {
  const now = T("2026-12-24", "22:00");
  const spanish = [...row("spanish", "2026-12-24", 3), ...row("spanish", "2026-12-24", 3, "18:00")], psych = row("psychology", "2026-12-24", 4, "15:00"), soc = row("sociology", "2026-12-24", 2, "16:00");
  const rec = count([...spanish, ...psych, ...soc], now), all = L.streaks(rec, now, TBS);
  assert.deepEqual([...all].map(([k, v]) => [k, v.days]).sort(), [["psychology", 4], ["sociology", 2], ["spanish", 3]]);
});

test("cancelled, declined, all day, too long and not yet over do not count", () => {
  const now = T("2026-12-24", "12:00"), at = T("2026-12-24", "09:00"), me = (rsvp: string) => [{ email: "me@example.example", name: null, rsvp, self: true, organizer: false }];
  const none = [ev(at, room("spanish"), { status: "cancelled" }), ev(at, room("spanish"), { attendees: me("declined") }), ev(at, room("spanish"), { allDay: true }), ev(T("2026-12-24", "11:30"), room("spanish")), ev(at - 20 * H, room("spanish"), {}, 13 * 60)];
  assert.deepEqual(count(none, now).l, {});
  assert.equal(days(count([ev(at, room("spanish"), { attendees: me("accepted") })], now), "spanish", now), 1);
});

test("a journey: the days of past lessons stay as they were when they were counted", () => {
  // Three nights at 01:00 in the developer's city. In London those are the evenings before.
  const list = ["2026-12-21", "2026-12-22", "2026-12-23"].map((d, i) => ev(T(d, "01:00"), room("spanish", i)));
  let rec = L.emptyLessons();
  for (const d of ["2026-12-21", "2026-12-22", "2026-12-23"]) rec = count(list, T(d, "02:30"), TBS, rec);
  const inLondon = T("2026-12-24", "20:00", LON), four = [...list, ev(T("2026-12-24", "18:00", LON), room("spanish", 9))];
  const after = count(four, inLondon, LON, rec);
  assert.deepEqual(Object.values(after.l).map((x) => x[1]).sort(), ["2026-12-21", "2026-12-22", "2026-12-23", "2026-12-24"]);
  assert.equal(days(after, "spanish", inLondon, LON), 4);
  // The same evening the plane lands further west: the last lesson lies on "tomorrow" there, and the row holds.
  const ny = T("2026-12-22", "18:00", NY);   // 03:00 on the 23rd in the developer's city, after the lesson of the 23rd
  assert.equal(L.dayIn(ny, NY), "2026-12-22"); assert.equal(days(count(list, ny, NY, rec), "spanish", ny, NY), 3);
});

test("summer time: a day of 23 or 25 hours is one day", () => {
  for (const [to, now] of [["2026-03-31", "2026-03-31"], ["2026-10-27", "2026-10-27"]] as const) {
    const list = row("spanish", to, 6, "00:30", LON), at = T(now, "12:00", LON);
    assert.equal(days(count(list, at, LON), "spanish", at, LON), 6, to);
    const late = row("spanish", to, 6, "22:50", LON), end = T(now, "23:55", LON);
    assert.equal(days(count(late, end, LON), "spanish", end, LON), 6, `${to} late`);
  }
  assert.equal(L.shiftDay("2026-03-29", 1), "2026-03-30"); assert.equal(L.shiftDay("2024-02-28", 1), "2024-02-29"); assert.equal(L.shiftDay("2027-01-01", -1), "2026-12-31");
});

test("a lesson deleted or moved afterwards: a newer copy of the same calendar takes its day away, an older one can not bring it back", () => {
  const now = T("2026-12-24", "20:00"), all = row("spanish", "2026-12-24", 6), rec = count(all, now), later = now + 2 * H;
  assert.equal(days(rec, "spanish", now), 6);
  const without = count(all.slice(1), later, TBS, rec);
  assert.equal(days(without, "spanish", later), 5, "deleted: up to yesterday");
  assert.equal(days(count(all, later, TBS, without, { at: iso(now - MIN) }), "spanish", later), 5, "the old copy on another device");
  const back = count(all, later + H, TBS, without);
  assert.equal(days(back, "spanish", later + H), 6, "back in the calendar: back in the row");
  // Moved to the 26th after it was counted on the 24th.
  const moved = [{ ...all[0], start: iso(T("2026-12-26", "12:00")), end: iso(T("2026-12-26", "12:50")) }, ...all.slice(1)], m = count(moved, later, TBS, rec);
  assert.equal(days(m, "spanish", later), 5);
  const on26 = T("2026-12-26", "14:00"), m2 = count(moved, on26, TBS, m);
  assert.deepEqual(Object.values(m2.l).filter((x) => x[4] === 1).map((x) => x[1]).sort().slice(-2), ["2026-12-23", "2026-12-26"]);
});

test("another calendar, an empty one, or hours it does not cover take nothing away", () => {
  const now = T("2026-12-24", "20:00"), all = row("spanish", "2026-12-24", 6), rec = count(all, now), later = now + 2 * H;
  assert.equal(count([], later, TBS, rec), rec, "an empty answer");
  assert.equal(days(count(row("russian", "2026-12-24", 1), later, TBS, rec, { account: "other@example.example" }), "spanish", later), 6, "another account");
  assert.equal(days(count([all[0]], later, TBS, rec, { from: iso(T("2026-12-24", "00:00")) }), "spanish", later), 6, "the Mac's Calendar begins today");
  assert.equal(L.countIn(rec, [], { now: later, tz: TBS }), rec, "no calendar at all");
  assert.equal(count(all, later, TBS, rec), rec, "nothing new: the same record, so nothing is written");
});

test("this lesson did not happen: the day goes, another lesson of the day keeps it, Undo brings it back, a newer calendar does not", () => {
  const now = T("2026-12-24", "20:00"), all = row("spanish", "2026-12-24", 6), rec = count(all, now), key = L.lessonKey(all[0].id);
  const no = L.markLesson(rec, key, true, now);
  assert.equal(days(no, "spanish", now), 5);
  assert.equal(days(count(all, now + H, TBS, no), "spanish", now + H), 5, "the calendar still has it: his word stands");
  const undone = L.markLesson(no, key, false, now);
  assert.equal(days(undone, "spanish", now), 6, "Undo in the same second");
  const second = ev(T("2026-12-24", "18:00"), room("spanish")), two = count([...all, second], now + H, TBS, no);
  assert.equal(days(two, "spanish", now + H), 6, "a second lesson that day did happen");
  assert.equal(days(L.markLesson(two, L.lessonKey(second.id), true, now + H), "spanish", now + H), 5);
  assert.deepEqual(L.lastLessons(no, "spanish").map((x) => [x.day, x.no]), [["2026-12-24", true], ["2026-12-23", false], ["2026-12-22", false]]);
  // In the middle of the row it cuts it.
  assert.equal(days(L.markLesson(rec, L.lessonKey(all[2].id), true, now), "spanish", now), 2);
  // The same lesson in two calendars is one lesson.
  const twin = { ...all[0], id: "mac:made-up" }, r2 = L.countIn(L.emptyLessons(), [cal(all, now), cal([twin], now, { account: "mac" })], { now, tz: TBS });
  assert.equal(days(L.markLesson(r2, key, true, now), "spanish", now), 5); assert.equal(L.lastLessons(r2, "spanish", 1).length, 1);
  assert.equal(L.markLesson(rec, "nothere", true, now), rec);
  assert.deepEqual(L.cleanLessonOp({ key: "abc12", on: true }), { key: "abc12", on: true }); assert.equal(L.cleanLessonOp({ key: "a b", on: true }), null); assert.equal(L.cleanLessonOp({ key: "abc" }), null);
});

test("two devices at once: the same result in any order, never fewer days, and his word is never lost", () => {
  const now = T("2026-12-24", "20:00"), all = row("spanish", "2026-12-24", 9), whole = count(all, now), half = count(all.slice(4), now), other = count(row("russian", "2026-12-24", 3), now);
  const m = L.mergeLessons(half, whole), w = L.mergeLessons(whole, half);
  assert.deepEqual(m, w); assert.equal(days(m, "spanish", now), 9); assert.deepEqual(L.mergeLessons(m, m), m);
  const no = L.markLesson(whole, L.lessonKey(all[0].id), true, now), late = count(all, now + H, TBS, half);
  assert.equal(days(L.mergeLessons(late, no), "spanish", now), 8, "the other device counted later, his word stands");
  assert.equal(days(L.mergeLessons(L.markLesson(no, L.lessonKey(all[0].id), false, now + H), no), "spanish", now), 9);
  assert.deepEqual(L.mergeLessons(L.mergeLessons(half, other), no), L.mergeLessons(half, L.mergeLessons(other, no)));
  // Through the vault's own merger, beside the Time spent records it shares its kind with.
  assert.deepEqual(mergeTtime(half, whole), m); assert.deepEqual(mergeTtime(whole, { t: "live" }), whole);
  assert.equal(foldTime([{ id: "x", data: whole }]).months.size, 0); assert.equal(foldRuns([{ id: "x", data: whole }] as never).size, 0);
  // Two zones, one lesson: both settle on the same day.
  const one = [ev(T("2026-12-24", "01:00"), room("spanish"))], a = count(one, now), b = count(one, now, LON);
  assert.deepEqual(L.mergeLessons(a, b), L.mergeLessons(b, a));
});

test("what a newer version adds stays: on the record, on a lesson, and in what this one can not read", () => {
  const now = T("2026-12-24", "20:00"), all = row("spanish", "2026-12-24", 3), rec = count(all, now), key = Object.keys(rec.l)[0];
  const newer = L.readLessons({ ...rec, v: 2, best: { spanish: 40 }, l: { ...rec.l, [key]: [...rec.l[key], "extra"] } })!;
  const next = count([...all, ev(T("2026-12-24", "18:00"), room("spanish"))], now + H, TBS, newer), merged = L.mergeLessons(next, rec);
  assert.deepEqual(next.best, { spanish: 40 }); assert.equal(next.v, 2); assert.equal(next.l[key][6], "extra"); assert.deepEqual(merged.best, { spanish: 40 }); assert.equal(merged.v, 2);
  assert.equal(L.readLessons({ t: "month" }), null); assert.equal(L.readLessons(null), null);
  assert.deepEqual(L.readLessons({ t: "lessons", l: { a: ["spanish"], b: 3 }, r: { x: [["2026-12-02", "2026-12-01"]] }, n: { a: "x" }, c: { a: 1 } }), { t: "lessons", v: 1, l: {}, r: { x: [] }, n: {}, c: {} });
});

test("a long row: lessons become days, the record stays small, and nothing in it names a tutor", () => {
  let rec = L.emptyLessons(); const first = "2026-08-01"; let size = 0;
  const all = Array.from({ length: 200 }, (_, i) => [ev(T(L.shiftDay(first, i), "12:00"), room("spanish", i)), ev(T(L.shiftDay(first, i), "15:00"), room("psychology", i))]).flat();
  for (let i = 0; i < 200; i++) {
    const now = T(L.shiftDay(first, i), "20:00"), win = all.filter((e) => Date.parse(e.start!) > now - 22 * 24 * H && Date.parse(e.start!) < now + 45 * 24 * H);
    rec = count(win, now, TBS, L.readLessons(JSON.parse(JSON.stringify(rec)))!); size = Math.max(size, JSON.stringify(rec).length);
    assert.equal(days(rec, "spanish", now), i + 1);
  }
  assert.ok(size < 4000, `the record is ${size} characters`); assert.deepEqual(rec.r.spanish.length, 1);
  assert.ok(!/made|preply|http|@/i.test(JSON.stringify(rec)), "no name, title or address");
});

test("the past, once: only what the app can not see itself, and only the row that reaches it", () => {
  const now = T("2026-12-24", "20:00"), all = [...row("spanish", "2026-12-24", 40), ...row("russian", "2026-12-24", 5), ...row("psychology", "2026-11-10", 9)];
  const win = all.filter((e) => Date.parse(e.start!) >= now - 22 * 24 * H), from = now - 22 * 24 * H, rec = count(win, now);
  assert.equal(days(rec, "spanish", now), 22); assert.deepEqual(L.reachesBack(rec, from, now, TBS), ["spanish"], "only Spanish reaches the edge, so only it has more to find");
  const pkg = L.pastOf(all, { now, tz: TBS });
  assert.deepEqual(pkg, { op: "lessonDays", days: { spanish: [["2026-11-15", "2026-12-24"]], russian: [["2026-12-20", "2026-12-24"]] } });
  const full = L.addPast(rec, pkg, from, now, TBS)!;
  assert.equal(days(full, "spanish", now), 40); assert.equal(days(full, "russian", now), 5); assert.deepEqual(full.r, { spanish: [["2026-11-15", "2026-12-02"]] });
  assert.deepEqual(L.addPast(full, pkg, from, now, TBS), full, "the same package twice changes nothing");
  const no = L.markLesson(rec, L.lessonKey(all[1].id), true, now);
  assert.equal(days(L.addPast(no, pkg, from, now, TBS)!, "spanish", now), 1, "a day he took off does not come back with the past");
  for (const bad of [null, {}, { days: {} }, { days: { spanish: [["2026-12-24", "2026-12-01"]] } }, { days: { "a b@c": [["2026-12-01", "2026-12-02"]] } }, { days: { spanish: "x" } }]) assert.equal(L.addPast(rec, bad, from, now, TBS), null);
});

test("the package from Google's own shape (scripts/lesson-past.ts)", async () => {
  const { fromGoogle } = await import("../scripts/lesson-past.ts"), now = T("2026-12-24", "20:00");
  const g = (d: string, x = {}) => ({ id: d, summary: "Preply lesson - Made U.", location: room("spanish"), start: { dateTime: `${d}T12:00:00+04:00` }, end: { dateTime: `${d}T12:50:00+04:00` }, ...x });
  const list = [g("2026-12-24"), g("2026-12-23"), g("2026-12-22"), g("2026-12-21", { attendees: [{ self: true, responseStatus: "declined" }] }), g("2026-12-20", { status: "cancelled" }), { id: "x", summary: "Birthday", start: { date: "2026-12-19" }, end: { date: "2026-12-20" } }];
  assert.deepEqual(L.pastOf(list.map(fromGoogle), { now, tz: TBS }).days, { spanish: [["2026-12-22", "2026-12-24"]] });
});

test("which lessons wear the fire", () => {
  const now = T("2026-12-24", "09:00"), m = (key: string, day: string, subject: string | null) => ({ key, subject, start: T(day, "12:00") });
  assert.deepEqual([...L.wearsFire([m("a", "2026-12-24", "spanish"), m("b", "2026-12-25", "spanish"), m("c", "2026-12-26", "spanish"), m("d", "2026-12-28", "russian"), m("e", "2026-12-24", null)], now, TBS)].sort(), ["a", "b", "d"]);
});

test("the island: after the end, from three on, once per subject and day, not for one that did not happen, not hours later", () => {
  const all = row("spanish", "2026-12-24", 4), end = T("2026-12-24", "12:50"), src = (now: number) => [cal(all, now)], o = (now: number) => ({ now, tz: TBS });
  const at = end + MIN, rec = count(all, at), due = L.partyDue(rec, src(at), o(at))!;
  assert.equal(due.days, 4); assert.equal(due.subject, "spanish"); assert.equal(due.endedAt, end); assert.ok(!/spanish|made/i.test(due.id));
  assert.equal(L.partyDue(count(all, end - MIN), src(end - MIN), o(end - MIN)), null, "still going on");
  const done = L.partyDone(rec, "spanish", due.day);
  assert.equal(L.partyDue(done, src(at), o(at)), null); assert.equal(L.partyDue(L.mergeLessons(rec, done), src(at), o(at)), null, "shown on another device");
  const again = [...all, ev(T("2026-12-24", "15:00"), room("spanish"))], at2 = T("2026-12-24", "16:00");
  assert.equal(L.partyDue(count(again, at2, TBS, done), [cal(again, at2)], o(at2)), null, "a second lesson the same day");
  assert.equal(L.partyDue(rec, src(end + 4 * H), o(end + 4 * H)), null, "the Mac slept: too late");
  assert.equal(L.partyDue(L.markLesson(rec, L.lessonKey(all[0].id), true, at), src(at), o(at)), null);
  const two = row("russian", "2026-12-24", 2); assert.equal(L.partyDue(count(two, at), [cal(two, at)], o(at)), null, "two days are no row yet");
  assert.equal(L.partyFree({ call: false, recording: false, card: false, quiet: false }), true);
  for (const k of ["call", "recording", "card", "quiet"]) assert.equal(L.partyFree({ call: false, recording: false, card: false, quiet: false, [k]: true }), false, k);
});

test("the words: no subject in private mode, no dashes", () => {
  assert.equal(L.LESSON_WORDS.row(14, "spanish"), "14 days of Spanish in a row"); assert.equal(L.LESSON_WORDS.row(14, null), "14 days in a row"); assert.equal(L.LESSON_WORDS.island(14), "You've now done 14 days in a row");
  assert.ok(!/[\u2013\u2014]/.test(JSON.stringify([L.LESSON_WORDS.row(3, "x"), L.LESSON_WORDS.island(3), L.LESSON_WORDS.no, L.LESSON_WORDS.off, L.LESSON_WORDS.undo, L.LESSON_WORDS.noFull])));
});

test("the Rewind counts its meetings with the same rule, and gets exactly the numbers it got before", () => {
  // The rule as it stood in core/rewind.ts until 1.94, word for word.
  const tsOf = (v: unknown) => (typeof v === "string" ? Date.parse(v) : NaN), isMeeting = (e: CalEvent) => !e.allDay && !!e.start && !!e.end && (!!e.link || e.attendees.some((a) => !a.self));
  const old = (list: CalEvent[], now: number) => list.flatMap((e) => {
    if (!e || !isMeeting(e) || e.attendees?.some((x) => x.self && x.rsvp === "declined")) return [];
    const end = tsOf(e.end);
    if (!Number.isFinite(end) || end > now || end - tsOf(e.start) > 12 * 3600_000) return [];
    return [tsOf(e.start)];
  });
  let seed = 7; const rnd = (n: number) => { seed = (seed * 1103515245 + 12345) % 2147483648; return seed % n; };
  const now = T("2026-12-24", "12:00");
  const list = Array.from({ length: 600 }, () => ev(now - rnd(30 * 24 * 60) * MIN + 24 * H, [null, room("spanish"), "https://call.example/a"][rnd(3)], {
    allDay: rnd(12) === 0, status: rnd(10) === 0 ? "cancelled" : null, ...(rnd(15) === 0 ? { end: null } : {}),
    attendees: [[], [{ email: "a@example.example", name: null, rsvp: null, self: false, organizer: false }], [{ email: "me@example.example", name: null, rsvp: ["declined", "accepted"][rnd(2)], self: true, organizer: false }]][rnd(3)] }, 1 + rnd(900)));
  const src = { todos: [], daylogs: [], workouts: [], screentime: [], calendars: [{ id: "c", data: { account: "a", at: "", from: "", to: "", events: list } }], meetings: [], awayLog: [], gymAck: [], gym: null, money: {} } as never;
  const got = [...R.derive(src, { tz: TBS, now, since: 0 }).days.values()].flatMap((d) => (d.mt ?? []).map((k) => `${d.d}|${k}`)).sort();
  const want = [...new Set(old(list, now).map((s) => `${R.dayKey(s, TBS)}|${R.hkey(`m|${Math.round(s / 300_000)}`)}`))].sort();
  assert.ok(want.length > 100); assert.deepEqual(got, want);
});

test("a pattern as in life: one subject 21 to 24, another 18 to 22 with a gap on the 23rd, one old lesson of a third", () => {
  const now = T("2026-12-24", "05:20"), all = [...row("spanish", "2026-12-24", 4, "03:00"), ...row("psychology", "2026-12-22", 5, "15:00"), ev(T("2026-12-24", "15:00"), room("psychology", 9)), ev(T("2026-12-08", "12:00"), room("acting"))];
  const rec = count(all, now);
  assert.deepEqual(["spanish", "psychology", "acting"].map((s) => days(rec, s, now)), [4, 0, 0]);
  const after = T("2026-12-24", "16:00"), rec2 = count(all, after, TBS, rec);
  assert.equal(days(rec2, "psychology", after), 1, "after the gap it begins again");
  assert.equal(L.partyDue(rec2, [cal(all, after)], { now: after, tz: TBS })?.subject ?? null, null, "a first day is not celebrated");
  assert.deepEqual(L.reachesBack(rec, now - 22 * 24 * H, now, TBS), [], "nothing reaches further back than the app sees");
});

test("a subject nobody has heard of counts too: by its room, by the type he gave the tutor, by a plain title", () => {
  const now = T("2026-12-24", "20:00"), at = T("2026-12-24", "12:00"), own = (title: string) => L.lessonIn(ev(at, null, { title }));
  const rec = count(row("acting", "2026-12-24", 4), now);
  assert.equal(days(rec, "acting", now), 4); assert.equal(L.LESSON_WORDS.row(4, "acting"), "4 days of Acting in a row");
  for (const [t, s] of [["Acting lesson", "acting"], ["Acting class with Ann", "acting"], ["Drawing lessons - Ann", "drawing"], ["Chess Lesson: openings", "chess"]] as const) assert.equal(own(t), s, t);
  for (const t of ["First lesson", "Trial lesson", "Online class", "Friday lesson", "World class", "Plan the acting lesson", "Acting", "A lesson", "Lesson", "Acting lesson plan for the client", "Preply lesson - Made U."]) assert.equal(own(t), null, t);
});
