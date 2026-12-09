import assert from "node:assert/strict";
import { test } from "node:test";
import { mergeSettings } from "../src/core/cardsync.ts";
import type { Settings } from "../src/core/model.ts";
import { nextProductivity, pendingProductivity, PRODUCTIVITY_IDS, productivityChoice, productivityOn } from "../src/core/productivity.ts";
import { routineBlockPatch, routineEditAllowed, visibleRoutineBlocks, type RoutineBlock } from "../src/core/routines.ts";
import { rowsOf } from "../src/core/settingsindex.ts";

test("all four features require their own explicit opt-in and have permanent Settings entries", () => {
  for (const id of PRODUCTIVITY_IDS) {
    assert.equal(productivityOn(undefined, id), false);
    assert.equal(productivityOn({ productivity: { [id]: false } }, id), false);
    assert.equal(productivityOn({ productivity: { [id]: true } }, id), true);
    assert.equal(PRODUCTIVITY_IDS.filter((other) => productivityOn({ productivity: { [id]: true } }, other)).length, 1);
    assert.deepEqual(productivityChoice({ id, on: false }), { id, on: false });
  }
  assert.equal(productivityChoice({ id: "__proto__", on: true }), null);
  assert.equal(productivityChoice({ id: "map-blocks", on: "true" }), null);
  for (const where of ["mac", "web", "phone"] as const) {
    assert.deepEqual(rowsOf("productivity", { where, red: false }).main.map((e) => e.id), PRODUCTIVITY_IDS);
  }
});

test("an independent choice survives a stale save from another device", () => {
  const before = { "plan-today": true } as const;
  const local = { productivity: { ...before, "smart-views": true } } as Settings;
  const remote = { productivity: { "plan-today": false, "map-blocks": true } } as Settings;
  assert.deepEqual(mergeSettings(local, remote, new Set(["productivity"]), { productivity: before }).productivity,
    { "plan-today": false, "map-blocks": true, "smart-views": true });
});

test("feature previews skip saved decisions and cycle after the last preview", () => {
  const pending = pendingProductivity({ productivity: { "plan-today": true, "resume-context": false } });
  assert.deepEqual(pending, ["map-blocks", "smart-views"]);
  assert.equal(nextProductivity(pending, null), "map-blocks");
  assert.equal(nextProductivity(pending, "map-blocks"), "smart-views");
  assert.equal(nextProductivity(pending, "smart-views"), "map-blocks");
  assert.equal(nextProductivity([], "smart-views"), null);
});

test("Map Off stops new and stale writes and hides only blocks belonging to the new feature", () => {
  const routine: RoutineBlock = { title: "Gym", date: "2026-12-08", time: "08:00", minutes: 30, repeat: "daily", tz: "UTC" };
  const block: RoutineBlock = { ...routine, repeat: "once", kind: "task", taskId: "task" };
  const event: RoutineBlock = { ...routine, repeat: "once", kind: "event" };
  const st = { routineBlocks: { routine }, mapTimeBlocks: { block, event } };
  assert.deepEqual(visibleRoutineBlocks(st), { routine });
  assert.equal(routineEditAllowed(st, { type: "block", id: "another", block }), false);
  assert.equal(routineEditAllowed(st, { type: "block", id: "event", block: null }), false);
  assert.equal(routineEditAllowed(st, { type: "block", id: "block", block: routine }), false);
  assert.equal(routineEditAllowed(st, { type: "google-copy", id: "event", copy: { title: "Gym", start: 1000, end: 2000 } }), false);
  assert.equal(routineEditAllowed(st, { type: "block", id: "routine", block: null }), true);
  const on = { ...st, productivity: { "map-blocks": true } };
  assert.deepEqual(visibleRoutineBlocks(on), { routine, block, event });
  assert.equal(routineEditAllowed(on, { type: "block", id: "block", block: null }), true);
  assert.deepEqual(routineBlockPatch(on, { type: "block", id: "block", block: null }), { mapTimeBlocks: { event } });
  assert.deepEqual(routineBlockPatch(on, { type: "block", id: "routine", block: null }), { routineBlocks: {} });
  assert.deepEqual(routineBlockPatch({ routineBlocks: { routine } }, { type: "block", id: "block", block }), { mapTimeBlocks: { block } });
});
