import assert from "node:assert/strict";
import { editViews, savedViews, viewMatches, taskViewWritable } from "../src/core/smartviews.ts";
import { changedSettings, mergeSettings } from "../src/core/cardsync.ts";
import { DEFAULT_SETTINGS, type Todo } from "../src/core/model.ts";

const day = "2026-12-08", filter = { short: true, priority: true, upcoming: true, client: "client-a" } as const;
const task: Todo = { title: "Fixture", type: "once", done: false, order: 0, p1: true, clientId: "client-a", est: 30, deadline: { date: "2026-12-14" } };
const before = structuredClone(task);
assert.equal(viewMatches(task, filter, day), true);
for (const mismatch of [{ est: null }, { est: 31 }, { p1: false }, { clientId: null }, { done: true }, { aiInbox: true },
  { clearedAt: day }, { deadline: { date: "2026-12-15" } }, { deadline: { date: "2026-12-07" } }]) {
  assert.equal(viewMatches({ ...task, ...mismatch }, filter, day), false);
}
assert.deepEqual(task, before);
const first = { id: "first", name: "Quick client work", filter }, second = { id: "second", name: "Open tasks", filter: {} };
const base = { ...DEFAULT_SETTINGS, ...editViews(undefined, { op: "pin", view: first }) };
const local = { ...base, ...editViews(base, { op: "rename", id: first.id, name: "Morning" }) };
const remote = { ...base, ...editViews(base, { op: "pin", view: second }) };
const joined = mergeSettings(local, remote, changedSettings(base, local));
assert.deepEqual(savedViews(joined).map(v => v.name), ["Morning", "Open tasks"]);
const unpinned = { ...base, ...editViews(base, { op: "remove", id: first.id }) };
assert.deepEqual(savedViews(mergeSettings(unpinned, remote, changedSettings(base, unpinned))), [second]);
assert.equal(editViews(base, { op: "rename", id: "unknown", name: "Lost" }), null);
assert.equal(editViews(base, { op: "pin", view: first }), null);
assert.deepEqual(savedViews({}), []);
const owner = { status: "unlocked", role: "owner", userId: "owner-a" } as const;
for (const feature of ["plan-today", "smart-views"] as const) {
  const enabled = { productivity: { [feature]: true } };
  assert.equal(taskViewWritable(owner, {}, owner.userId, feature), false);
  assert.equal(taskViewWritable(owner, { productivity: { [feature]: false } }, owner.userId, feature), false);
  assert.equal(taskViewWritable(owner, enabled, owner.userId, feature), true);
  assert.equal(taskViewWritable(owner, enabled, "owner-b", feature), false);
  assert.equal(taskViewWritable({ ...owner, status: "locked" }, enabled, owner.userId, feature), false);
  assert.equal(taskViewWritable({ ...owner, userId: "ps-overlay" }, enabled, "ps-overlay", feature), false);
}
console.log("Smart views passed: combined filters, exact date and estimate boundaries, pin edits and cross-device merges.");
