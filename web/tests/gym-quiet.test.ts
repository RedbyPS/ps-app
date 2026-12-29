// The island keeps out of a workout that is open in the new Gym (src/fitness/gymquiet.ts).
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import * as q from "../src/fitness/gymquiet.ts";
import type { FitMoment, FitMomentKind } from "../src/core/fitisland.ts";
const T = 1_000_000, m = (kind: FitMomentKind): FitMoment => ({ id: "x", kind, at: T, until: T + 5000, title: "t", sub: "s", fig: null, sound: true });
test("Gym closed or small: everything is as before", () => {
  q.gymFront(false); q.gymTouched(T);
  assert.equal(q.gymHolds(T), false); assert.equal(q.gymHoldEnds(T), null);
  for (const k of ["same", "scanning"] as const) { const x = m(k); assert.equal(q.forIsland(x), x); assert.equal(q.forGym(x, T), null); }
});
test("Gym in front: its notes are said in the Gym, not on the island", () => {
  q.gymFront(true);
  for (const k of ["same", "better", "nudge", "added"] as const) { const x = m(k); assert.equal(q.forIsland(x), null); assert.equal(q.forGym(x, T), x); assert.equal(q.forGym(x, T + 5000), null, "gone after its time"); }
  for (const k of ["scanning", "found", "notfound"] as const) { assert.equal(q.forIsland(m(k)), null); assert.equal(q.forGym(m(k), T), null, "the scan screen says it"); }
});
test("other notes wait while he is at the numbers, then come", () => {
  q.gymFront(false); q.gymFront(true); assert.equal(q.gymHolds(T), false, "just looking at it holds nothing");
  q.gymTouched(T); assert.ok(q.gymHolds(T)); assert.equal(q.gymHoldEnds(T), T + q.TOUCH_MS); assert.equal(q.gymHolds(T + q.TOUCH_MS), false);
});
test("the keypad or the question holds them too, but never for good", () => {
  q.gymFront(false); q.gymFront(true); q.gymAsking(true);
  assert.ok(q.gymHolds(T)); assert.ok(q.gymHolds(T + q.HOLD_MS - 1)); assert.equal(q.gymHolds(T + q.HOLD_MS), false);
  q.gymAsking(false); assert.equal(q.gymHolds(T + q.HOLD_MS + 1), false);
});
test("making the Gym small lets them go at once", () => { q.gymAsking(true); q.gymHolds(T); q.gymFront(false); assert.equal(q.gymHolds(T), false); });
test("only the new Gym ever says it is in front", () => {
  const rd = (p: string) => readFileSync(new URL(`../src/${p}`, import.meta.url), "utf8");
  assert.match(rd("gos/master/GymLive.tsx"), /gymFront\(front\)/); for (const p of ["fitness/Gym.tsx", "fitness/FitnessApp.tsx", "fitness/live.ts", "island.ts"]) assert.doesNotMatch(rd(p), /gymFront\(/);
});
