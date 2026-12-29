// While a workout is open in front in the new Gym (gos/master/GymLive.tsx), the island keeps out of it: the Gym's own notes are one
// quiet place under the exercise's name, and other notes wait while a set is being logged. Nothing here is ever on without the new
// Gym (gos/master/on.ts MASTER_GYM), and with the Gym closed or small everything is as before. No React and no vault, so it is tested.
import type { FitMoment, FitMomentKind } from "../core/fitisland.ts";

/** Said inside the Gym. The scan's own moments are not: the scan screen says them itself. */
const SAID: FitMomentKind[] = ["better", "same", "nudge", "added"];
/** A set is being logged until this long after the last touch on its numbers. */
export const TOUCH_MS = 8_000;
/** Another note never waits longer than this: it would be old news (core/island.ts ISLAND_FRESH_MS is 3 minutes). */
export const HOLD_MS = 90_000;

let front = false, asking = false, touched = -Infinity, since = 0;
const subs = new Set<() => void>();
const tell = () => subs.forEach((f) => f());
export const onGymQuiet = (f: () => void) => { subs.add(f); return () => { subs.delete(f); }; };

/** The workout is on the screen (true), or closed or small (false). */
export function gymFront(on: boolean) { if (front === on) return; front = on; if (!on) { asking = false; touched = -Infinity; since = 0; } tell(); }
export const gymIsFront = () => front;
/** The keypad, a note on a set or the "how hard" question is open. */
export function gymAsking(on: boolean) { if (asking === on) return; asking = on; tell(); }
/** He touched the numbers or the buttons of the set in hand. */
export function gymTouched(now = Date.now()) { touched = now; tell(); }

/** In the middle of logging a set: other notes wait. */
export function gymHolds(now = Date.now()): boolean {
  if (!front || !(asking || now - touched < TOUCH_MS)) { since = 0; return false; }
  if (!since) since = now;
  return now - since < HOLD_MS;
}
/** When to look again by itself, or null. */
export const gymHoldEnds = (now = Date.now()): number | null => (gymHolds(now) ? (asking ? since + HOLD_MS : Math.min(touched + TOUCH_MS, since + HOLD_MS)) : null);

/** What the island gets of a Gym moment, and what the Gym says itself. */
export const forIsland = (m: FitMoment | null): FitMoment | null => (front ? null : m);
export const forGym = (m: FitMoment | null, now = Date.now()): FitMoment | null => (front && m && now < m.until && SAID.includes(m.kind) ? m : null);
