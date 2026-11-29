import assert from "node:assert/strict";
import { test } from "node:test";
import { clientBridgeOps } from "../src/core/clientsop.ts";
import { planReset } from "../src/core/resetplan.ts";
import type { Doc, Todo } from "../src/core/model.ts";

test("manual End day sees both repeating CRM ticks when the first overlay write is still saving", async () => {
  const at = "2026-11-29T08:00:00Z";
  const tasks: Doc<Todo>[] = ["first", "second"].map(id => ({
    id, kind: "todo", ws: null, author: null, updatedAt: null,
    data: { title: id, clientId: "fixture", type: "daily", done: false, order: 0 }
  }));
  let release!: () => void;
  const gate = new Promise<void>((resolve) => { release = resolve; });
  const first = clientBridgeOps.run(async () => {
    await gate;
    Object.assign(tasks[0].data, { done: true, doneAt: at });
  });
  const second = clientBridgeOps.run(async () => { Object.assign(tasks[1].data, { done: true, doneAt: at }); });
  const reset = clientBridgeOps.settled().then(() => planReset(tasks, { at, tz: "UTC", atMin: 0 }));
  assert.ok(tasks.every(task => !task.data.done));
  release();
  const plan = await reset;
  assert.deepEqual(plan.puts.map(row => [row.id, row.data.done]), [["first", false], ["second", false]]);
  await Promise.all([first, second]);
});
