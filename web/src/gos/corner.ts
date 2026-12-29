// The phone's bottom corner, laid out by ONE function (Master 1.89, the developer's screenshot: the New pill, the Sleep button, the
// Gym card, the add button and the list dots sat on top of each other and on the last rows of the list). Before this,
// each of them pinned itself to the screen with its own hand written offset, so any two that showed together could
// collide. Now nothing positions itself: every item carries the hook data-corner="<name>" and this file decides where
// each one goes from its measured size. Pure rules, no screen (the page side is gos/cornerdock.ts, the looks
// gos/corner.css).
//
// The shape, bottom up from the tab bar:
//   - the list dots (plus, home, plus) keep their own row, centred, right above the tab bar;
//   - then the tools, packed from the right: the add button is the anchor in the corner, the others queue to its left
//     in a fixed order of importance, and whatever does not fit starts another row above;
//   - an item that can fold (the Gym card to its ring, the Asleep pill to the bed and Wake up) is given its row
//     folded, and opens up only into room nobody else needs;
//   - Undo takes the room left over on the left of a tools row (it shrinks), or a row of its own;
//   - the Offline note sits on top, centred.
// An item that is more important never moves when a less important one comes or goes, so the add button stays put:
// its row and its right edge depend only on the items before it, and a row's height is settled when it opens (never
// under CORNER_ROW, the add button's height; only items that are no taller may join). All a newcomer can do to an
// earlier item is make it fold.
//
// Run: node --experimental-strip-types tests/gos-corner.test.ts

/** The stable names (contract: nobody else positions anything in this corner). Any other name is placed as a tool. */
export type CornerName = "lists" | "add" | "notes" | "dnd" | "sleep" | "gym" | "new" | "undo" | "offline";

type Zone = "base" | "tools" | "top";
type Align = "end" | "start" | "center";
interface Rule { rank: number; zone: Zone; align: Align }
/** Where each item belongs and how much it matters (a lower rank sits nearer the corner and never gives way). */
export const CORNER_RULES: Record<CornerName, Rule> = {
  lists: { rank: 0, zone: "base", align: "center" },
  add: { rank: 10, zone: "tools", align: "end" },
  notes: { rank: 20, zone: "tools", align: "end" },
  dnd: { rank: 30, zone: "tools", align: "end" },
  sleep: { rank: 40, zone: "tools", align: "end" },
  gym: { rank: 50, zone: "tools", align: "end" },
  new: { rank: 60, zone: "tools", align: "end" },
  undo: { rank: 80, zone: "tools", align: "start" },
  offline: { rank: 90, zone: "top", align: "center" },
};
const OTHER: Rule = { rank: 70, zone: "tools", align: "end" };
export const cornerRule = (id: string): Rule => (CORNER_RULES as Record<string, Rule>)[id] ?? OTHER;

/** One item as measured on the page. `alt` is its folded size when it has one (the Gym card folds to its ring);
 *  `minW` is how narrow it may be squeezed (Undo's title gives way). */
export interface CornerItem { id: string; w: number; h: number; alt?: { w: number; h: number }; minW?: number }
/** Where an item goes: x from the screen's left edge, y how far its bottom edge sits above the tray's baseline.
 *  `tight`: the box is narrower than the item asked for (it is wider than the room, or Undo gave way), so the page
 *  caps the item at the box's width and keeps what it draws inside it (cornerdock.ts, corner.css). */
export interface CornerBox { id: string; x: number; y: number; w: number; h: number; row: number; compact: boolean; tight: boolean }
export interface CornerLayout { boxes: CornerBox[]; height: number; rows: number }
export interface CornerOpts { width: number; padStart?: number; padEnd?: number; gap?: number; rowGap?: number }

/** The side margins and gaps (CSS px). The add button keeps the 14 px it always had from the right edge. */
export const CORNER_PAD_START = 12, CORNER_PAD_END = 14, CORNER_GAP = 10, CORNER_ROW_GAP = 10;
/** A tools row is never lower than the add button, so the round buttons beside it sit on one line whoever is there. */
export const CORNER_ROW = 60;
/** The tray's baseline above the bottom edge of the list's scroller: the tab bar floats 8 px over that edge, then a gap. */
export const CORNER_LIFT = 18;
/** Air between the last row of the list and the top of the corner once scrolled to the end. */
export const CORNER_AIR = 10;

interface Entry { id: string; w: number; h: number; compact: boolean; side: Align; ask: number; whole?: { w: number; h: number; ask: number } }
interface Row { zone: Zone; h: number; entries: Entry[] }

export function layoutCorner(items: CornerItem[], o: CornerOpts): CornerLayout {
  const padStart = o.padStart ?? CORNER_PAD_START, padEnd = o.padEnd ?? CORNER_PAD_END, gap = o.gap ?? CORNER_GAP, rowGap = o.rowGap ?? CORNER_ROW_GAP;
  const left = padStart, right = Math.max(padStart, o.width - padEnd), room = right - left;
  // One of each name, sizes that make sense, the most important first (the order given breaks a tie).
  const seen = new Set<string>();
  const list = items
    .filter((it) => it.w > 0 && it.h > 0 && !seen.has(it.id) && !!seen.add(it.id))
    .map((it, i) => ({ it, i, rule: cornerRule(it.id) }))
    .sort((a, b) => a.rule.rank - b.rule.rank || a.i - b.i);

  const rows: Row[] = [];
  const open = (zone: Zone, h: number): Row => { const r: Row = { zone, h: zone === "tools" ? Math.max(CORNER_ROW, h) : h, entries: [] }; rows.push(r); return r; };
  const tools = () => rows.filter((r) => r.zone === "tools");
  /** The width a row's items take, gaps between them included. */
  const used = (r: Row) => r.entries.reduce((n, e) => n + e.w, 0) + gap * Math.max(0, r.entries.length - 1);
  /** The room one more item would find in a row (a gap to its neighbour taken off). */
  const free = (r: Row) => room - used(r) - (r.entries.length ? gap : 0);

  const centred = (zone: Zone) => {
    for (const { it } of list.filter((x) => x.rule.zone === zone)) open(zone, it.h).entries.push({ id: it.id, w: Math.min(it.w, room), h: it.h, compact: false, side: "center", ask: it.w });
  };
  centred("base");

  // 1. The tools packed from the right, most important first, each in its folded form if it has one: the lowest row
  //    it fits in without making that row taller, or a new row above.
  for (const { it, rule } of list.filter((x) => x.rule.zone === "tools" && x.rule.align === "end")) {
    const whole = { w: Math.min(it.w, room), h: it.h, ask: it.w };
    const folds = !!it.alt && it.alt.w > 0 && it.alt.h > 0 && it.alt.w < whole.w && it.alt.h <= whole.h;
    const size = folds ? { w: Math.min(it.alt!.w, room), h: it.alt!.h } : whole;
    const at = tools().find((r) => free(r) >= size.w && size.h <= r.h) ?? open("tools", size.h);
    at.entries.push({ id: it.id, w: size.w, h: size.h, compact: folds, side: rule.align, ask: folds ? it.alt!.w : it.w, ...(folds ? { whole } : {}) });
  }
  // 2. Room nobody needed: a folded item opens up again where its row has the width and the height for it (the more
  //    important one first).
  for (const r of tools()) for (const e of r.entries) {
    if (!e.whole || e.whole.h > r.h || room - used(r) < e.whole.w - e.w) continue;
    e.w = e.whole.w; e.h = e.whole.h; e.compact = false; e.ask = e.whole.ask;
  }
  // 3. Packed from the left (Undo): what is free in the lowest row that has at least minW for it, or a row of its own.
  for (const { it, rule } of list.filter((x) => x.rule.zone === "tools" && x.rule.align !== "end")) {
    const min = Math.min(room, it.w, Math.max(1, it.minW ?? it.w));
    const at = tools().find((r) => free(r) >= min && it.h <= r.h) ?? open("tools", it.h);
    at.entries.push({ id: it.id, w: Math.min(it.w, free(at)), h: it.h, compact: false, side: rule.align, ask: it.w });
  }
  centred("top");

  // Stack the rows bottom up; every item sits in the middle of its row's height.
  let y = 0;
  const boxes: CornerBox[] = [];
  rows.forEach((r, n) => {
    let end = right, start = left;
    for (const e of r.entries) {
      let x: number;
      if (e.side === "center") x = Math.max(left, Math.min(right - e.w, (o.width - e.w) / 2));
      else if (e.side === "end") { x = end - e.w; end = x - gap; }
      else { x = start; start = x + e.w + gap; }
      boxes.push({ id: e.id, x, y: y + (r.h - e.h) / 2, w: e.w, h: e.h, row: n, compact: e.compact, tight: e.w < e.ask - 0.5 });
    }
    y += r.h + rowGap;
  });
  return { boxes, height: rows.length ? y - rowGap : 0, rows: rows.length };
}

/** The width the items of a row may share on a screen this wide (the side margins taken off). */
export const cornerRoom = (width: number) => Math.max(0, width - CORNER_PAD_START - CORNER_PAD_END);

/** The width an item asks for (review L9). `box` is its own width on the page, which the page already keeps within the
 *  room; `content` is the width of what flows inside it. When that content is wider than the room (a line that cannot
 *  wrap, a row that cannot shrink), the item asks for all of it, so the layout gives it the room and marks its box
 *  tight, and the page caps the item there (like Undo) and keeps what it draws inside. Anything less is the box as it
 *  is: a badge drawn a few px over the edge on purpose (the cog on the Do Not Disturb moon) changes no place. */
export function cornerAsk(box: number, content: number, room: number): number {
  return content > room + 0.5 ? content : box;
}

/** The bottom padding the list needs so its last row scrolls fully clear of the corner (0: nothing is in the corner). */
export function cornerClear(height: number): number {
  return height > 0 ? Math.ceil(height) + CORNER_LIFT + CORNER_AIR : 0;
}

/** Master 1.89 (the developer: only ONE offline sentence). Whether the corner's Offline note is in the corner at all. link's line
 *  under the day bar of the list (views/LinkLine.tsx) says its own Offline sentence while its state is "offline"
 *  (core/linkhealth.ts), so while that line is on screen saying it, the corner gets no offline item. The note is back
 *  whenever the line is not there to say it: no line (state "hidden": a vault only on this device, a layer without the
 *  line), a line that does not say it (the shell can know before the page does), or a pane that does not hold the line
 *  (Plan, Inbox, a page of panels, the Vault pages).
 *  `line`: what link's line shows now; `listShown`: the pane on screen is the list, where the line sits. */
export function cornerOfflineNote(offline: boolean, line: string | null | undefined, listShown: boolean): boolean {
  return offline && !(line === "offline" && listShown);
}

export interface Rect { id: string; left: number; top: number; right: number; bottom: number }
/** The boxes as screen rectangles, for a screen `height` tall whose tray baseline is `base` px above its bottom edge. */
export function cornerRects(l: CornerLayout, height: number, base: number): Rect[] {
  return l.boxes.map((b) => ({ id: b.id, left: b.x, right: b.x + b.w, bottom: height - base - b.y, top: height - base - b.y - b.h }));
}
/** Do two rectangles share any area (touching edges do not count). */
export const rectsMeet = (a: Omit<Rect, "id">, b: Omit<Rect, "id">, slack = 0.01) =>
  a.left < b.right - slack && b.left < a.right - slack && a.top < b.bottom - slack && b.top < a.bottom - slack;
