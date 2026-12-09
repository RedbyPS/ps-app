import assert from "node:assert/strict";
import test from "node:test";
import type { CalEvent, CalendarSnap, Meeting, Todo } from "../src/core/model.ts";
import { followupTemplate, nextCallPlan, relatedTask } from "../src/core/meetingfollowup.ts";

const now = Date.parse("2026-12-09T09:00:00Z");
const meeting: Meeting = { title: "Project call", date: "2026-12-03T11:00:00Z", participants: ["participant@example.test"], actionItems: [], source: "fireflies" };
const event = (id: string, start: string, end: string, extra: Partial<CalEvent> = {}): CalEvent => ({
  id, title: meeting.title, start, end, allDay: false, attendees: [{ email: "participant@example.test" }, { email: "owner@example.test", self: true }], ...extra,
});
const history = [event("old", "2026-11-26T11:00:00Z", "2026-11-26T11:30:00Z"), event("recent", "2026-12-03T11:00:00Z", "2026-12-03T11:30:00Z")];
const snap = (events: CalEvent[], at = new Date(now).toISOString()): CalendarSnap => ({
  account: "fixture", at, from: "2026-11-14", to: "2027-01-20", events,
});
test("suggests the usual weekly slot and copies actual guests outside the AI request", () => {
  const plan = nextCallPlan(meeting, snap(history), "Europe/London", now);
  assert(plan);
  assert.equal(plan.usual, Date.parse("2026-12-10T11:00:00Z"));
  assert.equal(plan.slots[0].start, plan.usual);
  assert.deepEqual(plan.guests, ["participant@example.test"]);
  const template = new URL(followupTemplate(plan.title, plan.guests, plan.slots[0], "Europe/London"));
  assert.equal(template.hostname, "calendar.google.com");
  assert.equal(template.searchParams.get("action"), "TEMPLATE");
  assert.equal(template.searchParams.get("add"), "participant@example.test");
  assert.equal(template.searchParams.get("dates"), "20261210T110000Z/20261210T113000Z");
});
test("detects an existing call, skips conflicts and refuses stale availability", () => {
  const booked = event("next", "2026-12-10T11:00:00Z", "2026-12-10T11:30:00Z");
  assert.equal(nextCallPlan(meeting, snap([...history, booked]), "UTC", now)?.alreadyBooked?.id, "next");
  const busy = { ...booked, title: "Different call" };
  const plan = nextCallPlan(meeting, snap([...history, busy]), "UTC", now);
  assert(plan?.slots.length);
  assert(!plan.slots.some((slot) => slot.start === Date.parse(booked.start!)));
  assert.equal(nextCallPlan(meeting, snap(history, "2026-12-03T09:00:00Z"), "UTC", now), null);
});
test("matches likely open and recently completed tasks only in the relevant client scope", () => {
  const task: Todo = { title: "Send revised checkout draft", done: true, doneAt: "2026-12-04T12:00:00Z", type: "once", order: 0, clientId: "this-client" };
  const since = Date.parse(meeting.date);
  assert.equal(relatedTask("Send the revised checkout draft", "this-client", [task], since), task);
  assert.equal(relatedTask(task.title, "another-client", [task], since), undefined);
  assert.equal(relatedTask(task.title, "this-client", [{ ...task, doneAt: "2026-11-25T12:00:00Z" }], since), undefined);
});


test("a different client with the same event title cannot supply the recipients or an already-booked match", () => {
  const a = event("alex", "2026-12-03T11:00:00Z", "2026-12-03T11:30:00Z", { attendees: [{ email: "alex@example.test", name: "Alex" }] });
  const b = event("bea", "2026-12-08T11:00:00Z", "2026-12-08T11:30:00Z", { attendees: [{ email: "bea@example.test", name: "Bea" }] });
  const nextB = event("next-bea", "2026-12-10T11:00:00Z", "2026-12-10T11:30:00Z", { attendees: b.attendees });
  const recorded = { ...meeting, participants: ["Alex"] };
  const plan = nextCallPlan(recorded, snap([a, b, nextB]), "UTC", now);
  assert.deepEqual(plan?.guests, ["alex@example.test"]);
  assert.equal(plan?.alreadyBooked, null);
  const noAnchor = nextCallPlan(recorded, snap([b, nextB]), "UTC", now);
  assert.deepEqual(noAnchor?.guests, []);
  assert.equal(noAnchor?.alreadyBooked, null);
});


test("a near but nonoverlapping same-title event is never used as the recording's calendar identity", () => {
  const near = event("bea", "2026-12-03T11:55:00Z", "2026-12-03T12:30:00Z", {
    attendees: [{ email: "bea@example.test", name: "Bea Example" }],
  });
  const later = event("next-bea", "2026-12-10T11:55:00Z", "2026-12-10T12:30:00Z", { attendees: near.attendees });
  const recorded = { ...meeting, participants: ["Alex Example"] };
  const plan = nextCallPlan(recorded, snap([near, later]), "UTC", now);
  assert.deepEqual(plan?.guests, []);
  assert.equal(plan?.alreadyBooked, null);
  const overlapping = { ...near, start: "2026-12-03T10:55:00Z" };
  assert.deepEqual(nextCallPlan(recorded, snap([overlapping, later]), "UTC", now)?.guests, []);
});


test("common hosts or teammates never substitute for an unverified guest", () => {
  const host = { email: "host@example.test", name: "Host", self: true };
  const teammate = { email: "team@example.test", name: "Teammate" };
  const bea = { email: "bea@example.test", name: "Bea Example" };
  const sameTime = event("becca", "2026-12-03T11:00:00Z", "2026-12-03T11:30:00Z", { attendees: [host, teammate, bea] });
  const nextWeek = event("next-bea", "2026-12-10T11:00:00Z", "2026-12-10T11:30:00Z", { attendees: [host, teammate, bea] });
  for (const participants of [[host.email], [host.email, "Alex Example"], [host.email, teammate.email], [host.email, teammate.email, "Alex Example"], []]) {
    const plan = nextCallPlan({ ...meeting, participants }, snap([sameTime, nextWeek]), "UTC", now);
    assert.deepEqual(plan?.guests, []);
    assert.equal(plan?.alreadyBooked, null);
  }
  const matched = nextCallPlan({ ...meeting, participants: [host.email, teammate.email, "Bea Example"] }, snap([sameTime, nextWeek]), "UTC", now);
  assert.equal(matched?.alreadyBooked?.id, nextWeek.id);
});
