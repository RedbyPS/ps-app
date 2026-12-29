// The new Mac design has a menu down the left side; layouts made before it have panels there. One rule keeps them clear of it (24 Dec 2026).
//   What starts left of the line (the menu and a little air) starts on the line. What stood to its right in the same row keeps its order and
//   moves on only as far as it is pushed. What has no room left on the right goes to the nearest free place. Panels he laid on each other
//   himself move as one and lie as they lay. Nothing gets another size and nothing leaves the screen.
// Worked out from the saved places when the list is drawn, for every page at once, and never written: the record stays as it is, so the old design,
// and an older version, show every panel exactly where he put it. Pure: no page, no React.
import { EDGE, MAIN_PAGE, fromPos, kindOf, pageOf, sizeOf, toPos, type Rect, type SlotPos, type TabLayout } from "./tablayout.ts";

/** The air between the menu and the first panel, and the least between two panels that were moved. */
export const AIR = 14, GAP = 10;
type P = { id: string; was: Rect; now: Rect; group: number };
const over = (a: Rect, b: Rect, gap = 0) => a.left < b.left + b.width + gap && b.left < a.left + a.width + gap && a.top < b.top + b.height + gap && b.top < a.top + a.height + gap;
const row = (a: Rect, b: Rect) => a.top < b.top + b.height && b.top < a.top + a.height;

/** The panels of one page, clear of the line. Gives back only those that had to move. */
export function clearPage(list: readonly { id: string; r: Rect }[], line: number, W: number, H: number): Map<string, Rect> {
  const ps: P[] = list.map((x, i) => ({ id: x.id, was: x.r, now: { ...x.r }, group: i }));
  // What he laid on each other belongs together.
  for (let again = true; again;) { again = false; for (const a of ps) for (const b of ps) if (a.group !== b.group && over(a.was, b.was)) { const g = Math.min(a.group, b.group), o = Math.max(a.group, b.group); for (const p of ps) if (p.group === o) p.group = g; again = true; } }
  const groups = [...new Set(ps.map((p) => p.group))].map((g) => ps.filter((p) => p.group === g)).map((m) => ({ m, left: Math.min(...m.map((p) => p.was.left)), top: Math.min(...m.map((p) => p.was.top)) }))
    .sort((a, b) => a.left - b.left || a.top - b.top);
  const out = new Map<string, Rect>(), set: P[] = [];
  if (!groups.some((g) => g.left < line)) return out;
  const at = (m: P[], dx: number, dy: number) => m.map((p) => ({ ...p.was, left: p.was.left + dx, top: p.was.top + dy }));
  const fits = (rs: Rect[]) => rs.every((r) => r.left >= Math.min(line, W - EDGE - r.width) - 0.5 && r.left + r.width <= W - EDGE + 0.5 && r.top >= EDGE - 0.5 && r.top + r.height <= H - EDGE + 0.5);
  for (const [n, { m, left }] of groups.entries()) {
    let dx = Math.max(0, line - left);
    // Pushed on by what stands before it in the same row, in the order they had.
    for (const p of m) for (const q of set) if (row(p.was, q.now)) dx = Math.max(dx, q.now.left + q.now.width + Math.min(GAP, Math.max(0, p.was.left - q.was.left - q.was.width)) - p.was.left);
    let rs = at(m, dx, 0);
    const hit = (x: Rect[]) => x.some((r) => set.some((q) => over(r, q.now)));
    if (dx > 0 && (!fits(rs) || hit(rs))) {
      // No room in its row: the nearest free place, along the line first.
      let best: Rect[] | null = null, far = Infinity;
      const later = groups.slice(n + 1).filter((g) => g.left >= line).flatMap((g) => g.m.map((p) => p.was));   // whose turn comes yet, and who may stay where they are
      const l = Math.min(...m.map((p) => p.was.left)), r = Math.max(...m.map((p) => p.was.left + p.was.width)), t = Math.min(...m.map((p) => p.was.top)), b = Math.max(...m.map((p) => p.was.top + p.was.height));
      const xs: number[] = []; for (let x = Math.min(line, W - EDGE - (r - l)); x <= W - EDGE - (r - l) + 0.5; x += 16) xs.push(Math.max(EDGE, x));
      const ys: number[] = [t]; for (let y = EDGE; y <= H - EDGE - (b - t); y += 8) ys.push(y);
      for (const x of xs) for (const y of ys) { const d = Math.abs(x - Math.max(line, l)) + Math.abs(y - t) * 1.1; if (d >= far) continue; const c = at(m, x - l, y - t); if (![...set.map((q) => q.now), ...later].some((q) => c.some((k) => over(k, q, GAP - 1)))) { best = c; far = d; } }
      // A full page has no free place: it stays on the line, inside the screen.
      rs = best ?? at(m, Math.max(EDGE - l, Math.min(line, W - EDGE - (r - l)) - l), 0);
    }
    m.forEach((p, i) => { p.now = rs[i]; set.push(p); if (Math.abs(p.now.left - p.was.left) > 0.5 || Math.abs(p.now.top - p.was.top) > 0.5) out.set(p.id, p.now); });
  }
  return out;
}
/** The layout as the new design draws it. The same object when nothing is in the way. line: where the menu and its air end. */
export function clearLayout(l: TabLayout, line: number, W: number, H: number): TabLayout {
  const by = new Map<string, { id: string; r: Rect }[]>();
  for (const [id, p] of Object.entries(l.pos)) {
    if (l.hidden.includes(id) || kindOf(id) === "gear" || kindOf(id) === "menu") continue;
    const z = sizeOf(l, id), page = pageOf(l, id) ?? MAIN_PAGE; by.set(page, [...(by.get(page) ?? []), { id, r: fromPos({ ...p, w: p.w * z, h: p.h * z }, W, H) }]);
  }
  let pos: Record<string, SlotPos> | null = null;
  for (const list of by.values()) for (const [id, r] of clearPage(list, line, W, H)) { const q = l.pos[id]; pos ??= { ...l.pos }; pos[id] = { ...toPos(r, W, H), w: q.w, h: q.h }; }
  return pos ? { ...l, pos } : l;
}
/** The room the page keeps free on each side for the menu, with or without panels (mac.css: --mm-rail 208 and 22 beside it). */
export const RAIL_ROOM = 230;
/** How far the tasks step aside for what stands left and right of them, the same on every page, so the column never jumps from page to page. */
export function sides(l: TabLayout, W: number, H: number, least: number): { left: number; right: number } {
  let left = 0, right = 0;
  for (const [id, p] of Object.entries(l.pos)) {
    if (l.hidden.includes(id)) continue;
    const z = sizeOf(l, id), r = fromPos({ ...p, w: p.w * z, h: p.h * z }, W, H);
    if (r.width > W * 0.45) continue;
    if (r.left + r.width / 2 < W / 2) left = Math.max(left, r.left + r.width); else right = Math.max(right, W - r.left);
  }
  // The tasks keep a width one can read; a panel then lies over their edge. The page leaves the menu's room on both sides in any case
  // (mac.css, --mm-rail and its 22 px), so only what a panel needs beyond it can be given back.
  const overL = Math.max(0, left - RAIL_ROOM), overR = Math.max(0, right - RAIL_ROOM), over = overL + overR;
  const lack = Math.min(over, least - (W - Math.max(left, RAIL_ROOM) - Math.max(right, RAIL_ROOM)));
  if (lack > 0) { left -= lack * overL / over; right -= lack * overR / over; }
  return { left: Math.round(Math.max(0, left)), right: Math.round(Math.max(0, right)) };
}
