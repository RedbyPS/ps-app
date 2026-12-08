import assert from "node:assert/strict";
import { test } from "node:test";
import type { CalEvent, CalendarSnap } from "../src/core/model.ts";
import { cleanRoutineOp, loggedWorkoutDay, preplyTutor, routineChanges, routineNotices, routineOccurrences, unnamedTutors, upcomingRoutines, workoutRoutineNotices } from "../src/core/routines.ts";
import type { FitWorkout } from "../src/core/fitness.ts";
import { mergeSettings } from "../src/core/cardsync.ts";
import { routineWidgetAppearance } from "../src/core/routineappearance.ts";

const at = "2026-12-08T08:00:00Z", now = Date.parse(at);
const name = "Preply lesson - Fictional Tutor";
const tutor = preplyTutor(name)!;
const labels = { [tutor.key]: "Russian lesson" };
const event = (day: number, time = "10:00", id = `lesson-${day}`): CalEvent => ({
  id, title: name, start: `2026-12-${String(day).padStart(2, "0")}T${time}:00Z`,
  end: `2026-12-${String(day).padStart(2, "0")}T${Number(time.slice(0, 2)) + 1}:00:00Z`, allDay: false, attendees: [],
});
const snap = (events: CalEvent[], stamp = at): CalendarSnap =>
  ({ account: "example", at: stamp, from: "2026-12-01T00:00:00Z", to: "2026-12-30T00:00:00Z", events });

test("routine widget appearance defaults to the theme, checks edited fields and keeps independent sync changes", () => {
  assert.deepEqual(routineWidgetAppearance({}), { routineWidgetColour: null, routineWidgetEffect: "none" });
  assert.deepEqual(cleanRoutineOp({ type: "appearance", patch: { routineWidgetColour: "#ABC", routineWidgetEffect: "sparkles", privateMode: true } }),
    { type: "appearance", patch: { routineWidgetColour: "#AABBCC", routineWidgetEffect: "sparkles" } });
  assert.equal(cleanRoutineOp({ type: "appearance", patch: { routineWidgetColour: "url(example)", routineWidgetEffect: "unknown" } }), null);
  const merged = mergeSettings(
    { routineWidgetColour: null } as never,
    { routineWidgetColour: "#112233", routineWidgetEffect: "shimmer" } as never,
    new Set(["routineWidgetColour"]),
  );
  assert.deepEqual(routineWidgetAppearance(merged), { routineWidgetColour: null, routineWidgetEffect: "shimmer" });
});

test("asks once per normalized tutor including existing bookings, without treating other calendar traffic as lessons", () => {
  assert.equal(preplyTutor("Preply lesson \u2014  FICTIONAL  TUTOR ")?.key, tutor.key);
  assert.equal(preplyTutor("Preply newsletter"), null);
  const data = snap([event(6), event(8), { ...event(9), title: "A different calendar event" }]);
  assert.equal(unnamedTutors([data], {}, now).length, 1);
  assert.deepEqual(unnamedTutors([data], labels, now), []);
});

test("countdown order includes imported labels and repeats at the saved wall time across midnight and DST", () => {
  const gym = { title: "Gym", date: "2026-12-08", time: "23:00", minutes: 75, repeat: "daily", tz: "UTC" } as const;
  const deadline = Date.parse("2026-12-10T02:00:00Z");
  const agenda = routineOccurrences({ "gym-week": gym }, labels, [snap([event(8)])], now, deadline);
  assert.deepEqual(agenda.map((x) => x.title), ["Russian lesson", "Gym", "Gym"]);
  assert.equal(new Date(agenda[1].end).toISOString(), "2026-12-09T00:15:00.000Z");
  const dst = routineOccurrences({ "gym-week": { ...gym, date: "2026-03-07", time: "11:00", tz: "America/New_York" } }, {}, [], Date.parse("2026-03-07"), Date.parse("2026-03-10"));
  assert.equal(new Date(dst[0].start).getUTCHours(), 16);
  assert.equal(new Date(dst[1].start).getUTCHours(), 15);
  const later = upcomingRoutines({ "gym-week": { ...gym, date: "2027-01-01" } }, {}, [], now);
  assert.equal(new Date(later[0].start).toISOString(), "2027-01-01T23:00:00.000Z");
});

test("a stable event ID with a new time is a reschedule, a disappearance is described as a removal", () => {
  const before = snap([event(8), event(9)], "2026-12-08T07:00:00Z");
  const moved = snap([event(8, "12:00")]);
  const c = routineChanges(before, moved);
  assert.deepEqual(c.map((x) => x.kind), ["moved", "removed"]);
  const lines = routineNotices([{ ...moved, routineChanges: c }], labels, "UTC", now, () => false, () => false);
  assert.equal(lines[0].title, "Russian lesson was rescheduled");
  assert.match(lines[0].detail, /Preply lesson - Fictional Tutor/);
  assert.match(lines[1].title, /no longer on your calendar/);
  assert.deepEqual(routineChanges(before, { ...moved, account: "other" }), []);
  assert.deepEqual(routineChanges(before, { ...moved, to: "2026-12-08T09:00:00Z" }), []);
  const restored = snap([event(8), event(9)], "2026-12-08T08:01:00Z");
  const carried = routineChanges({ ...moved, routineChanges: c }, restored);
  assert.ok(!carried.some((x) => x.id === c[0].id || x.id === c[1].id));
});

test("only the latest destination or cancellation is shown after successive moves", () => {
  const first = snap([event(8), event(9, "10:00", "lesson-8")]);
  const second = snap([event(8, "11:00"), first.events[1]], "2026-12-08T08:01:00Z");
  const third = snap([event(8, "12:00"), first.events[1]], "2026-12-08T08:02:00Z");
  const fourth = snap([{ ...third.events[0], status: "cancelled" }, first.events[1]], "2026-12-08T08:03:00Z");
  const initial = routineChanges(first, second);
  const moves = routineChanges({ ...second, routineChanges: initial }, third);
  assert.deepEqual(moves.map(({ before, after }) => [before, after]),
    [[Date.parse(first.events[0].start!), Date.parse(third.events[0].start!)]]);
  assert.deepEqual(routineChanges({ ...third, routineChanges: moves }, fourth).map((notice) => notice.kind), ["cancelled"]);
  assert.deepEqual(routineChanges({ ...second, routineChanges: initial }, { ...first, at: third.at }), []);
});

test("only a recent daily run and a complete fresh calendar can produce no-booking notices", () => {
  const data = snap([event(1), event(2), event(3), event(4), event(5), event(6), event(7), event(10)]);
  const get = (s: CalendarSnap, fresh: boolean) => routineNotices([s], labels, "UTC", now, () => fresh, () => false);
  assert.deepEqual(get(data, false), []);
  assert.deepEqual(get(data, true).map((n) => n.title), ["No Russian lesson scheduled today", "No Russian lesson scheduled tomorrow"]);
  assert.deepEqual(get(snap([event(12), event(13), event(14)]), true), []);
  assert.deepEqual(get({ ...data, to: "2026-12-08T09:00:00Z" }, true), []);
  assert.deepEqual(get({ ...data, account: "mac" }, true), []);
  assert.deepEqual(get(snap([event(5), event(6), event(7), event(10)]), true), []);
  assert.deepEqual(get(snap([event(6), event(7), event(10)]), true), []);
  const weekdaysOnly = snap([event(7), event(8), event(9), event(10), event(11), event(14), event(15), event(16), event(17), event(18)]);
  assert.deepEqual(routineNotices([weekdaysOnly], labels, "UTC", Date.parse("2026-12-19T08:00:00Z"), () => true, () => false), []);
});

test("weekly pace groups the same lesson type across tutors and ignores mirrored or cancelled bookings", () => {
  const second = "Preply lesson - A different tutor";
  const groupedLabels = { ...labels, [preplyTutor(second)!.key]: "Russian Lesson" };
  const at = Date.parse("2026-12-16T12:00:00Z");
  const data = snap([event(7), event(9), event(11), event(14), { ...event(18), title: second }, { ...event(19), status: "cancelled" }]);
  const mirror = { ...data, account: "feed:mirror", events: [{ ...event(14, "10:00", "mirrored-event"), start: "2026-12-14T11:00:00+01:00" }] };
  const get = (calendar: CalendarSnap[], fresh = () => true) => routineNotices(calendar, groupedLabels, "UTC", at, fresh, () => false);
  const notices = get([data, mirror]);
  assert.equal(notices.length, 1);
  assert.match(notices[0].title, /2 booked this week$/);
  assert.equal(notices[0].detail, "3 were booked last week.");
  assert.deepEqual(get([data, mirror], (source) => source !== mirror.account), []);
  assert.deepEqual(get([{ ...data, to: "2026-12-19T08:00:00Z" }]), []);
  const caughtUp = get([{ ...data, events: [...data.events, event(20)] }]);
  assert.deepEqual(caughtUp, []);
});

test("warns ahead of next week when some lessons are booked and a stable schedule drops", () => {
  const at = Date.parse("2026-12-18T12:00:00Z");
  const data = { ...snap([event(1), event(3), event(5), event(7), event(9), event(11), event(14), event(16), event(18), event(21), event(24)]),
    from: "2026-11-30T00:00:00Z" };
  const notices = routineNotices([data], labels, "UTC", at, () => true, () => false);
  assert.equal(notices.length, 1);
  assert.equal(notices[0].title, "Russian lesson: 2 booked next week");
  assert.equal(notices[0].detail, "You usually book 3 a week.");
  assert.deepEqual(routineNotices([{ ...data, events: data.events.filter((e) => e.id !== "lesson-21" && e.id !== "lesson-24") }], labels, "UTC", at, () => true, () => false), []);
});

test("weekly pace uses local calendar weeks and stays quiet with inconsistent history", () => {
  const at = Date.parse("2026-12-16T12:00:00Z");
  const midnight = { ...event(13), start: "2026-12-13T22:00:00Z", end: "2026-12-13T23:00:00Z" };
  const data = { ...snap([event(7), event(9), event(11), midnight, event(16)]), from: "2026-11-20T00:00:00Z" };
  const check = (s: CalendarSnap) => routineNotices([s], labels, "Asia/Dubai", at, () => true, () => false);
  assert.equal(check(data)[0].title, "Russian lesson: 2 booked this week");
  assert.deepEqual(check({ ...data, events: [...data.events, event(2)] }), []);
});

test("selected days use one block, repeat across weeks, and keep the saved time zone", () => {
  const gym = { title: "Gym", date: "2026-12-08", time: "11:00", minutes: 60, repeat: "weekdays", weekdays: [0, 2, 4], tz: "UTC" } as const;
  const block = { ...gym, weekdays: [...gym.weekdays] };
  const agenda = upcomingRoutines({ "gym-week": block }, {}, [], now);
  assert.deepEqual(agenda.map((item) => new Date(item.start).toISOString().slice(0, 10)), ["2026-12-09", "2026-12-11", "2026-12-14"]);
  const distant = upcomingRoutines({ "gym-week": { ...block, date: "2027-01-02" } }, {}, [], now);
  assert.equal(new Date(distant[0].start).toISOString(), "2027-01-04T11:00:00.000Z");
  assert.equal(cleanRoutineOp({ type: "block", id: "test-gym", block: { ...block, weekdays: [7] } }), null);
  assert.equal(cleanRoutineOp({ type: "block", id: "test-gym", block: { ...block, weekdays: [] } }), null);
});

test("routine calendar dates before year 100 survive the wall-clock conversion", () => {
  const start = Date.parse("0042-02-01T00:00:00Z"), end = Date.parse("0042-02-02T00:00:00Z");
  const block = { title: "Example", date: "0042-02-01", time: "11:00", minutes: 60, repeat: "once", tz: "UTC" } as const;
  const [item] = routineOccurrences({ "early-date": block }, {}, [], start, end);
  assert.equal(new Date(item.start).toISOString(), "0042-02-01T11:00:00.000Z");
});

test("workout warnings compare completed training days at the same point in the week", () => {
  const days = ["2026-11-30", "2026-12-02", "2026-12-04", "2026-12-07", "2026-12-09", "2026-12-11", "2026-12-14", "2026-12-16", "2026-12-16"];
  assert.deepEqual(workoutRoutineNotices(days, "2026-12-17"), []);
  const notice = workoutRoutineNotices(days, "2026-12-19")[0];
  assert.equal(notice.title, "2 workout days logged this week");
  assert.equal(notice.detail, "You usually log 3 by this point in the week.");
  assert.equal(workoutRoutineNotices(days, "2026-12-21")[0].id, notice.id);
  assert.deepEqual(workoutRoutineNotices([...days, "2026-12-18"], "2026-12-19"), []);
  assert.deepEqual(workoutRoutineNotices(days.filter((day) => day !== "2026-12-07" && day !== "2026-12-09"), "2026-12-19"), []);

  const workout = { date: "2026-12-08", endedAt: "2026-12-08T07:30:00Z", exercises: [{ sets: [{ done: true, warm: false }] }] } as FitWorkout;
  assert.equal(loggedWorkoutDay(workout, now), "2026-12-08");
  assert.equal(loggedWorkoutDay({ ...workout, endedAt: null }, now), null);
  assert.equal(loggedWorkoutDay({ ...workout, stateAt: "2026-12-08T07:45:00Z" }, now), null);
  assert.equal(loggedWorkoutDay({ ...workout, exercises: [] }, now), null);
});

test("validates bridge edits and merges independent routine edits on separate devices", () => {
  const newBlock = { title: "Gym", date: "2026-12-08", time: "11:00", minutes: 60, repeat: "daily", tz: "UTC" } as const;
  assert.ok(cleanRoutineOp({ type: "block", id: "test-gym", block: newBlock }));
  assert.equal(cleanRoutineOp({ type: "block", id: "test-gym", block: { ...newBlock, date: "2026-02-30" } }), null);
  const locally = { routineLessons: { "t:tutor two": "Russian" } };
  const remotely = { routineLessons: { "t:tutor one": "Psychology" } };
  const merged = mergeSettings(locally as never, remotely as never, new Set(["routineLessons"]), { routineLessons: {} });
  assert.deepEqual(merged.routineLessons, { ...remotely.routineLessons, ...locally.routineLessons });
});
