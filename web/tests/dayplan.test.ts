import assert from "node:assert/strict";
import { deferPlanTask, orderedPlanTasks, planFacts } from "../src/core/dayplan.ts";
import { workWindow } from "../src/core/timeest.ts";
import type { CalendarSnap, Doc, Settings, Todo } from "../src/core/model.ts";

const day = "2026-12-08";
const task = (id: string, data: Partial<Todo> = {}): Doc<Todo> => ({
  id, kind: "todo", ws: null, updatedAt: null, author: "fixture", data: { title: id, order: 0, done: false, type: "once", ...data },
});
const group = task("Group", { est: 180 }), daily = task("Daily", { type: "daily" }), top = task("Top", { est: 120 });
const tasks = orderedPlanTasks({ prio: [task("Tomorrow", { due: "2026-12-09" }), task("Done", { done: true })],
  daily: [daily], p1: [top], ranked: [], groups: new Map([["sample", [group]]]) }, ["g:sample", "daily", "p1", "prio"], day);
assert.deepEqual(tasks.map(d => d.id), ["Group", "Daily", "Top"]);
const st: Partial<Settings> = { timeEst: { from: "09:00", to: "14:00" },
  routineBlocks: { "test-meal": { title: "Lunch", date: day, time: "11:30", minutes: 90, repeat: "once", tz: "UTC" } } };
const event = { id: "sample", title: "Call", start: day + "T11:00Z", end: day + "T12:00Z", allDay: false, attendees: [] };
const cal: CalendarSnap = { account: "fixture", from: day + "T00:00Z", to: day + "T23:59Z", at: day + "T09:59Z",
  events: [event, { ...event, id: "ignored", status: "cancelled", end: day + "T14:00Z" }] };
const facts = planFacts(tasks, st, [cal, cal], "UTC", Date.parse(day + "T10:00Z"), id => id === "Group" ? 15 : 0);
assert.deepEqual([facts.planned, facts.free, facts.blocked, facts.missing], [285, 120, 120, 1]);
const taskSlot = { ...st.routineBlocks!["test-meal"], kind: "task" as const, taskId: group.id, time: "10:30", minutes: 60 };
const reserved = { ...st, routineBlocks: { ...st.routineBlocks, "test-slot": taskSlot } };
const clock = Date.parse(day + "T10:00Z");
const off = planFacts(tasks, reserved, [cal], "UTC", clock, () => 0);
const on = planFacts(tasks, { ...reserved, productivity: { "map-blocks": true } }, [cal], "UTC", clock, () => 0);
assert.deepEqual([off.free, off.scheduled, on.free, on.scheduled], [120, 0, 90, 30]);
assert.equal(planFacts([], st, [], "UTC", Date.parse(day + "T14:01Z"), () => 0).free, 0);
const dst = workWindow(Date.parse("2026-03-08T06:00Z"), { from: "22:00", to: "06:00" }, "America/New_York");
assert.equal((dst.e - dst.s) / 3600000, 7);
assert.deepEqual(deferPlanTask(group.data, "2026-12-09", "2026-12-09"), { due: "2026-12-09" });
const client = { ...group.data, doOn: day, deadline: { date: "2026-12-11", eventId: "call" } };
assert.deepEqual(deferPlanTask(client, "2026-12-10", "2026-12-09"), { doOn: "2026-12-10" });
for (const date of [day, "2026-12-12", "2026-02-31"]) assert.equal(deferPlanTask(client, date, "2026-12-09"), null);
assert.equal(deferPlanTask(daily.data, "2026-12-10", "2026-12-09"), null);
console.log("Day planning passed: saved order, missing estimates, busy-time union, running time, DST and explicit deferrals.");
