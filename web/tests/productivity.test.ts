import assert from "node:assert/strict";
import { test } from "node:test";
import { readFileSync } from "node:fs";
import { mergeSettings } from "../src/core/cardsync.ts";
import type { Settings } from "../src/core/model.ts";
import { choicePatch, legacyPlaced, pieceFeature, pieceShown, PRODUCTIVITY, PRODUCTIVITY_IDS, PRODUCTIVITY_PIECES, PRODUCTIVITY_STAMP, productivityChoice, productivityOn, productivityPieces } from "../src/core/productivity.ts";
import { addPanel, cleanLayout, gallery, onPage, setPiecesOn, SLOTS, type TabLayout } from "../src/core/tablayout.ts";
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

// ---------- PS 1.87: out of sight by default, opt-ins kept, buttons added with Edit ----------
const PIECE_IDS = Object.keys(PRODUCTIVITY_PIECES) as (keyof typeof PRODUCTIVITY_PIECES)[];

test("1.87 fresh install: no choice means every feature is Off and no button is drawn", () => {
  for (const st of [undefined, null, {}, { productivity: {} }, { productivitySet: {} }]) {
    for (const id of PRODUCTIVITY_IDS) { assert.equal(productivityOn(st, id), false); assert.equal(legacyPlaced(st, id), false); }
    for (const id of PIECE_IDS) assert.equal(pieceShown(st, id, ["plantoday.abcd1234", "smartviews.abcd1234"]), false);
  }
});

test("1.87 upgrade from 1.86: an explicit On keeps its button in place, an explicit Off stays Off", () => {
  const on = { productivity: { "plan-today": true, "smart-views": true, "map-blocks": true, "resume-context": true } } as const;
  for (const id of PRODUCTIVITY_IDS) assert.equal(productivityOn(on, id), true);
  for (const id of PIECE_IDS) { assert.equal(legacyPlaced(on, id), true); assert.equal(pieceShown(on, id, []), true); assert.equal(pieceShown(on, id, undefined), true); }
  const off = { productivity: { "plan-today": false, "smart-views": false, "map-blocks": false, "resume-context": false } } as const;
  for (const id of PRODUCTIVITY_IDS) { assert.equal(productivityOn(off, id), false); assert.equal(legacyPlaced(off, id), false); }
  for (const id of PIECE_IDS) assert.equal(pieceShown(off, id, [`${PRODUCTIVITY_PIECES[id]}.abcd1234`]), false);
});

test("1.87 choices carry the stamp, so a new On needs the button added with Edit", () => {
  const before = { productivity: { "plan-today": true, "map-blocks": false } };
  const patch = choicePatch(before, { id: "smart-views", on: true });
  assert.deepEqual(patch.productivity, { "plan-today": true, "map-blocks": false, "smart-views": true });
  assert.deepEqual(patch.productivitySet, { "smart-views": PRODUCTIVITY_STAMP });
  const st = { ...before, ...patch };
  assert.equal(legacyPlaced(st, "plan-today"), true);    // untouched in 1.87: still where it was
  assert.equal(legacyPlaced(st, "smart-views"), false);  // chosen in 1.87
  assert.equal(pieceShown(st, "smart-views", []), false);
  assert.equal(pieceShown(st, "smart-views", ["plantoday.abcd1234"]), false);
  assert.equal(pieceShown(st, "smart-views", ["smartviews.abcd1234"]), true);
  // Off then On again in 1.87: the stamp stays, so the button comes back only through Edit.
  const again = { ...st, ...choicePatch(st, { id: "plan-today", on: false }) };
  assert.equal(pieceShown(again, "plan-today", []), false);
  const back = { ...again, ...choicePatch(again, { id: "plan-today", on: true }) };
  assert.equal(pieceShown(back, "plan-today", []), false);
  assert.equal(pieceShown(back, "plan-today", ["plantoday.k3f9a2b1"]), true);
});

test("the stamp merges per feature across devices, and a save without it keeps it", () => {
  const base = { productivitySet: { "plan-today": PRODUCTIVITY_STAMP } };
  const local = { productivitySet: { "plan-today": PRODUCTIVITY_STAMP, "smart-views": PRODUCTIVITY_STAMP } } as Settings;
  const remote = { productivitySet: { "plan-today": PRODUCTIVITY_STAMP, "map-blocks": PRODUCTIVITY_STAMP } } as Settings;
  assert.deepEqual(mergeSettings(local, remote, new Set(["productivitySet"]), base).productivitySet,
    { "plan-today": PRODUCTIVITY_STAMP, "map-blocks": PRODUCTIVITY_STAMP, "smart-views": PRODUCTIVITY_STAMP });
  // A 1.86 device changes only productivity: the stamps it never read stay as the server has them.
  const old = { productivity: { "plan-today": false } } as Settings;
  const server = { productivity: { "plan-today": true }, productivitySet: { "plan-today": PRODUCTIVITY_STAMP } } as Settings;
  const merged = mergeSettings(old, server, new Set(["productivity"]), { productivity: { "plan-today": true } });
  assert.deepEqual(merged.productivitySet, { "plan-today": PRODUCTIVITY_STAMP });
});

test("Edit mode offers the Plan Today and Smart views pieces only while their feature is On", () => {
  const l: TabLayout = { pos: {}, hidden: [], at: "" };
  const kinds = () => gallery(l, "main", false, true).map((g) => g.kind);
  setPiecesOn([]);
  assert.ok(!kinds().includes("plantoday") && !kinds().includes("smartviews"));
  setPiecesOn(["plantoday"]);
  assert.ok(kinds().includes("plantoday") && !kinds().includes("smartviews"));
  setPiecesOn(["plantoday", "smartviews"]);
  assert.ok(kinds().includes("plantoday") && kinds().includes("smartviews"));
  // Never on the page by themselves: no original is placed, only a copy added from the gallery.
  assert.deepEqual(onPage(l, "main", false).filter((id) => id.startsWith("plantoday") || id.startsWith("smartviews")), []);
  const added = addPanel(l, "plantoday", "main", "t", undefined, () => 0.5);
  assert.ok(added.id?.startsWith("plantoday."));
  assert.ok(onPage(added.layout, "main", false).includes(added.id!));
  // Switched Off later: the copy stays in the record (cleanLayout keeps it) but is no longer listed for the page.
  setPiecesOn([]);
  assert.ok(cleanLayout(added.layout).extra?.includes(added.id!));
  assert.ok(!onPage(added.layout, "main", false).includes(added.id!));
  for (const s of SLOTS.filter((x) => x.feature)) { assert.equal(s.optIn, true); assert.ok(pieceFeature(s.id)); }
});

test("each feature has a short plain explainer: what, how, one example, and no dashes", () => {
  for (const id of PRODUCTIVITY_IDS) {
    const f = PRODUCTIVITY[id];
    for (const text of [f.name, f.summary, f.what, f.how, f.example, f.off]) {
      assert.ok(text.length > 0);
      assert.doesNotMatch(text, /[\u2013\u2014]| - /, `${id}: ${text}`);
    }
    assert.match(f.example, /^For example, /);
  }
});

test("Edit mode sets its own gate from Settings, so the page cards never wait for the Tab list", () => {
  assert.deepEqual(productivityPieces(undefined), []);
  assert.deepEqual(productivityPieces({ productivity: { "plan-today": false, "smart-views": false } }), []);
  assert.deepEqual(productivityPieces({ productivity: { "plan-today": true } }), ["plantoday"]);
  assert.deepEqual(productivityPieces({ productivity: { "plan-today": true, "smart-views": true, "map-blocks": true } }).sort(), ["plantoday", "smartviews"]);
  const src = readFileSync(new URL("../src/views/EditMode.tsx", import.meta.url), "utf8");
  assert.match(src, /setPiecesOn\(productivityPieces\(st\)\)/);
  // The page cards and the gallery both list through onPage / gallery, which apply the gate (slotOk, pieceOn).
  assert.match(src, /const ids = onPage\(layout, id, red, pages\)/);
  assert.match(src, /const list = gallery\(layout, page, red, PS, pages\)/);
});
