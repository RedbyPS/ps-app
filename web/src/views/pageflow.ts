// Moving from page to page, the new way: the drawing (the numbers are core/pageflow.ts, views/ListPager.tsx drives it, Mac only).
//
// While nothing moves, the pages beside the one showing stand ready: their lists (.tl-near.pf-park) and their panels
// (.ed-slot[data-park], views/EditMode.tsx) are built, laid out and painted, only not seen. So flowBegin() reads once and
// writes to about thirty elements, nothing is built, and nothing on the page is matched against its styles again (V1.58 set marks on the
// whole list, and each of them had every element's style worked out again, three times a move).
//  - The fingers: flowPaint(), once a frame, transform and opacity on those elements, no reading.
//  - Letting go: flowRun() hands each element one animation for the whole rest of the way. The browser plays those by itself, so
//    a busy moment of the app cannot make them stutter. The page is only drawn again after it stands still.
//  - Glass: a panel's blur of what is behind it is off while it moves (its own colour is 96% solid), so no blur is worked out again.
import { CALM_MS, calmFade, glideAt, light, placeInWave, pose, type PageWay, type Room } from "../core/pageflow";

type Was = { transform: string; opacity: string; transition: string; will: string; glass: string; wglass: string };
type Part = { el: HTMLElement; i: number; list: boolean; ox: number; oy: number; cx: number; cy: number; base: string; o: number; dy: number; was: Was; last: string; lastO: string };
export type Flow = {
  way: PageWay; from: number; wide: number; high: number; room: Room; calm: boolean; dir: number; ks: Map<Part, number>;
  parts: Part[]; strip: HTMLElement | null; light: HTMLElement | null; pill: HTMLElement | null; dots: HTMLElement[]; spots: number[]; near: number;
  box?: HTMLElement | null; anims: Animation[]; bgs: { el: HTMLElement; i: number }[];
};
/** How much of a part shows by itself, learned when its page was the one showing (while it stands ready it says 0). */
const own = new WeakMap<HTMLElement, number>();
const kids = (e: Element) => [...e.children].filter((c): c is HTMLElement => c instanceof HTMLElement);
const num = (v: string) => { const n = parseFloat(v); return Number.isFinite(n) ? n : 1; };

/** The pages that stand ready keep still: what comes in with an entrance has already come in, and what runs for ever waits. */
const asleep: Animation[] = [];
const forEver = (a: Animation) => a.effect?.getComputedTiming().endTime === Infinity;
export function flowRest(root: HTMLElement) {
  for (const el of root.querySelectorAll<HTMLElement>(".pf-park, .ed-slot[data-park], .tw-page[data-park]")) for (const a of el.getAnimations({ subtree: true })) {
    try { if (forEver(a)) { if (a.playState === "running") { a.pause(); asleep.push(a); } } else a.finish(); } catch { /* it is gone */ }
  }
}
function wake() { for (const a of asleep.splice(0)) try { a.play(); } catch { /* it is gone */ } }

/** Everything that belongs to the pages taking part. ids: the pages left to right. landed: how far each next page's list is moved down, so
 *  it stands where it will stand after landing (core/pageflow.ts landScroll). */
export function flowBegin(way: PageWay, root: HTMLElement, track: HTMLElement, ids: string[], from: number, pick: (i: number) => boolean, col: number, down: (list: HTMLElement) => number, calm: boolean): Flow {
  flowRest(root); wake();
  const wide = window.innerWidth || 1, high = window.innerHeight || 1, found: { el: HTMLElement; i: number; list: boolean }[] = [];
  for (const el of kids(track)) { const i = ids.indexOf(el.dataset.page ?? ""); if (i >= 0 && pick(i)) found.push({ el, i, list: true }); }
  for (const slot of root.querySelectorAll<HTMLElement>(".ed-slot[data-pg], .tw-page[data-pg]")) {
    const i = ids.indexOf(slot.dataset.pg ?? "");
    if (i < 0 || !pick(i) || (i !== from && slot.dataset.park === undefined)) continue;
    for (const el of kids(slot)) found.push({ el, i, list: false });
  }
  const parts: Part[] = [];
  // One read for all of them, while nothing has been written yet.
  for (const f of found) {
    const r = f.el.getBoundingClientRect();
    if (!f.list && (r.width < 24 || r.height < 12)) continue;   // what the new design keeps out of sight
    const cs = getComputedStyle(f.el), s = f.el.style;
    if (cs.visibility === "hidden") continue;
    const shown = f.i === from ? num(cs.opacity) : own.get(f.el) ?? 1;
    if (f.i === from) own.set(f.el, shown);
    const base = cs.transform && cs.transform !== "none" ? cs.transform : "", cx = r.left + r.width / 2, cy = r.top + r.height / 2;
    parts.push({ ...f, cx, cy, ox: wide / 2 - cx, oy: high / 2 - cy, base, o: shown, dy: f.list && f.i !== from ? down(f.el) : 0, last: "", lastO: "",
      was: { transform: s.transform, opacity: s.opacity, transition: s.transition, will: s.willChange, glass: s.backdropFilter ?? "", wglass: s.getPropertyValue("-webkit-backdrop-filter") } });
  }
  const strip = root.querySelector<HTMLElement>(".tl-strip"), bar = root.querySelector<HTMLElement>(".tl-dots"), dots = bar ? [...bar.querySelectorAll<HTMLElement>(".tl-dot")] : [];
  const spots = dots.map((d) => d.offsetLeft + d.offsetWidth / 2);
  const bgs = [...root.querySelectorAll<HTMLElement>(".pf-bg[data-pg]")].map((el) => ({ el, i: ids.indexOf(el.dataset.pg ?? "") }));
  const flow: Flow = { way, from, wide, high, room: { wide, col, open: !root.ownerDocument.documentElement.hasAttribute("data-mm") }, calm, dir: 0, ks: new Map(), parts, strip, light: root.querySelector<HTMLElement>(".pf-light"), pill: bar?.querySelector<HTMLElement>(".tl-pill") ?? null, dots, spots, near: from, anims: [], bgs };
  // The tasks stay inside their sheet; without one (the old design) they fade instead.
  if (!flow.room.open) { flow.box = track.parentElement; if (flow.box) flow.box.style.overflowX = "clip"; }
  for (const p of parts) {
    const s = p.el.style;
    s.transition = "none"; s.willChange = "transform, opacity";
    if (!p.list) { s.backdropFilter = "none"; s.setProperty("-webkit-backdrop-filter", "none"); }
  }
  return flow;
}

/** One part when the pages are at `at`. */
function look(f: Flow, p: Part, at: number): { t: string; o: string } {
  const d = p.i - at;
  if (f.calm) return { t: p.dy ? `translate3d(0,${p.dy.toFixed(1)}px,0) ${p.base}` : p.base || "none", o: (p.i === f.from ? p.o * calmFade(d) : 0).toFixed(3) };
  const q = pose(f.way, p.list, d, f.room, p.list ? 0 : f.ks.get(p) ?? 0, p.i === f.from);
  // The tasks, and every panel in the "depth" way, shrink towards the middle of the screen, so a page goes back as one sheet. In the
  // "turn" way the tasks turn round the middle of the screen's height (their own middle may be far below it) and a panel round itself.
  const t = f.way === "turn"
    ? p.list ? `translate3d(0,${(p.oy + p.dy).toFixed(1)}px,0) perspective(1500px) translate3d(${q.x.toFixed(1)}px,0,${q.z.toFixed(1)}px) rotateY(${q.r.toFixed(2)}deg) translate3d(0,${(-p.oy).toFixed(1)}px,0)`
      : `perspective(900px) rotateY(${q.r.toFixed(2)}deg) scale(${q.s.toFixed(4)})`
    : `translate3d(${(q.x + (1 - q.s) * p.ox).toFixed(1)}px,${(p.dy + (1 - q.s) * p.oy).toFixed(1)}px,0) scale(${q.s.toFixed(4)})`;
  return { t: p.base ? `${t} ${p.base}` : t, o: (p.o * q.o).toFixed(3) };
}
function aim(f: Flow, at: number) {
  const dir = at === f.from ? f.dir || 1 : at > f.from ? 1 : -1;
  if (dir === f.dir) return;
  f.dir = dir;
  for (const p of f.parts) f.ks.set(p, placeInWave(p.cx, p.cy, f.wide, f.high, dir));
}
const stripAt = (at: number) => Math.max(0, 1 - 2.4 * Math.abs(at - Math.round(at)));
function pillX(f: Flow, at: number): number { const n = f.spots.length - 1, i = Math.max(0, Math.min(n, at)), a = Math.floor(i), b = Math.min(n, a + 1); return f.spots[a] + (f.spots[b] - f.spots[a]) * (i - a); }
const lightCss = (f: Flow, at: number) => { const l = light(at - f.from, f.wide, f.dir); return { t: `translate3d(${l.x.toFixed(1)}px,0,0)`, o: l.o.toFixed(3) }; };
/** The bright dot is on the page nearest to `at`. Gives that page when it changed. */
export function flowNear(f: Flow, at: number): number | null {
  const n = Math.max(0, Math.min(f.dots.length - 1, Math.round(at)));
  if (n === f.near || !f.dots.length) return null;
  f.dots[f.near]?.classList.remove("on"); f.dots[n]?.classList.add("on"); f.near = n;
  return n;
}
/** One frame under the fingers. */
export function flowPaint(f: Flow, at: number) {
  aim(f, at);
  for (const p of f.parts) {
    const c = look(f, p, at), s = p.el.style;
    if (c.t !== p.last) { p.last = c.t; s.transform = c.t; }
    if (c.o !== p.lastO) { p.lastO = c.o; s.opacity = c.o; }
  }
  if (f.strip) f.strip.style.opacity = f.calm ? "" : stripAt(at).toFixed(3);
  if (f.pill) f.pill.style.transform = `translate3d(${pillX(f, at).toFixed(1)}px,0,0)`;
  if (f.light && !f.calm) { const l = lightCss(f, at); f.light.style.transform = l.t; f.light.style.opacity = l.o; }
  for (const b of f.bgs) b.el.style.opacity = f.calm ? "0" : Math.max(0, 1 - Math.abs(b.i - at)).toFixed(3);
}

/** The rest of the way, as one animation each. at(t): where the pages are t ms from now. Nothing here is asked for again while it plays. */
export function flowRun(f: Flow, at: (t: number) => number, ms: number, to: number) {
  flowStop(f);
  const n = Math.max(2, Math.ceil(ms / (1000 / 60))), steps = Array.from({ length: n + 1 }, (_, i) => (i === n ? to : at(ms * i / n)));
  aim(f, to === f.from ? steps[0] : to);
  const run = (el: HTMLElement, frames: Keyframe[]) => { try { f.anims.push(el.animate(frames, { duration: ms, easing: "linear", fill: "both" })); } catch { /* it lands without */ } };
  if (f.calm) {
    for (const p of f.parts) if (p.i === f.from || p.i === to) { const t = look(f, p, p.i).t; run(p.el, [{ transform: t, opacity: p.i === f.from ? look(f, p, steps[0]).o : 0 }, { transform: t, opacity: p.i === to ? p.o : 0 }]); }
  } else for (const p of f.parts) {
    const l = steps.map((x) => look(f, p, x));
    if (l.every((c) => c.o === "0.000")) { p.el.style.opacity = "0"; continue; }
    run(p.el, l.map((c) => ({ transform: c.t, opacity: c.o })));
  }
  if (f.strip && !f.calm) run(f.strip, steps.map((x) => ({ opacity: stripAt(x) })));
  if (f.pill) run(f.pill, steps.map((x) => ({ transform: `translate3d(${pillX(f, x).toFixed(1)}px,0,0)` })));
  if (f.light && !f.calm) run(f.light, steps.map((x) => { const l = lightCss(f, x); return { transform: l.t, opacity: l.o }; }));
  for (const b of f.bgs) if (b.i === to || b.i === f.from) run(b.el, f.calm ? [{ opacity: 0 }, { opacity: b.i === to ? 1 : 0 }] : steps.map((x) => ({ opacity: Math.max(0, 1 - Math.abs(b.i - x)) })));
}
export function flowStop(f: Flow) { for (const a of f.anims.splice(0)) a.cancel(); }
/** Standing still: every element as it was. */
export function flowEnd(f: Flow | null) {
  if (!f) return;
  flowStop(f);
  for (const p of f.parts) {
    const s = p.el.style, w = p.was;
    s.transform = w.transform; s.opacity = w.opacity; s.transition = w.transition; s.willChange = w.will; s.backdropFilter = w.glass;
    if (w.wglass) s.setProperty("-webkit-backdrop-filter", w.wglass); else s.removeProperty("-webkit-backdrop-filter");
  }
  if (f.box) f.box.style.overflowX = "";
  if (f.strip) f.strip.style.opacity = "";
  if (f.light) { f.light.style.opacity = ""; f.light.style.transform = ""; }
  for (const b of f.bgs) b.el.style.opacity = "";
}
export const calmMs = CALM_MS;
export { glideAt };
