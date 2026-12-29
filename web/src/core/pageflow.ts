// Moving from page to page, the new way (24 Dec 2026, the developer: "make it much, much smoother. Very fancy animations to switch between
// them that are very smooth, quick, efficient"). V1.58 (core/pageswipe.ts) moved the right things, but it did the heavy work at
// the two worst moments: it built the next page in the frame the fingers began, and it drew the whole list again in the frame
// the page landed. Here the pages beside the one showing are built while nothing moves, so a move only sets transform and
// opacity, and once the fingers lift the rest is one animation the browser plays by itself.
// This file is the numbers only (no DOM): how each part of a page sits at each moment, the glide home, and where the list ends up
// scrolled. The drawing is views/pageflow.ts.
//
// `d` is how far a page is from the middle, in pages: 0 showing, 1 one page to the right, -1 one to the left.
// `k` is a part's place in the wave, -1 (goes first) to 1 (goes last).

import { PAGE_FLICK, settleIndex } from "./lists.ts";

/** The ways it can feel. "today" is V1.58, untouched. */
export type PageWay = "today" | "wave" | "depth" | "turn";
export const PAGE_WAYS: readonly PageWay[] = ["today", "wave", "depth", "turn"];
export const isPageWay = (v: unknown): v is PageWay => PAGE_WAYS.includes(v as PageWay);

/** From letting go to standing still, at most. */
export const HOME_MS = 300;
/** Reduce Motion: nothing travels, one page fades into the other. */
export const CALM_MS = 180;
/** The first pixels: a sideways move counts from here on (V1.58 waited for ten). Up to SURE_PX it can still turn into a scroll. */
export const FIRST_PX = 2;
export const SURE_PX = 10;
/** How much a part's place in the wave changes its speed at the start of the move. */
export const WAVE = 0.34;

const clamp = (x: number, a: number, b: number) => (x < a ? a : x > b ? b : x);
export function soft(a: number, b: number, x: number): number { const t = clamp((x - a) / (b - a), 0, 1); return t * t * (3 - 2 * t); }

/** One part at one moment: moved x (px), its size s, turned r (degrees) and set back z (px), how much of it shows o. */
export type Pose = { x: number; s: number; r: number; z: number; o: number };
/** The wave: every part starts at once (so nothing lags behind the fingers) and all arrive together; in between the first ones are ahead. */
export const waved = (u: number, k: number) => clamp(u * (1 - k * WAVE * (1 - u)), 0, 1);

/** The two kinds of part. The tasks slide in their own column, one to one with the fingers (col: its width). The panels round them never cross
 *  the tasks: they leave near their own place and the next page's arrive near theirs, one after the other (the wave).
 *  leaving: this is the page the move began on. open: the column has no sheet of its own (the old design), so the tasks fade at its edges. */
export type Room = { wide: number; col: number; open: boolean };
export function pose(way: PageWay, list: boolean, d: number, room: Room, k = 0, leaving = false): Pose {
  const u0 = Math.min(1, Math.abs(d)), side = Math.sign(d);
  if (list) {
    const o = room.open ? 1 - soft(0.42, 0.94, u0) : 1;
    // In front of each other: the page on the right slides over, the one on the left sinks back and dims.
    if (way === "depth") return side > 0 ? { x: room.col * u0, s: 1, r: 0, z: 0, o: Math.min(o, 1 - soft(0.86, 1, u0)) } : { x: -room.col * 0.2 * u0, s: 1 - 0.13 * u0, r: 0, z: 0, o: 1 - soft(0.05, 0.62, u0) };
    // Round a corner: the two pages are two sides of a box that turns.
    if (way === "turn") { const a = side * u0 * 78, R = room.col * 0.5 / Math.tan(39 * Math.PI / 180), q = a * Math.PI / 180; return { x: R * Math.sin(q), s: 1, r: a, z: R * (Math.cos(q) - 1), o: 1 - soft(0.5, 0.95, u0) }; }
    return { x: side * room.col * u0, s: 1, r: 0, z: 0, o };
  }
  const u = side ? waved(u0, leaving ? k : -k) : 0;   // the ones that leave first are ahead; of the next page the same ones are home first
  const o = leaving ? 1 - soft(0, 0.5, u) : 1 - soft(0.12, 0.68, u);
  if (way === "depth") return { x: side * room.wide * 0.03 * u, s: leaving ? 1 - 0.2 * u : 1 + 0.16 * u, r: 0, z: 0, o };
  // Each panel turns over like a board: the one that leaves is gone on its edge, and there the next one's begins.
  if (way === "turn") return { x: 0, s: 1 - 0.08 * Math.min(1, u * 2), r: side * Math.min(88, 176 * u), z: 0, o: 1 - soft(0.4, 0.52, u) };
  return { x: side * room.wide * 0.17 * u, s: 1, r: 0, z: 0, o };
}
/** Reduce Motion: how much of a page shows while the fingers move (it only dims a little), and in the fade after. */
export const calmFade = (d: number) => 1 - 0.4 * Math.min(1, Math.abs(d));

/** The light that goes along between the two pages: where it is (px, its middle) and how strong. p: the move so far, 0 to 1. */
export function light(p: number, wide: number, dir: number): { x: number; o: number } {
  const u = clamp(Math.abs(p), 0, 1);
  return { x: wide * (dir > 0 ? 1.06 - 1.12 * u : 1.12 * u - 0.06), o: Math.sin(Math.PI * u) };
}

/** A part's place in the wave from where its middle is on the screen: the side the pages move towards goes first, and
 *  what is higher up goes a touch before what is under it. dir: 1 the next page comes (from the right), -1 the one before. */
export function placeInWave(cx: number, cy: number, wide: number, high: number, dir: number): number {
  const across = clamp(cx / (wide || 1), 0, 1), down = clamp(cy / (high || 1), 0, 1);
  return clamp((dir > 0 ? across : 1 - across) * 1.5 - 0.75 + (down - 0.5) * 0.5, -1, 1);
}

// ---------- letting go ----------
/** The page a let go lands on: V1.58's rule (past a third, or a flick), and a flick back always goes back, however far the page had come. */
export function goesTo(from: number, count: number, x: number, v: number, span: number): number {
  if (Math.abs(v) > PAGE_FLICK && Math.sign(v) !== Math.sign(x) && x !== 0) return from;
  return settleIndex(from, count, x, v, span);
}
/** How long the rest of the way takes: never more than HOME_MS, less when there is little left. */
export const homeMs = (left: number, span: number) => Math.round(clamp(150 + 260 * Math.abs(left) / (span || 1), 170, HOME_MS));
/** Where the pages are t ms after letting go: a spring without a bounce that starts with the fingers' own speed and stands still at `ms`.
 *  x0 where they were (px), v0 their speed (px per ms), to where they go. */
export function glideAt(t: number, x0: number, v0: number, to: number, ms: number): number {
  if (t <= 0) return x0;
  if (t >= ms) return to;
  const w = 8.2 / ms, a = x0 - to;
  // Never past its place: the speed that would overshoot is as much as it takes.
  const v = a > 0 ? Math.max(v0, -a * w) : a < 0 ? Math.min(v0, -a * w) : 0;
  const free = (a + (v + w * a) * t) * Math.exp(-w * t), rest = (a + (v + w * a) * ms) * Math.exp(-w * ms);
  return to + free - rest * soft(0, 1, t / ms);
}
/** Its speed there (px per ms), for a glide caught by the fingers. */
export const glideV = (t: number, x0: number, v0: number, to: number, ms: number) => (glideAt(t + 1, x0, v0, to, ms) - glideAt(t, x0, v0, to, ms));

// ---------- the list's own scroll place ----------
/** Where the list is scrolled once the next page is there. What stands above the lists (the day's top) stays where it is as long as it is
 *  on the screen; scrolled past it, the new page starts at its own top. now: scrolled so far; top: where the lists begin in the
 *  scrolled content; room: how far the new page can be scrolled. */
export function landScroll(now: number, top: number, room: number): number { return Math.max(0, Math.min(now, Math.max(0, top - 24), Math.max(0, room))); }
