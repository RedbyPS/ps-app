// Run: node --experimental-strip-types tests/gos-corner.test.ts
// Master 1.89 the phone's bottom corner (src/gos/corner.ts, cornerdock.ts, corner.css). The developer's screenshot: the New pill, the
// Sleep button, the Gym card, the add button and the list dots overlapped each other and covered the last list rows.
// One layout function places them all now. Here: every combination of the items, at every phone width from 320 to 430
// and at text sizes 1, 1.3 and 2, never overlaps, never touches the tab bar, and the list can scroll its last row clear.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import {
  CORNER_AIR, CORNER_GAP, CORNER_LIFT, CORNER_PAD_END, CORNER_PAD_START, CORNER_ROW, CORNER_ROW_GAP, CORNER_RULES,
  cornerAsk, cornerClear, cornerOfflineNote, cornerRects, cornerRoom, cornerRule, layoutCorner, rectsMeet, type CornerItem, type CornerLayout, type CornerName,
} from "../src/gos/corner.ts";
import { OFFLINE_WORDS, linkHealth, linkWords, type LinkFacts, type LinkState } from "../src/core/linkhealth.ts";

let n = 0;
const ok = (name: string, fn: () => void) => { fn(); n++; console.log("ok -", name); };
const read = (f: string) => readFileSync(new URL(`../${f}`, import.meta.url), "utf8");

// ---------- the sizes each item has on the phone (CSS px) ----------
// From the styles (gos.css, corner.css, fitness.css, listpager.css, sleepmode.css, dnd.css), checked against the real
// page in headless Brave (v189/goscorner/sizes.json: the model is never smaller than what was measured). `fs` is the
// text size (the in app size --k-fs; the GrapheneOS shell pins the system font scale at 100, a browser may zoom text).
type Shape = { lists: number; sleep: "button" | "asleep"; gym: "idle" | "rest"; undoTitle: number };
const SHAPES: Shape[] = [
  { lists: 1, sleep: "button", gym: "idle", undoTitle: 12 },
  { lists: 4, sleep: "button", gym: "rest", undoTitle: 40 },
  { lists: 1, sleep: "asleep", gym: "rest", undoTitle: 4 },
  { lists: 9, sleep: "asleep", gym: "idle", undoTitle: 80 },
];
function sizeOf(id: CornerName, fs: number, width: number, sh: Shape): CornerItem {
  const room = width - CORNER_PAD_START - CORNER_PAD_END;
  const cap = (w: number) => Math.min(room, Math.ceil(w));
  switch (id) {
    case "add": return { id, w: 60, h: 60 };
    case "notes": return { id, w: 56, h: 56 };
    case "dnd": return { id, w: 56, h: 56 };
    case "sleep": {
      if (sh.sleep === "button") return { id, w: 52, h: 52 };
      // "Asleep until 07:30" and Wake up: one line while it fits, two when it has to wrap. Folded: the bed and Wake up.
      const words = 150 * fs, wake = 28 + 62 * fs, one = 12 + 26 + words + 8 + wake + 6, line = Math.max(44, Math.ceil(20 + 16 * fs));
      const alt = { w: cap(12 + 26 + wake + 6), h: line };
      return one <= room ? { id, w: cap(one), h: line, alt } : { id, w: room, h: 2 * line + 8, alt };
    }
    case "gym": {
      // The card is always 60 tall: its words grow with the text size up to a quarter, then stop (corner.css).
      const words = (sh.gym === "rest" ? 118 : 72) * Math.min(fs, 1.25);
      return { id, w: cap(86 + words), h: 60, alt: { w: 60, h: 60 } };
    }
    case "new": return { id, w: cap(66 + 32 * fs), h: 48 };
    case "undo": { const fixed = 64 + 40 * fs; return { id, w: cap(fixed + sh.undoTitle * 7.6 * fs), h: 48, minW: Math.ceil(fixed + 44) }; }
    case "lists": return { id, w: Math.min(width - 24, 142 + 26 * sh.lists), h: 44 };   // 168 measured with one list
    case "offline": {
      const text = 216 * fs, one = 30 + text;
      if (one <= room) return { id, w: Math.ceil(one), h: Math.ceil(16 + 12 * fs) };
      return { id, w: room, h: Math.ceil(16 + Math.ceil(text / (room - 30)) * 16 * fs) };
    }
  }
}

// ---------- the phones ----------
const PHONES = [
  { w: 320, h: 568 }, { w: 360, h: 780 }, { w: 375, h: 667 }, { w: 393, h: 852 }, { w: 412, h: 915 }, { w: 430, h: 932 },
];
const SCALES = [1, 1.3, 2];
const NAMES = Object.keys(CORNER_RULES) as CornerName[];
const FIVE: CornerName[] = ["new", "sleep", "gym", "add", "lists"];   // the five in the developer's screenshot ("lists" are the three round buttons)
const INSET = 24;   // the home indicator / gesture bar
const DOCK_H = 64, DOCK_OFF = 8;
/** The tab bar and the tray on a screen: the tray's baseline is 10 px above the tab bar's top edge. */
const screen = (p: { w: number; h: number }) => ({
  bar: { left: 10, right: p.w - 10, top: p.h - INSET - DOCK_OFF - DOCK_H, bottom: p.h - INSET - DOCK_OFF },
  base: INSET + DOCK_H + CORNER_LIFT,
  scrollerBottom: p.h - INSET - DOCK_H,
});
const subsets = <T,>(a: T[]): T[][] => Array.from({ length: 1 << a.length }, (_, m) => a.filter((_x, i) => m & (1 << i)));
const interactive = (id: string) => id !== "offline";

function check(l: CornerLayout, p: { w: number; h: number }, why: string) {
  const s = screen(p);
  const rects = cornerRects(l, p.h, s.base);
  for (let i = 0; i < rects.length; i++) {
    const a = rects[i];
    assert.ok(a.left >= CORNER_PAD_START - 0.01 && a.right <= p.w - CORNER_PAD_END + 0.01, `${why}: ${a.id} leaves the side margins (${a.left} to ${a.right})`);
    assert.ok(!rectsMeet(a, s.bar), `${why}: ${a.id} is on the tab bar`);
    assert.ok(a.bottom <= s.bar.top - (CORNER_LIFT - DOCK_OFF) + 0.01, `${why}: ${a.id} is closer than 10 px to the tab bar`);
    for (let j = i + 1; j < rects.length; j++) {
      const b = rects[j];
      assert.ok(!rectsMeet(a, b), `${why}: ${a.id} and ${b.id} overlap`);
      // and they keep their distance: a full gap sideways in a row, a full row gap between rows
      const dx = Math.max(a.left, b.left) - Math.min(a.right, b.right), dy = Math.max(a.top, b.top) - Math.min(a.bottom, b.bottom);
      assert.ok(dx >= CORNER_GAP - 0.01 || dy >= Math.min(CORNER_GAP, CORNER_ROW_GAP) - 0.01, `${why}: ${a.id} and ${b.id} are closer than a gap (${dx.toFixed(1)}, ${dy.toFixed(1)})`);
    }
  }
  // The last row of the list, scrolled to the end, ends above the whole corner.
  if (rects.length) {
    const top = Math.min(...rects.map((r) => r.top));
    const lastRowBottom = s.scrollerBottom - cornerClear(l.height);
    assert.ok(lastRowBottom <= top - CORNER_AIR + 0.01, `${why}: the last row stays under the corner (${lastRowBottom} vs ${top})`);
  } else assert.equal(cornerClear(l.height), 0);
}

ok("the five items of the developer's screenshot: every combination, six widths, three text sizes, nothing overlaps", () => {
  let cases = 0;
  for (const p of PHONES) for (const fs of SCALES) for (const set of subsets(FIVE)) for (const sh of SHAPES) {
    const l = layoutCorner(set.map((id) => sizeOf(id, fs, p.w, sh)), { width: p.w });
    assert.equal(l.boxes.length, set.length);
    check(l, p, `${p.w} wide, text ${fs}, ${set.join("+") || "nothing"}`);
    cases++;
  }
  assert.equal(cases, 6 * 3 * 32 * SHAPES.length);
});

ok("all nine corner items (with Do Not Disturb, Notes, Undo and the Offline note): every combination, same result", () => {
  let cases = 0, tallest = 0;
  for (const p of PHONES) for (const fs of SCALES) for (const set of subsets(NAMES)) for (const sh of SHAPES) {
    const l = layoutCorner(set.map((id) => sizeOf(id, fs, p.w, sh)), { width: p.w });
    assert.equal(l.boxes.length, set.length);
    check(l, p, `${p.w} wide, text ${fs}, ${set.join("+") || "nothing"}`);
    tallest = Math.max(tallest, l.height);
    cases++;
  }
  assert.equal(cases, 6 * 3 * 512 * SHAPES.length);
  console.log(`   ${cases} layouts; the tallest corner is ${Math.round(tallest)} px (everything showing, text at 200%, 320 wide)`);
});

// What can really show together (gos/GosLayer.tsx): the List and Plan panes have everything but Notes; Inbox has the
// dots, Do Not Disturb, add, Gym and Offline; the Vault pages have add, Notes, Gym and Offline.
const ON_LIST: CornerName[] = ["lists", "add", "dnd", "sleep", "gym", "new", "undo", "offline"];
const ON_INBOX: CornerName[] = ["lists", "add", "dnd", "gym", "offline"];
const ON_VAULT: CornerName[] = ["add", "notes", "gym", "offline"];
ok("the corner stays on screen under the status bar on every phone, with everything a pane can show at 200% text", () => {
  for (const p of PHONES) for (const fs of SCALES) for (const sh of SHAPES) for (const view of [ON_LIST, ON_INBOX, ON_VAULT]) for (const set of subsets(view)) {
    const l = layoutCorner(set.map((id) => sizeOf(id, fs, p.w, sh)), { width: p.w });
    const top = p.h - screen(p).base - l.height;
    assert.ok(top >= 44, `${p.w} x ${p.h}, text ${fs}, ${set.join("+")}: the corner reaches ${Math.round(top)} px from the top`);
  }
});

ok("every item a finger uses is at least 44 px both ways, folded or not", () => {
  for (const p of PHONES) for (const fs of SCALES) for (const sh of SHAPES) {
    const l = layoutCorner(NAMES.map((id) => sizeOf(id, fs, p.w, sh)), { width: p.w });
    for (const b of l.boxes) if (interactive(b.id)) assert.ok(b.w >= 44 && b.h >= 44, `${b.id} is ${b.w} x ${b.h} at ${p.w}, text ${fs}`);
  }
});

ok("the add button is the anchor: bottom right of the tools, whatever else shows", () => {
  for (const p of PHONES) for (const fs of SCALES) for (const set of subsets(NAMES.filter((x) => x !== "add"))) {
    const l = layoutCorner([...set, "add" as const].map((id) => sizeOf(id, fs, p.w, SHAPES[0])), { width: p.w });
    const add = l.boxes.find((b) => b.id === "add")!;
    assert.equal(add.x + add.w, p.w - CORNER_PAD_END);
    assert.equal(add.row, set.includes("lists") ? 1 : 0);
    assert.equal(add.y, set.includes("lists") ? 44 + CORNER_ROW_GAP : 0);
  }
});

ok("a more important item never moves when a less important one comes or goes (at most it folds, keeping its row)", () => {
  const folds = (it: CornerItem) => !!it.alt;
  for (const p of PHONES) for (const fs of SCALES) for (const sh of SHAPES) for (const set of subsets(NAMES)) {
    const items = set.map((id) => sizeOf(id, fs, p.w, sh));
    const all = layoutCorner(items, { width: p.w });
    for (const gone of set) {
      const less = layoutCorner(items.filter((x) => x.id !== gone), { width: p.w });
      for (const b of less.boxes) {
        if (cornerRule(b.id).rank > cornerRule(gone).rank) continue;
        const now = all.boxes.find((x) => x.id === b.id)!;
        const why = `${b.id} when ${gone} came (${p.w} wide, text ${fs}, ${set.join("+")})`;
        assert.equal(now.row, b.row, `the row of ${why}`);
        // Something that folds sits before it in its row: that one may have folded, and this one slid along with it.
        const behindAFold = items.some((x) => folds(x) && cornerRule(x.id).rank <= cornerRule(b.id).rank && all.boxes.find((y) => y.id === x.id)!.row === now.row);
        if (!behindAFold) assert.deepEqual(now, b, `the place of ${why}`);
        else if (!items.some((x) => folds(x) && x.id !== b.id && cornerRule(x.id).rank < cornerRule(b.id).rank && all.boxes.find((y) => y.id === x.id)!.row === now.row)) {
          assert.equal(now.x + now.w, b.x + b.w, `the right edge of ${why}`);   // it folded itself: its right edge stays
        }
      }
    }
  }
});

ok("the add button, Notes and Do Not Disturb never move for anything less important, in any state", () => {
  for (const p of PHONES) for (const fs of SCALES) for (const sh of SHAPES) for (const set of subsets(NAMES)) {
    const items = set.map((id) => sizeOf(id, fs, p.w, sh));
    const all = layoutCorner(items, { width: p.w });
    for (const keep of ["add", "notes", "dnd"]) {
      if (!set.includes(keep as CornerName)) continue;
      const alone = layoutCorner(items.filter((x) => cornerRule(x.id).rank <= cornerRule(keep).rank), { width: p.w });
      assert.deepEqual(all.boxes.find((b) => b.id === keep), alone.boxes.find((b) => b.id === keep));
    }
  }
});

ok("a row keeps the height it opened with: nothing that joins later is taller than it", () => {
  for (const p of PHONES) for (const fs of SCALES) for (const sh of SHAPES) for (const set of subsets(ON_LIST)) {
    const l = layoutCorner(set.map((id) => sizeOf(id, fs, p.w, sh)), { width: p.w });
    for (let r = 0; r < l.rows; r++) {
      const inRow = l.boxes.filter((b) => b.row === r);
      const first = inRow[0];   // boxes come out in the order they were placed
      const rowH = cornerRule(first.id).zone === "tools" ? Math.max(CORNER_ROW, first.h) : first.h;
      for (const b of inRow) assert.ok(b.h <= rowH, `${b.id} (${b.h}) is taller than its row (${rowH})`);
    }
  }
});

ok("The developer's phone (412 wide): New, Sleep, Do Not Disturb, Gym and add share one row above the list dots", () => {
  const sh = SHAPES[0];
  const l = layoutCorner((["lists", "add", "dnd", "sleep", "gym", "new"] as CornerName[]).map((id) => sizeOf(id, 1, 412, sh)), { width: 412 });
  assert.equal(l.rows, 2);
  const at = (id: string) => l.boxes.find((b) => b.id === id)!;
  assert.equal(at("lists").row, 0);
  assert.deepEqual(["add", "dnd", "sleep", "gym", "new"].map((id) => at(id).row), [1, 1, 1, 1, 1]);
  // right to left: add, Do Not Disturb, Sleep, Gym (folded to its ring), New
  const order = ["new", "gym", "sleep", "dnd", "add"].map((id) => at(id).x);
  assert.deepEqual([...order].sort((a, b) => a - b), order);
  assert.equal(at("gym").compact, true);
  assert.equal(l.height, 44 + CORNER_ROW_GAP + CORNER_ROW);
  // the dots are centred
  assert.equal(at("lists").x + at("lists").w / 2, 206);
});

ok("the Gym card shows whole when there is room, and folds to its ring instead of taking another row", () => {
  const sh = SHAPES[0];
  const whole = layoutCorner((["add", "dnd", "sleep", "gym"] as CornerName[]).map((id) => sizeOf(id, 1, 412, sh)), { width: 412 });
  assert.equal(whole.boxes.find((b) => b.id === "gym")!.compact, false);
  assert.equal(whole.rows, 1);
  const tight = layoutCorner((["add", "dnd", "sleep", "gym"] as CornerName[]).map((id) => sizeOf(id, 1, 320, sh)), { width: 320 });
  assert.equal(tight.boxes.find((b) => b.id === "gym")!.compact, true);
  assert.equal(tight.rows, 1);
  // New arrives: the card folds where it stands (its right edge stays), and New takes the room
  const withNew = layoutCorner((["add", "dnd", "sleep", "gym", "new"] as CornerName[]).map((id) => sizeOf(id, 1, 412, sh)), { width: 412 });
  const g0 = whole.boxes.find((b) => b.id === "gym")!, g1 = withNew.boxes.find((b) => b.id === "gym")!;
  assert.equal(g1.compact, true);
  assert.equal(g1.x + g1.w, g0.x + g0.w);
  assert.equal(withNew.rows, 1);
  // alone, it is whole, at any text size
  for (const fs of SCALES) assert.equal(layoutCorner([sizeOf("gym", fs, 360, sh)], { width: 360 }).boxes[0].compact, false);
  // a folded form that is not smaller is no fold at all
  assert.equal(layoutCorner([{ id: "gym", w: 50, h: 60, alt: { w: 60, h: 60 } }], { width: 360 }).boxes[0].compact, false);
});

ok("the wide Asleep pill folds to the bed and Wake up when the row is tight, and never wraps over two lines", () => {
  const sh = SHAPES[2];
  const wide = layoutCorner((["add", "sleep"] as CornerName[]).map((id) => sizeOf(id, 1, 430, sh)), { width: 430 });
  assert.equal(wide.boxes.find((b) => b.id === "sleep")!.compact, false);
  assert.equal(wide.rows, 1);
  const tight = layoutCorner((["add", "dnd", "sleep"] as CornerName[]).map((id) => sizeOf(id, 1, 375, sh)), { width: 375 });
  assert.equal(tight.boxes.find((b) => b.id === "sleep")!.compact, true);
  assert.equal(tight.rows, 1);
  const big = layoutCorner((["add", "dnd", "sleep"] as CornerName[]).map((id) => sizeOf(id, 2, 320, sh)), { width: 320 });
  const s = big.boxes.find((b) => b.id === "sleep")!;
  assert.equal(s.compact, true);
  assert.equal(s.row, 1);
  assert.equal(s.h, sizeOf("sleep", 2, 320, sh).alt!.h);
});

ok("what does not fit starts another row above, packed from the right again", () => {
  const sh = SHAPES[0];
  const l = layoutCorner((["add", "dnd", "sleep", "gym", "new"] as CornerName[]).map((id) => sizeOf(id, 1, 360, sh)), { width: 360 });
  assert.equal(l.rows, 2);
  const nw = l.boxes.find((b) => b.id === "new")!;
  assert.equal(nw.row, 1);
  assert.equal(nw.x + nw.w, 360 - CORNER_PAD_END);
  assert.equal(nw.y, CORNER_ROW + CORNER_ROW_GAP + (CORNER_ROW - 48) / 2);
});

ok("Undo takes the room left on the left of the tools (shrinking), or a row of its own when there is none", () => {
  const sh = { ...SHAPES[0], undoTitle: 60 };
  const roomy = layoutCorner((["add", "dnd", "undo"] as CornerName[]).map((id) => sizeOf(id, 1, 412, sh)), { width: 412 });
  const u = roomy.boxes.find((b) => b.id === "undo")!;
  assert.equal(roomy.rows, 1);
  assert.equal(u.x, CORNER_PAD_START);
  assert.equal(u.x + u.w, roomy.boxes.find((b) => b.id === "dnd")!.x - CORNER_GAP);   // right up to the gap, no further
  const full = layoutCorner((["add", "dnd", "sleep", "gym", "new", "undo"] as CornerName[]).map((id) => sizeOf(id, 1, 412, sh)), { width: 412 });
  const u2 = full.boxes.find((b) => b.id === "undo")!;
  assert.equal(u2.row, 1);
  assert.equal(u2.x, CORNER_PAD_START);
  assert.ok(u2.w <= 412 - CORNER_PAD_START - CORNER_PAD_END);
});

ok("an item wider than the screen is held inside the margins, and a name nobody knows is placed like a tool", () => {
  const l = layoutCorner([{ id: "add", w: 60, h: 60 }, { id: "banner", w: 900, h: 50 }, { id: "chip", w: 40, h: 44 }], { width: 320 });
  check(l, PHONES[0], "unknown names");
  const banner = l.boxes.find((b) => b.id === "banner")!;
  assert.equal(banner.w, 320 - CORNER_PAD_START - CORNER_PAD_END);
  assert.equal(banner.row, 1);
  assert.equal(l.boxes.find((b) => b.id === "chip")!.row, 0);
  assert.equal(cornerRule("banner").rank, 70);
});

// ---------- review L9: an item wider than the room is capped at its box, like Undo, and keeps what it draws inside ----------
ok("review L9: an item wider than the room gets the room and is marked tight; nothing that fits is", () => {
  for (const p of PHONES) for (const id of ["new", "sleep", "dnd", "notes", "lists", "offline", "banner"]) {
    const room = cornerRoom(p.w);
    const l = layoutCorner([{ id: "add", w: 60, h: 60 }, { id, w: room + 90, h: 48 }, { id: "chip", w: 40, h: 44 }], { width: p.w });
    check(l, p, `${p.w} wide, ${id} wider than the room`);
    const b = l.boxes.find((x) => x.id === id)!;
    assert.equal(b.w, room, `${p.w} ${id}`);
    assert.equal(b.x, CORNER_PAD_START, `${p.w} ${id}`);
    assert.equal(b.tight, true, `${p.w} ${id} is tight`);
    for (const o of l.boxes) if (o.id !== id) assert.equal(o.tight, false, `${p.w} ${o.id} fits`);
  }
  // a card that could fold but whose folded size is no narrower than the room stays whole, capped and tight
  const f = layoutCorner([{ id: "gym", w: 500, h: 60, alt: { w: 400, h: 60 } }], { width: 320 }).boxes[0];
  assert.deepEqual([f.compact, f.w, f.tight], [false, cornerRoom(320), true]);
  // Undo giving way is tight (the page has always capped it); Undo with its room is not
  const squeezed = layoutCorner([{ id: "add", w: 60, h: 60 }, { id: "undo", w: 400, h: 48, minW: 120 }], { width: 375 }).boxes.find((b) => b.id === "undo")!;
  assert.ok(squeezed.w < 400 && squeezed.tight);
  assert.equal(layoutCorner([{ id: "add", w: 60, h: 60 }, { id: "undo", w: 150, h: 48, minW: 120 }], { width: 375 }).boxes.find((b) => b.id === "undo")!.tight, false);
  // every real corner, every phone, every text size: tight exactly when the box is narrower than the item asked for
  for (const p of PHONES) for (const fs of SCALES) for (const sh of SHAPES) {
    const items = NAMES.map((id) => sizeOf(id, fs, p.w, sh));
    for (const b of layoutCorner(items, { width: p.w }).boxes) {
      const it = items.find((x) => x.id === b.id)!;
      assert.equal(b.tight, b.w < (b.compact ? it.alt!.w : it.w) - 0.5, `${p.w} wide, text ${fs}, ${b.id}`);
      if (b.id !== "undo" && b.id !== "lists") assert.equal(b.tight, false, `${p.w} wide, text ${fs}, ${b.id} fits its room`);
    }
  }
});

ok("review L9: the width an item asks for is its box, unless what flows in it is wider than the room", () => {
  assert.equal(cornerRoom(320), 320 - CORNER_PAD_START - CORNER_PAD_END);
  assert.equal(cornerRoom(10), 0);
  assert.equal(cornerAsk(56, 59, cornerRoom(320)), 56);     // the cog on the Do Not Disturb moon, a few px over: no place changes
  assert.equal(cornerAsk(294, 294, 294), 294);              // exactly the room: fits
  assert.equal(cornerAsk(294, 420, 294), 420);              // a line that cannot wrap: it asks for all of it
  const l = layoutCorner([{ id: "add", w: 60, h: 60 }, { id: "banner", w: cornerAsk(294, 420, 294), h: 48 }], { width: 320 });
  assert.equal(l.boxes.find((b) => b.id === "banner")!.tight, true);
});

ok("review L9: the page caps a too wide item at its box (max-width, like Undo) and keeps what it draws inside", () => {
  const dock = read("src/gos/cornerdock.ts");
  // measured: its box, or all of what flows in it when that is wider than the room (past either edge)
  assert.match(dock, /items\.push\(\{ id, w: cornerAsk\(w, w \+ overflowOf\(el\), room\), h \}\)/);
  assert.match(dock, /Math\.max\(0, el\.scrollWidth - el\.clientWidth\) \+ left/);
  assert.match(dock, /left = Math\.max\(left, -c\.offsetLeft\)/);
  // capped like Undo while tight, uncapped again once it fits; marked, and handed back on stop
  assert.match(dock, /const mw = flex \? `\$\{Math\.ceil\(b\.w\)\}px` : b\.tight \? `\$\{Math\.floor\(b\.w\)\}px` : "";/);
  assert.match(dock, /if \(k\.maxW !== mw\) \{ el\.style\.maxWidth = mw; k\.maxW = mw; \}/);
  assert.match(dock, /el\.toggleAttribute\("data-corner-tight", b\.tight\)/);
  assert.match(dock, /el\.removeAttribute\("data-corner-tight"\)/);
  const css = read("src/gos/corner.css");
  assert.match(css, /html\.gos\[data-gos-corner\] \[data-corner\]\[data-corner-tight\] \{ overflow: hidden; text-overflow: ellipsis; \}/);
});

ok("the same name twice counts once, and an item with no size is not there", () => {
  const l = layoutCorner([{ id: "add", w: 60, h: 60 }, { id: "add", w: 60, h: 60 }, { id: "new", w: 0, h: 48 }, { id: "dnd", w: 56, h: 0 }], { width: 375 });
  assert.deepEqual(l.boxes.map((b) => b.id), ["add"]);
  assert.equal(layoutCorner([], { width: 375 }).height, 0);
});

ok("any sizes at all (20,000 random corners): never an overlap, never outside the margins", () => {
  let seed = 189;
  const rnd = () => { seed = (seed * 1664525 + 1013904223) >>> 0; return seed / 4294967296; };
  const ids = [...NAMES, "x1", "x2", "x3"];
  for (let i = 0; i < 20000; i++) {
    const width = 280 + Math.floor(rnd() * 400);
    const room = width - CORNER_PAD_START - CORNER_PAD_END;
    const items: CornerItem[] = ids.filter(() => rnd() < 0.6).map((id) => {
      const w = 20 + rnd() * (rnd() < 0.15 ? room * 1.6 : 220), h = 20 + rnd() * 110;
      return { id, w, h, ...(rnd() < 0.3 ? { alt: { w: 20 + rnd() * 80, h: 20 + rnd() * 80 } } : {}), ...(id === "undo" ? { minW: 30 + rnd() * 200 } : {}) };
    });
    const l = layoutCorner(items, { width });
    assert.equal(l.boxes.length, items.length);
    const rects = cornerRects(l, 2000, 100);
    for (let a = 0; a < rects.length; a++) {
      assert.ok(rects[a].left >= CORNER_PAD_START - 0.01 && rects[a].right <= width - CORNER_PAD_END + 0.01, `case ${i}: ${rects[a].id} outside`);
      assert.ok(rects[a].bottom <= 1900 + 0.01, `case ${i}: ${rects[a].id} under the baseline`);
      for (let b = a + 1; b < rects.length; b++) assert.ok(!rectsMeet(rects[a], rects[b]), `case ${i}: ${rects[a].id} and ${rects[b].id} overlap`);
    }
    for (const b of l.boxes) assert.ok(b.y >= -0.01 && b.y + b.h <= l.height + 0.01, `case ${i}: ${b.id} sticks out of the corner's height`);
    // review L9: a box narrower than what its item asked for is marked tight (the page caps it there), and only that
    for (const b of l.boxes) {
      const it = items.find((x) => x.id === b.id)!;
      assert.equal(b.tight, b.w < (b.compact ? it.alt!.w : it.w) - 0.5, `case ${i}: ${b.id} tight`);
    }
  }
});

ok("the list's bottom padding is the corner's height plus the lift over the tab bar and some air", () => {
  assert.equal(cornerClear(0), 0);
  assert.equal(cornerClear(114), 114 + CORNER_LIFT + CORNER_AIR);
  assert.equal(cornerClear(59.2), 60 + CORNER_LIFT + CORNER_AIR);
});

// ---------- the page keeps its side of the contract ----------
ok("every corner item carries its stable hook, and nothing else pins itself there", () => {
  const layer = read("src/gos/GosLayer.tsx");
  for (const id of ["add", "new", "sleep", "dnd", "undo", "offline"]) assert.match(layer, new RegExp(`data-corner="${id}"`), `GosLayer: ${id}`);
  assert.match(read("src/fitness/FitnessPop.tsx"), /<FitMini ref=\{mini\} corner="gym"/);
  assert.match(read("src/fitness/FitMini.tsx"), /data-corner=\{corner\}/);
  assert.match(read("src/fitness/FitnessPop.tsx"), /cornerNow\(\);[^\n]*\n\s*void morph\(win\.current, mini\.current/);   // the card is placed before the window shrinks into it
  assert.match(read("src/views/ListPager.tsx"), /data-corner="lists"/);
  assert.match(read("src/views/NotesDock.tsx"), /data-corner="notes"/);
  const css = read("src/gos/corner.css");
  // one rule pins them all to the tray's baseline; the function moves them from there
  assert.match(css, /html\.gos\[data-gos-corner\] \[data-corner\]\s*\{[^}]*position: fixed !important;[^}]*bottom: var\(--gos-corner-base\) !important;/);
  assert.match(css, /--gos-corner-base: calc\(var\(--gos-dock-h\) \+ var\(--gos-bottom\) \+ 18px\)/);
  assert.equal(CORNER_LIFT, 18);
});

ok("the list, Plan, Inbox and pages of panels all end clear of the corner (the measured height)", () => {
  const css = read("src/gos/corner.css");
  assert.match(css, /\.gos-home \.tm-inner\s*\{[^}]*padding-bottom: var\(--gos-corner-clear/);
  assert.match(css, /\.gos-home \.tm-side\.tm-side\s*\{[^}]*padding-bottom: var\(--gos-corner-clear/);
  assert.match(css, /\.pp-page\s*\{[^}]*padding-bottom: var\(--gos-corner-clear/);
  const dock = read("src/gos/cornerdock.ts");
  assert.match(dock, /cornerClear\(/);
  assert.match(dock, /--gos-corner-clear/);
});

ok("motion: positions spring, Reduce motion gets none, and the hidden website copy is never measured", () => {
  const css = read("src/gos/corner.css");
  assert.match(css, /translate var\(--gos-corner-dur\) var\(--gos-corner-spring\)/);
  assert.match(css, /@media \(prefers-reduced-motion: reduce\)\s*\{[^@]*--gos-corner-dur: 0s/);
  const dock = read("src/gos/cornerdock.ts");
  assert.match(dock, /closest\("#root"\)/);
  // no timer and no frame loop: the dock only works when the page changes or an item changes size
  assert.doesNotMatch(dock, /setInterval\(/);
  // a change elsewhere on the page (the clock ticking, the list drawing itself again) does not wake it
  assert.match(dock, /const MATTERS = "\[data-corner\], \.tm-inner, \.tm-side, \.pp-page, \.gos-home, \.gos-dock";/);
  assert.match(dock, /mo = new MutationObserver\(changed\);/);
  // and only while the phone layer is drawn: nothing is measured during a background check
  assert.match(dock, /if \(!document\.querySelector\("\.gos-dock"\)\) return;/);
});

// ---------- only ONE offline sentence (the developer, 1.89 merge): link's line at the top of the list, or the corner's note ----------
const LINK_STATES: LinkState[] = ["hidden", "ok", "slow", "offline", "broken"];
ok("offline: the corner has no Offline note while link's line says it on the list, and has it wherever that line is not", () => {
  const NOW = Date.parse("2026-12-11T12:00:00Z");
  const facts = (p: Partial<LinkFacts>): LinkFacts => ({ open: true, role: "phone", online: true, onlineSince: NOW - 3_600_000, lastSyncAt: NOW - 20_000, syncError: null, errorSince: 0,
    refused: false, pending: 0, pendingSince: 0, live: "up", liveDownSince: 0, native: null, others: [], ...p });
  // What link's line says comes from its own rules (core/linkhealth.ts): offline is the state "offline", with its sentence.
  const off = linkHealth(facts({ online: false }), NOW);
  assert.equal(off.state, "offline");
  assert.equal(linkWords(off, NOW).line, OFFLINE_WORDS);
  // The list is on screen and the line says it: the corner gets no offline item.
  assert.equal(cornerOfflineNote(true, off.state, true), false);
  // Plan, Inbox, a page of panels, the Vault pages: the line is not on that pane, the note is there as in 1.88.
  assert.equal(cornerOfflineNote(true, off.state, false), true);
  // No line at all (a vault only on this device, a client, a layer without the line): the note, as in 1.88.
  const none = linkHealth(facts({ open: false, online: false }), NOW);
  assert.equal(none.state, "hidden");
  assert.equal(linkWords(none, NOW).line, "");
  assert.equal(cornerOfflineNote(true, none.state, true), true);
  assert.equal(cornerOfflineNote(true, null, true), true);
  assert.equal(cornerOfflineNote(true, undefined, true), true);
  // The shell knows before the page does: the line still reads synced, reconnecting or not syncing, so the note says it.
  for (const st of ["ok", "slow", "broken"] as LinkState[]) assert.equal(cornerOfflineNote(true, st, true), true, st);
  // Online: never a note, whatever the line shows.
  for (const st of [...LINK_STATES, null]) for (const list of [true, false]) assert.equal(cornerOfflineNote(false, st, list), false);
  // Offline, every state of the line on every pane: exactly one of the two sentences is on screen, never both, never none.
  for (const st of LINK_STATES) for (const list of [true, false]) {
    const lineSaysIt = list && linkWords({ ...off, state: st }, NOW).line === OFFLINE_WORDS;
    assert.equal(Number(lineSaysIt) + Number(cornerOfflineNote(true, st, list)), 1, `${st}, ${list ? "the list" : "another pane"}`);
  }
});

ok("offline on the list: with no note the corner is one row lower, so the list gets that room back", () => {
  for (const p of PHONES) for (const fs of SCALES) for (const sh of SHAPES) {
    const withNote = layoutCorner(ON_LIST.map((id) => sizeOf(id, fs, p.w, sh)), { width: p.w });
    const without = layoutCorner(ON_LIST.filter((id) => id !== "offline").map((id) => sizeOf(id, fs, p.w, sh)), { width: p.w });
    assert.ok(!without.boxes.some((b) => b.id === "offline"));
    assert.ok(without.height < withNote.height, `${p.w} wide, text ${fs}`);
    check(without, p, `${p.w} wide, text ${fs}, the list offline without the note`);
    // nothing else moves: every other item keeps its place
    for (const b of without.boxes) { const was = withNote.boxes.find((x) => x.id === b.id)!; assert.deepEqual([b.x, b.y, b.w, b.h], [was.x, was.y, was.w, was.h], `${b.id} moved`); }
  }
});

ok("the phone layer draws the note only from that rule, with link's own state and the pane on screen; no new words", () => {
  const layer = read("src/gos/GosLayer.tsx");
  assert.match(layer, /const linkLineNow = \(\) => linkStore\.get\(\)\.view\.state;/);
  assert.match(layer, /const linkLine = useSyncExternalStore\(linkStore\.subscribe, linkLineNow, linkLineNow\);/);
  // the list pane is the one that holds the line (the same test as the pane the layer draws)
  assert.match(layer, /const listShown = view !== "vault" && \(isPane\(view\) \? view === "list" : curPage\?\.kind !== "panels"\);/);
  assert.match(layer, /data-pane=\{isPane\(view\) \? view : curPage\?\.kind === "panels" \?/);
  assert.match(layer, /useHeld\(s\.status === "unlocked" && cornerOfflineNote\(!g\.online, linkLine, listShown\), NOTE_WAIT_MS\)/);
  assert.match(layer, /const \[offline, offlineOut\] = useLinger\(noteDue \? true : null\);/);
  // one note, drawn from that answer alone, with the 1.88 words
  assert.equal(layer.match(/data-corner="offline"/g)?.length, 1);
  assert.match(layer, /\{offline && <div className="gos-offline" data-corner="offline"[^>]*>Offline\. Your saved copy is open<\/div>\}/);
  // link's line sits inside the list's own scroller, which Plan, Inbox and the pages of panels slide off the screen
  const map = read("src/views/TaskMap.tsx");
  const inner = map.indexOf('<div className="tm-inner"'), line = map.indexOf("<LinkLine />"), views = map.indexOf("<TaskViews ");
  assert.ok(inner > 0 && line > inner && views > line);
  const css = read("src/gos/gos.css");
  assert.match(css, /\.gos-home\[data-pane="plan"\] \{ --gos-shift: 100%; \}/);
  assert.match(css, /\.gos-home\[data-pane="inbox"\] \{ --gos-shift: -100%; \}/);
  assert.match(css, /html\.gos \.gos-home \.tm-scroll \{[^}]*translate3d\(calc\(var\(--gos-shift\) \+ var\(--gos-drag\)\), 0, 0\)/);
  assert.match(read("src/gos/phonepages.css"), /\.gos-home\[data-pane="panels-l"\] \{ --gos-shift: 300%; \}/);
});

console.log(`\n${n} tests passed`);
