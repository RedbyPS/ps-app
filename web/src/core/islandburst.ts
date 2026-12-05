// The Dynamic Island window opening and folding effect, shared by Settings and Activity Monitor.
import type { EditTone } from "./editsounds.ts";
import type { Box } from "./islandclear.ts";

// The Mac sends the visible island relative to the overlay. The page can be zoomed, and the island can
// be partially visible at an edge or absent when Settings is on another display.
export function visibleBurstBox(spot: Box | null, width: number, height: number): BurstBox | null {
  if (!spot || spot.right <= 0 || spot.bottom <= 0 || spot.left >= width || spot.top >= height) return null;
  const w = spot.right - spot.left, h = spot.bottom - spot.top;
  return w >= 20 && h > 8 ? { left: spot.left, top: spot.top, width: w, height: h } : null;
}

export type BurstBox = { left: number; top: number; width: number; height: number };
export type BurstDirection = "in" | "out";
export type Place = { x: number; bottom: number; w: number; h?: number };
/** The box the window starts from (and folds back into): the island's own shape, in the page's points. Bad numbers: null (the
 *  window then grows out of its button). */
export function islandBox(p: unknown): BurstBox | null {
  if (!p || typeof p !== "object") return null;
  const { x, bottom, w, h } = p as Place;
  if (![x, bottom, w].every((n) => typeof n === "number" && Number.isFinite(n)) || w < 20) return null;
  const height = typeof h === "number" && Number.isFinite(h) && h > 8 ? h : 32;
  return { left: x - w / 2, top: bottom - height, width: w, height };
}

/** The burst's keyframes (the developer: "the island stretches into a glowing frame that unfolds into the full window"). Two parts:
 *  first the island's black shape stretches sideways and only a little down (still attached at the top), then it unfolds into the
 *  window with a soft overshoot. `win`: the window's box, `isl`: the island's box. Transform only (plus round corners on the Mac),
 *  sampled along the curve; "out" is the same path backwards. Pure, so tests can hold its ends. */
export function burstFrames(win: BurstBox, isl: BurstBox,
  dir: BurstDirection, radius = 26): { transform: string; borderRadius: string; offset: number }[] {
  const N = 32, split = 0.36, out: { transform: string; borderRadius: string; offset: number }[] = [];
  const back = (x: number) => { const c1 = 0.9, c3 = c1 + 1; return 1 + c3 * (x - 1) ** 3 + c1 * (x - 1) ** 2; };
  const cx = isl.left + isl.width / 2;
  const midW = Math.max(isl.width, win.width * 0.56), midH = Math.max(isl.height, Math.min(win.height, isl.height * 1.7));
  for (let k = 0; k <= N; k++) {
    const t = k / N;
    let w: number, h: number, left: number, top: number;
    if (t <= split) {
      const u = 1 - (1 - t / split) ** 3;
      w = isl.width + (midW - isl.width) * u; h = isl.height + (midH - isl.height) * u; left = cx - w / 2; top = isl.top;
    } else {
      const u = back((t - split) / (1 - split));
      w = midW + (win.width - midW) * u; h = midH + (win.height - midH) * u;
      left = (cx - midW / 2) + (win.left - (cx - midW / 2)) * u; top = isl.top + (win.top - isl.top) * u;
    }
    const sx = Math.max(0.001, w / win.width), sy = Math.max(0.001, h / win.height);
    const r = t <= split ? isl.height / 2 : isl.height / 2 + (radius - isl.height / 2) * Math.min(1, (t - split) / (1 - split));
    out.push({ transform: `translate(${(left - win.left).toFixed(2)}px, ${(top - win.top).toFixed(2)}px) scale(${sx.toFixed(4)}, ${sy.toFixed(4)})`,
      borderRadius: `${(r / sx).toFixed(2)}px / ${(r / sy).toFixed(2)}px`, offset: t });
  }
  return dir === "in" ? out : out.reverse().map((f, i) => ({ ...f, offset: i / N }));
}

// Native sound names already registered in Sfx.swift, with tones for browser fixtures and Activity Monitor.
export const ISLAND_BURST_SOUNDS: Record<"am-open" | "am-close", EditTone[]> = {
  "am-open": [{ f: 900, to: 2400, dur: 0.26, peak: 0.05, wave: 3, at: 0 }, { f: 523.25, to: 784, dur: 0.16, peak: 0.06, wave: 0, at: 0.05 }, { f: 1568, dur: 0.22, peak: 0.035, wave: 0, at: 0.17 }],
  "am-close": [{ f: 2200, to: 700, dur: 0.24, peak: 0.045, wave: 3, at: 0 }, { f: 784, to: 440, dur: 0.18, peak: 0.05, wave: 0, at: 0.04 }],
};
