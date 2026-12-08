import assert from "node:assert/strict";
import { test } from "node:test";
import type { CalEvent, CalendarSnap } from "../src/core/model.ts";
import { cleanRoutineOp, mapAvailability, mapCalendarEvents, mapColumns, mapFormCopy, mapOccurrences, type RoutineBlock, type RoutineOccurrence } from "../src/core/routines.ts";

const day = "2026-12-08";
const eventBlock: RoutineBlock = { kind: "event", title: "Design review", date: day, time: "10:00", minutes: 45, repeat: "once", tz: "UTC" };
const start = Date.parse(day + "T10:00:00Z"), minute = 60_000, end = start + 45 * minute;
const event: CalEvent = { id: "remote-copy", title: eventBlock.title, start: new Date(start).toISOString(), end: new Date(end).toISOString(), allDay: false, attendees: [] };
const calendar = (...events: CalEvent[]): CalendarSnap => ({ account: "fixture", at: day, from: day, to: "2026-12-10", events });
const id = "fixture-block";
const blockOp = (block: unknown) => cleanRoutineOp({ type: "block", id, block });

test("task time persists the link and duration without task scheduling or Google fields", () => {
  const task = { ...eventBlock, kind: "task", taskId: "example-task" };
  assert.deepEqual(blockOp({ ...task, due: day, doOn: day, google: {}, notes: "private" }), { type: "block", id, block: task });
  assert.equal(blockOp({ ...task, repeat: "daily" }), null);
  assert.equal(blockOp({ ...task, taskId: "" }), null);
  assert.deepEqual(blockOp(eventBlock), { type: "block", id, block: eventBlock });
});

test("Google copies coalesce by returned ID and confirmation forms consume only one exact match", () => {
  const google = { start, end, title: event.title };
  const another = { ...event, id: "different" };
  const withCopy = (eventId?: string) => ({ [id]: { ...eventBlock, google: { ...google, eventId } } });
  const snapshot = calendar(event, another);
  assert.equal(mapCalendarEvents({ [id]: eventBlock }, [snapshot]).length, 2);
  assert.deepEqual(mapCalendarEvents(withCopy(event.id), [snapshot, snapshot]), [another]);
  const rescheduled = { ...event, start: new Date(end).toISOString(), end: new Date(end + 45 * minute).toISOString() };
  assert.deepEqual(mapCalendarEvents(withCopy(event.id), [calendar(rescheduled)]), [rescheduled], "Google's changed busy time is still visible");
  const form = { [id]: { ...eventBlock, google: mapFormCopy(google, [calendar(another)]) } };
  assert.deepEqual(mapCalendarEvents(form, [calendar(another)]), [another], "an unsubmitted form leaves existing conflicts visible");
  assert.deepEqual(mapCalendarEvents(form, [calendar(another, event)]), [another]);
  assert.deepEqual(mapCalendarEvents(withCopy(), [snapshot, snapshot]), [another]);
  assert.deepEqual(mapOccurrences(withCopy(event.id), {}, [snapshot], start, end, "UTC").map((b) => b.source).sort(), ["block", "calendar"]);
  assert.deepEqual(cleanRoutineOp({ type: "google-copy", id, copy: { ...google, notes: "private" } }), { type: "google-copy", id, copy: google });
  assert.equal(cleanRoutineOp({ type: "google-copy", id, copy: { ...google, end: start } }), null);
});

test("availability respects visible busy time, endpoint adjacency, chained overlaps and midnight", () => {
  const busy = (a: number, b: number): RoutineOccurrence => ({ id: String(a), title: String(a), start: start + a * minute, end: start + b * minute, source: "calendar" });
  const items = [busy(15, 60), busy(75, 90), busy(-90, 0), busy(0, 30)];
  const original = structuredClone(items);
  assert.deepEqual(mapAvailability(start, end, items, start + 1440 * minute), { overlaps: [items[0], items[3]], slot: start + 90 * minute });
  assert.equal(mapAvailability(start, end, items, start + 134 * minute).slot, null);
  assert.deepEqual(items, original);
  const lanes = mapColumns(items);
  assert.deepEqual(lanes.map((b) => [b.column, b.columns]), [[0, 1], [0, 2], [1, 2], [0, 1]]);
  const fullDay = { ...event, allDay: true, start: day, end: "2026-12-09" };
  const visible = mapOccurrences({}, {}, [calendar(fullDay, { ...event, status: "cancelled" })], start, end, "Asia/Dubai");
  assert.equal(visible.length, 1);
  assert.equal(visible[0].end, Date.parse("2026-12-08T20:00:00Z"));
  assert.equal(mapAvailability(start, end, visible, end + 1440 * minute).slot, visible[0].end);
});

test("a named lesson appears once beside ordinary events, including on imported multi-day calendars", () => {
  const sources = [calendar(event, { ...event, id: "lesson", title: "Preply lesson - Example" })];
  assert.deepEqual(mapOccurrences({}, { "t:example": "Spanish" }, sources, start, end, "UTC").map((e) => e.title), ["Design review", "Spanish"]);
  const imported = calendar({ ...event, id: "long", start: day, end: "2026-12-11", allDay: true });
  assert.equal(mapOccurrences({}, {}, [imported], start + 86400_000, end + 86400_000, "UTC").length, 1);
});

test("suggesting a repeated wall time cannot move the block into a busy earlier hour", () => {
  const a = Date.parse("2026-11-01T04:30:00Z");
  const b = Date.parse("2026-11-01T06:30:00Z");
  const busy: RoutineOccurrence[] = [{ id, title: "Night shift", source: "calendar", start: a, end: b }];
  const { slot } = mapAvailability(a, a + 30 * minute, busy, b + 180 * minute, "America/New_York");
  assert.equal(slot, Date.parse("2026-11-01T07:30:00Z"));
});
