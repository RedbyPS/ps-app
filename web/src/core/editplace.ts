// The new Edit screen's rules (24 Dec 2026), without a page: which panel a click means when several lie on each other, where a panel that was
// just added finds room, how a panel goes on and off in each of the two Mac designs, and what the size buttons do. views/EditNew.tsx draws it.
// The record is the one of 1.55 (core/tablayout.ts). Nothing new is written into it, so an older version reads every layout as before.
import { addPanel, canHide, cfgOf, hideSlot, homeSlot, inMenu, isCopy, isOptIn, kindOf, moveSlot, pushIn, putOnPage, setSize, showSlot, sizeOf, slotInfo, toPos, MAIN_PAGE, SIZE_MAX, SIZE_MIN, type Rect, type TabLayout } from "./tablayout.ts";

export type Spot = { id: string; r: Rect };
const holds = (r: Rect, x: number, y: number) => x >= r.left && x <= r.left + r.width && y >= r.top && y <= r.top + r.height;
/** Every panel under a point, the smallest first: a small button on a big panel can always be reached. */
export function under(boxes: readonly Spot[], x: number, y: number): string[] {
  return boxes.filter((b) => holds(b.r, x, y)).sort((a, b) => a.r.width * a.r.height - b.r.width * b.r.height).map((b) => b.id);
}
/** The panel a click picks: the first under the point, and with each click on the same place the next one below it. */
export function pickUnder(ids: readonly string[], now: string | null): string | null {
  if (!ids.length) return null;
  const i = now ? ids.indexOf(now) : -1;
  return ids[(i + 1) % ids.length];
}

/** Room for a panel of w by h on a page of W by H: beside the tasks (keep: their column), never on another panel. Right side first, from the top. */
export function roomFor(w: number, h: number, W: number, H: number, taken: readonly Rect[], keep: { left: number; right: number }, edge = 24, top = 96): Rect {
  const gap = 12, free = (l: number, t: number) => !taken.some((r) => l < r.left + r.width + gap && l + w > r.left - gap && t < r.top + r.height + gap && t + h > r.top - gap);
  const lefts = [W - edge - w, keep.right + gap, keep.left - gap - w, edge].filter((l) => l >= edge && l + w <= W - edge && (l + w <= keep.left || l >= keep.right));
  for (const l of lefts) for (let t = top; t + h <= H - edge; t += 14) if (free(l, t)) return { left: l, top: t, width: w, height: h };
  // No room beside the tasks: anywhere that is free, and else a little below the last one, on top.
  for (let l = W - edge - w; l >= edge; l -= 20) for (let t = top; t + h <= H - edge; t += 20) if (free(l, t)) return { left: l, top: t, width: w, height: h };
  const n = taken.length % 8; return { left: Math.max(edge, W - edge - w - n * 22), top: Math.min(Math.max(top, H - edge - h), top + n * 26), width: w, height: h };
}

/** In the new design a panel nobody has placed is not on the page (it is in the side pane), so there the first one that goes on is the panel itself. */
export const waiting = (l: TabLayout, kind: string, fresh: boolean): boolean => {
  const s = slotInfo(kind);
  if (!s || s.inner || isOptIn(kind) || inMenu(kind)) return false;
  return l.hidden.includes(kind) || (fresh && !l.pos[kind] && !l.page?.[kind]);
};
/** Put a panel on a page, at a place. fresh: the new design is showing. */
export function putOn(l: TabLayout, kind: string, page: string, at: string, r: Rect, W: number, H: number, fresh: boolean, rnd?: () => number): { layout: TabLayout; id: string | null } {
  const p = toPos(r, W, H);
  if (!waiting(l, kind, fresh)) return addPanel(l, kind, page, at, p, rnd);
  let n = moveSlot(l.hidden.includes(kind) ? showSlot(l, kind, at) : l, kind, p, at);
  if (page !== MAIN_PAGE || n.page?.[kind]) n = putOnPage(n, kind, page, at);
  return { layout: n, id: kind };
}
/** Take a panel off the page. A copy goes; a button that came out of a panel goes back in; in the new design a panel goes back to the side pane
 *  (its place is forgotten, the panel is not gone); in the old one it is taken off, as the x always did. */
export function takeOff(l: TabLayout, id: string, at: string, fresh: boolean): TabLayout {
  if (!canHide(id)) return l;
  const of = cfgOf(l, id).of;
  if (isCopy(id) && slotInfo(id)?.inner && of) return pushIn(l, id, of, at);
  if (!isCopy(id) && fresh) { const n = homeSlot(l, id, at); return n.page?.[id] ? putOnPage(n, id, MAIN_PAGE, at) : n; }
  return hideSlot(l, id, at);
}
/** One press on Smaller or Bigger. */
export function sizeStep(l: TabLayout, id: string, dir: -1 | 1, at: string): TabLayout {
  const z = sizeOf(l, id), n = Math.max(SIZE_MIN, Math.min(SIZE_MAX, Math.round((z + dir * 0.1) * 10) / 10));
  return n === z ? l : setSize(l, id, n, at);
}
export const kindLabelOf = (id: string) => slotInfo(kindOf(id))?.label ?? id;
/** Short names where the usual one is a sentence. */
export const shortName = (id: string) => (kindOf(id) === "glass" ? "Transparency" : kindLabelOf(id));
/** Is there nothing to save? The Tab list's own copy (have) may not have heard of the save just sent (sent): a change straight back, as Undo is,
 *  then looks like no change at all and would be lost. So it counts only when that last save, too, says the same. */
export const nothingNew = <L>(have: L | null, sent: L | null, next: L, same: (a: L, b: L) => boolean): boolean => !!have && same(have, next) && (!sent || same(sent, next));
