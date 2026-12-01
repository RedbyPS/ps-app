import assert from "node:assert/strict";
import { test } from "node:test";
import { isCompleted, resurrectList } from "../src/core/completed.ts";
import { tabLists } from "../src/core/groups.ts";
import type { Doc, Todo } from "../src/core/model.ts";
import { newTaskRank, sortPrio, taskPriority } from "../src/core/prio.ts";
import { planReset } from "../src/core/resetplan.ts";

const task = (id: string, data: Partial<Todo> = {}): Doc<Todo> => ({
  id, kind: "todo", ws: null, author: null, updatedAt: null,
  data: { title: id, type: "once", done: false, order: 0, ...data }
});

test("the default Priority 2 task is placed before Priority 4 independently of Priority 1's order", () => {
  const ranked = [task("urgent", { p1: true, order: 100 }), task("later", { prioGroup: "fixed-4", order: 1 })];
  const rank = newTaskRank({ title: "new task" }, ranked.map(({ id, data }) => ({ id, ...data })));
  assert.ok(rank);
  const created = task("new", rank);
  const sorted = sortPrio([...ranked, created]);
  assert.deepEqual(sorted.map((d) => d.id), ["urgent", "new", "later"]);
  assert.equal(taskPriority(created, sorted), 2);
  assert.equal(taskPriority(ranked[1], sorted), 4);
});

test("scheduled or completed CRM tasks retain their priority in the editor even when absent from the active list", () => {
  const active = [task("first", { prioGroup: "fixed-2" })];
  assert.equal(taskPriority(task("scheduled", { prioGroup: "fixed-4", doOn: "2026-12-05" }), active), 4);
  assert.equal(taskPriority(task("completed", { type: "daily", prioGroup: "fixed-2", done: true }), active), 2);
  assert.equal(taskPriority(task("waiting", { unranked: true }), active), null);
});

test("two ticked Priority 1 CRM repeats leave the main list and come back at the manual End day", () => {
  const completed = ["first", "second"].map((id) => task(id, {
    clientId: "client", projectId: "project", p1: true, type: "daily", done: true, doneAt: "2026-11-28T08:00:00Z"
  }));
  const day = "2026-11-29";
  const end = "2026-11-29T08:00:00Z";
  const now = Date.parse(end);
  assert.equal(tabLists(completed, [], day).p1.length, 0);
  assert.ok(completed.every(({ data }) => isCompleted(data, Date.parse("2026-11-28T00:00:00Z"))));
  assert.equal(resurrectList(completed, { mode: "vanish", show: false, keep: "7d" }, now, "UTC").length, 2);
  assert.equal(planReset(completed, { at: end, tz: "UTC", atMin: 0, auto: true }).puts.length, 0);
  completed[1].data.clearedAt = "2026-11-28T08:10:00Z";
  const reopened = planReset(completed, { at: end, tz: "UTC", atMin: 0 }).puts.map(({ id, data }) => task(id, data));
  assert.equal(reopened.length, 2);
  assert.ok(reopened.every(({ data }) => !data.done && data.doneAt === null && !data.clearedAt));
  assert.equal(tabLists(reopened, [], day).p1.length, 2);
});
