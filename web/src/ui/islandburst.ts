import { burstFrames, type BurstBox, type BurstDirection } from "../core/islandburst";
import "./islandburst.css";

type Parts = { body: string; tint: string };
type Running = { animation: Animation; animations: Animation[]; dir: BurstDirection; start: number };
const running = new WeakMap<HTMLElement, Running>();

export function cancelIslandBurst(win: HTMLElement): void {
  running.get(win)?.animations.forEach((a) => a.cancel());
  running.delete(win);
}

/** Stretch the island's black shape, light up the rim, then reveal the window. Folding uses the same path in reverse. */
export function islandBurst(win: HTMLElement, island: BurstBox, dim: HTMLElement | null, dir: BurstDirection, parts: Parts): Promise<boolean> {
  const body = win.querySelector<HTMLElement>(parts.body);
  const tint = win.querySelector<HTMLElement>(parts.tint);
  const frame = win.querySelector<HTMLElement>(".island-burst-rim");
  const previous = running.get(win);
  const interrupted = previous?.animation.playState === "running" || previous?.animation.pending === true;
  const from = interrupted ? getComputedStyle(win) : null;
  const shape = from ? { transform: from.transform, borderRadius: from.borderRadius, offset: 0 } : null;
  const opacity = (el: HTMLElement | null) => interrupted && el ? Number(getComputedStyle(el).opacity) : undefined;
  const dimOpacity = opacity(dim), bodyOpacity = opacity(body), tintOpacity = opacity(tint), frameOpacity = opacity(frame);
  const previousProgress = previous?.animation.effect?.getComputedTiming().progress ?? 0;
  const progress = previous ? previous.start + (1 - previous.start) * previousProgress : 0;
  const start = shape && previous ? Math.min(.99, previous.dir === dir ? progress : 1 - progress) : 0;
  cancelIslandBurst(win);
  // The caller may have used its button animation before an island became available.
  for (const el of [win, dim, body, tint]) el?.getAnimations().forEach((a) => a.cancel());
  const bounds = win.getBoundingClientRect();
  const radius = parseFloat(getComputedStyle(win).borderTopLeftRadius) || 26;
  let frames = burstFrames(bounds, island, dir, radius);
  if (shape) frames = [shape, ...frames.filter((f) => f.offset > start).map((f) => ({ ...f, offset: (f.offset - start) / (1 - start) }))];
  const enter = dir === "in";
  const ms = Math.max(80, (enter ? 820 : 520) * (1 - start));
  const fill = enter ? "none" : "forwards";
  win.style.transformOrigin = "0 0";
  const animation = win.animate(frames, { duration: ms, easing: "linear", fill });
  const animations = [animation];
  const fade = (el: HTMLElement | null, initial: number | undefined, steps: Keyframe[], duration = ms, easing = "linear") => {
    if (!el) return;
    if (initial === undefined) {
      animations.push(el.animate(steps, { duration, easing, fill }));
      return;
    }
    const rest = steps.map((step, i) => ({ ...step, offset: step.offset ?? i / (steps.length - 1) })).filter((step) => step.offset > start);
    const resumed = [{ opacity: initial, offset: 0 }, ...rest.map((step) => ({ ...step, offset: (step.offset - start) / (1 - start) }))];
    animations.push(el.animate(resumed, { duration, easing, fill }));
  };
  fade(dim, dimOpacity, enter ? [{ opacity: 0 }, { opacity: 1 }] : [{ opacity: 1 }, { opacity: 0 }], Math.min(ms, enter ? 520 : 420), "ease");
  if (enter) {
    fade(tint, tintOpacity, [{ opacity: 1 }, { opacity: 1, offset: .34 }, { opacity: 0, offset: .7 }, { opacity: 0 }]);
    fade(body, bodyOpacity, [{ opacity: 0 }, { opacity: 0, offset: .46 }, { opacity: 1 }]);
    fade(frame, frameOpacity, [{ opacity: 0 }, { opacity: 1, offset: .2 }, { opacity: .95, offset: .62 }, { opacity: 0 }], ms + 380);
  } else {
    fade(body, bodyOpacity, [{ opacity: 1 }, { opacity: 0, offset: .3 }, { opacity: 0 }]);
    fade(tint, tintOpacity, [{ opacity: 0 }, { opacity: 1, offset: .55 }, { opacity: 1 }]);
    fade(frame, frameOpacity, [{ opacity: 0 }, { opacity: 1, offset: .35 }, { opacity: .4 }]);
  }
  running.set(win, { animation, animations, dir, start });
  return animation.finished.then(() => true, () => false);
}
