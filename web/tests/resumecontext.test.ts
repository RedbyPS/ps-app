// node --experimental-strip-types tests/resumecontext.test.ts
import assert from "node:assert/strict";
import { resumeSource, resumeContext, resumeEdit } from "../src/core/resumecontext.ts";
import { welcomeIsland } from "../src/core/welcomeback.ts";
import type { Doc, Todo } from "../src/core/model.ts";

const value = { action: "Review the last paragraph", source: "https://example.org/draft" };
const task: Doc<Todo> = { id: "a", ws: null, kind: "todo", updatedAt: null, author: null,
  data: { title: "Draft", order: 0, done: false, type: "once", resumeContext: value } };
const on = { productivity: { "resume-context": true } };
const state = { status: "unlocked", role: "owner", userId: "owner-a", docs: new Map([["a", task]]) };
assert.deepEqual(resumeEdit(state, on, "owner-a", "a", { action: "Continue" }, value)?.context, { action: "Continue" });
assert.equal(resumeEdit(state, on, "owner-a", "a", null, value)?.context, null);
for (const other of [{ status: "locked" }, { role: "client" }, { userId: "owner-b" }, { docs: new Map() }]) {
  assert.equal(resumeEdit({ ...state, ...other }, on, "owner-a", "a", value, null), null);
}
for (const doc of [{ ...task, kind: "settings" }, { ...task, ws: "shared" },
  { ...task, data: { ...task.data, done: true } }, { ...task, data: { ...task.data, clearedAt: "today" } }]) {
  assert.equal(resumeEdit({ ...state, docs: new Map([["a", doc as Doc]]) }, on, "owner-a", "a", value, null), null);
}
assert.equal(resumeEdit(state, on, "ps-overlay", "a", null, value), null);
assert.equal(resumeEdit(state, on, "owner-a", "a", { action: "Overwrite" }, null), null);
assert.equal(resumeEdit(state, on, "owner-a", "a", undefined, value), null);
assert.equal(resumeContext({ action: "x".repeat(161) }), null);
assert.equal(resumeContext({ action: " ", source: value.source }), null);
assert.equal(resumeContext({ action: "one\ntwo" }), null);
for (const source of ["http://example.org", "file:///tmp/a", "javascript:alert(1)", "ps://task", "//example.org", "https:///host",
  "https://who:pass@example.org", "https://@example.org", "https://example.org\\else",
  "https://example.org/\u202etest", "https://example.org/" + "x".repeat(2048)]) {
  assert.equal(resumeSource(source), null);
  assert.equal(resumeEdit(state, on, "owner-a", "a", { action: "Read", source }, value), null);
}
const other = { ...task, id: "b" };
const tasks = (active: string | undefined, priv = false, d = task) =>
  welcomeIsland([d, other], { ...on, workingIds: ["a", "b"] }, priv, active).tasks;
assert.deepEqual(tasks("b").map(t => t.context), [undefined, value]);
assert.deepEqual(tasks(undefined).map(t => t.context), [undefined, undefined]);
assert.ok(tasks("b", true).every(t => t.context === undefined && t.title !== task.data.title));
for (const context of [null, undefined]) {
  assert.equal(tasks("a", false, { ...task, data: { ...task.data, resumeContext: context } })[0].context, undefined);
}
assert.equal(tasks("a", false, { ...task, ws: "shared" })[0].context, undefined);
for (const settings of [{}, { productivity: { "resume-context": false } }]) {
  assert.equal(resumeEdit(state, settings, "owner-a", "a", null, value), null);
  const off = welcomeIsland([task], { ...settings, workingIds: ["a"] }, false, "a");
  assert.equal(off.contextOn, false);
  assert.deepEqual(off.tasks, [{ id: "a", title: "Draft" }]);
  assert.equal(task.data.resumeContext, value);
}
console.log("Resume context fixtures passed");
