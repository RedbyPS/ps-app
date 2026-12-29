import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { editDeadlineDate } from "../src/core/clientwork.ts";
import { cleanDeadline } from "../src/core/clientsop.ts";
import { mergeStale } from "../src/core/keepedits.ts";
import { nlEditDue } from "../src/core/nldates.ts";
import { bundle, fakeBrowser } from "./fakevault-bundle.ts";

const original = { date: "2026-12-10", time: "15:30", title: "Submit files" };
const picked = "2026-12-12";
const todo = {
  id: "fictional-task", kind: "todo", ws: null, author: null, updatedAt: null,
  data: { title: "Submit files", type: "once", done: false, order: 4, p1: true, est: 25, due: "2026-12-07", doOn: "2026-12-08", deadline: original },
};

test("Deadline handles adding, changing and clearing dates with the same shape as CRM", () => {
  assert.deepEqual(editDeadlineDate(picked), { date: picked });
  assert.deepEqual(editDeadlineDate(picked, original), { ...original, date: picked });
  assert.equal(editDeadlineDate("", original), null);
  assert.equal(editDeadlineDate("", null), undefined);
  assert.equal(editDeadlineDate(undefined, original), undefined);
  assert.equal(editDeadlineDate(original.date, original), undefined);
  assert.equal(editDeadlineDate("next Friday", original), undefined);
  assert.deepEqual(editDeadlineDate(picked, { ...original, eventId: "fictional-call", gone: true }), { date: picked });
});

test("the Mac bridge uses the existing deadline validator for saves and guarded Undo", () => {
  const src = readFileSync(new URL("../src/master.ts", import.meta.url), "utf8");
  assert.match(src, /const deadline = cleanDeadline\(p\?\.deadline\);\s*if \(deadline !== undefined\) o\.deadline = deadline;/);
  assert.match(src, /updateTodo\(m\.id, cleanPatch\(m\.patch\), m\.onlyIf && cleanPatch\(m\.onlyIf\)\)/);
  assert.deepEqual(cleanDeadline(JSON.parse(JSON.stringify(original))), original);
  assert.equal(cleanDeadline(null), null);
  assert.equal(cleanDeadline({ date: "next week", eventId: "irrelevant" }), undefined);
});

test("typed scheduling leaves a saved deadline alone, including an untouched concurrent change", () => {
  const base = todo.data;
  const typedDate = nlEditDue({ due: "2026-12-09" }, base.due);
  const remote = { ...base, deadline: { date: picked }, p1: false };
  const local = { ...base, due: typedDate };
  assert.equal(editDeadlineDate(undefined, remote.deadline), undefined);
  assert.deepEqual(mergeStale(base, local, remote), { ...remote, due: typedDate });
  assert.deepEqual(mergeStale(base, { ...base, deadline: { ...original, date: picked } }, { ...base, due: typedDate, p1: false }),
    { ...base, deadline: { ...original, date: picked }, due: typedDate, p1: false });
});

test("the task writer keeps priority, estimate and both schedule fields through save, clear and guarded Undo", async () => {
  fakeBrowser();
  const M = await bundle(["export { updateTodo } from ROOT/src/core/actions.ts;"]);
  M.V.load([todo]);
  const saved = () => M.V.F.snap.docs.get(todo.id).data;
  const deadline = cleanDeadline(editDeadlineDate(picked, original));
  await M.updateTodo(todo.id, { deadline });
  assert.deepEqual(saved(), { ...todo.data, deadline });
  await M.updateTodo(todo.id, { deadline: null });
  assert.deepEqual(saved(), { ...todo.data, deadline: null });
  await M.updateTodo(todo.id, { due: "2026-12-09", est: 30, p1: false });
  await M.updateTodo(todo.id, { deadline }, { deadline: null });
  assert.deepEqual(saved(), { ...todo.data, deadline, due: "2026-12-09", est: 30, p1: false });
  await M.updateTodo(todo.id, { deadline: { date: "2026-12-11" } });
  await M.updateTodo(todo.id, { deadline: original }, { deadline });
  assert.deepEqual(saved().deadline, { date: "2026-12-11" });
});

test("both standard editors show the saved deadline, offer Clear and save the field only if picked", () => {
  for (const [file, editor, task] of [["TaskMap", "ListTaskEditor", "t"], ["Todo", "BasicEditor", "d.data"]]) {
    const src = readFileSync(new URL(`../src/views/${file}.tsx`, import.meta.url), "utf8");
    const view = src.slice(src.indexOf(`function ${editor}(`));
    assert.ok(view.includes(`const deadlineDate = pickedDeadline ?? ${task}.deadline?.date ?? "";`));
    assert.ok(view.includes(`const deadline = editDeadlineDate(pickedDeadline, ${task}.deadline);`));
    assert.match(view, /if \(deadline !== undefined\) patch\.deadline = deadline;/);
    assert.match(view, /<input type="date"[^\n]+value=\{deadlineDate\}/);
    assert.match(view, /onClick=\{\(\) => setDeadline\(""\)\}>Clear deadline/);
  }
});
