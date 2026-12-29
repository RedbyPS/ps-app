// Run: node --experimental-strip-types tests/twdrag.test.ts
// Master 1.90 Timeline widgets, the drag's decisions (core/twdrag.ts), driven through a stand in for the view that keeps what the real
// one changes: the flags (the page edge and dot hints, the body class, the hint line), the Timelines panel (stepped aside or not,
// open or closed), the page showing and the saved widgets (through core/timelinewidgets.ts applyWidgetOp, as the main window does).
// The rule (option b, accepted 13 Dec 2026): letting go commits at once; Esc, blur, the Tab list closing or a cancelled pointer
// before that restore everything; after either, nothing can change it; only the pointer that started it counts.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { DRAG_SLOP, dragStep, type DragEvent, type DragSrc, type DragState } from "../src/core/twdrag.ts";
import { applyWidgetOp, type Widgets } from "../src/core/timelinewidgets.ts";

let n = 0;
const ok = (name: string, fn: () => void) => { fn(); n++; console.log("ok -", name); };
const PANEL: DragSrc = { from: "panel", tl: "wed" };
const AT = "2026-12-13T09:00:00.000Z";

/** The stand in view: what the real TimelineWidgets.tsx does for each effect. */
function view(start: { page?: string; widgets?: Widgets; panelOpen?: boolean } = {}) {
  const v = { st: { s: "idle" } as DragState, flags: new Set<string>(), lifted: false, panelOpen: start.panelOpen ?? true, page: start.page ?? "main",
    widgets: { ...(start.widgets ?? {}) } as Widgets, saves: 0, sounds: [] as string[], log: [] as string[] };
  const send = (ev: DragEvent) => {
    const [next, fx] = dragStep(v.st, ev);
    v.st = next;
    for (const f of fx) {
      v.log.push(f.e);
      if (f.e === "begin") { v.flags.add("body"); if (f.kb) v.flags.add("hint"); if (f.src.from === "panel") v.lifted = true; v.sounds.push("tlw-lift"); }
      else if (f.e === "follow") { if (f.x > 1300) v.flags.add("edge-hot"); else v.flags.delete("edge-hot"); v.flags.add("listDragHint"); }
      else if (f.e === "clear") v.flags.clear();
      else if (f.e === "commit") {
        const had = Object.entries(v.widgets).find(([, w]) => w.tl === f.src.tl);
        const op = had ? { op: "move" as const, id: had[0], page: f.page, x: 0.5, y: 0.5 } : { op: "place" as const, id: "tw0000000001", tl: f.src.tl, page: f.page, x: 0.5, y: 0.5 };
        const next2 = applyWidgetOp(v.widgets, op, AT);
        if (next2) { v.widgets = next2; v.saves++; }
        if (f.src.from === "panel") { v.panelOpen = false; v.lifted = false; }
        v.sounds.push("tlw-place");
      } else if (f.e === "restore") { v.page = f.startPage; v.lifted = false; }
    }
  };
  return { v, send, page: (p: string) => { v.page = p; send({ t: "page", page: p }); } };
}
const startDrag = (x: ReturnType<typeof view>, pid = 1, src = PANEL) => {
  x.send({ t: "press", pid, x: 100, y: 100, src, page: x.v.page });
  x.send({ t: "move", pid, x: 100 + DRAG_SLOP + 1, y: 100 });
};
const clean = (x: ReturnType<typeof view>) => {
  assert.equal(x.v.st.s, "idle");
  assert.deepEqual([...x.v.flags], [], "every flag cleared");
  assert.equal(x.v.lifted, false, "the Timelines panel is not left stepped aside");
};

ok("a press that does not move 4 px is a click: nothing starts, nothing is saved", () => {
  const x = view();
  x.send({ t: "press", pid: 1, x: 100, y: 100, src: PANEL, page: "main" });
  x.send({ t: "move", pid: 1, x: 102, y: 101 });
  x.send({ t: "up", pid: 1, x: 102, y: 101 });
  assert.deepEqual(x.v.log, []);
  clean(x);
  assert.equal(x.v.saves, 0);
});
ok("drag and let go: committed at once on the page showing, the panel closes, flags cleared, one save", () => {
  const x = view();
  startDrag(x);
  assert.equal(x.v.lifted, true);
  x.send({ t: "move", pid: 1, x: 1400, y: 300 });
  x.page("plans01");
  x.send({ t: "move", pid: 1, x: 420, y: 290 });
  x.send({ t: "up", pid: 1, x: 420, y: 290 });
  clean(x);
  assert.equal(x.v.saves, 1);
  assert.equal(x.v.widgets.tw0000000001.page, "plans01");
  assert.equal(x.v.panelOpen, false);
  assert.deepEqual(x.v.sounds, ["tlw-lift", "tlw-place"]);
});
for (const how of ["esc", "blur", "hidden"] as const) {
  ok(`${how} during the lift: back on the page it started on, the panel back, nothing saved, flags cleared; a later let go does nothing`, () => {
    const x = view({ widgets: {} });
    startDrag(x);
    x.send({ t: "move", pid: 1, x: 1400, y: 300 });
    x.page("plans01");
    x.send({ t: how });
    clean(x);
    assert.equal(x.v.page, "main");
    assert.equal(x.v.panelOpen, true);
    assert.equal(x.v.saves, 0);
    assert.deepEqual(x.v.widgets, {});
    x.send({ t: "up", pid: 1, x: 420, y: 290 });
    assert.equal(x.v.saves, 0, "the release after Esc saves nothing");
    clean(x);
  });
  ok(`${how} during the settle (after letting go): the drop stands, nothing more happens`, () => {
    const x = view();
    startDrag(x);
    x.send({ t: "up", pid: 1, x: 420, y: 290 });
    const after = JSON.stringify(x.v.widgets), logLen = x.v.log.length;
    x.send({ t: how });
    assert.equal(JSON.stringify(x.v.widgets), after);
    assert.equal(x.v.log.length, logLen, "no effect at all");
    assert.equal(x.v.saves, 1);
    clean(x);
  });
}
ok("a cancelled pointer (the one dragging) puts it back; another pointer's cancel, move or up is ignored", () => {
  const x = view();
  startDrag(x, 7);
  x.send({ t: "move", pid: 8, x: 900, y: 900 });
  x.send({ t: "up", pid: 8, x: 900, y: 900 });
  x.send({ t: "pcancel", pid: 8 });
  assert.equal(x.v.st.s, "dragging", "still the first pointer's drag");
  assert.equal(x.v.saves, 0);
  x.send({ t: "pcancel", pid: 7 });
  clean(x);
  assert.equal(x.v.saves, 0);
  const y = view();
  startDrag(y, 7);
  y.send({ t: "up", pid: 9, x: 1, y: 1 });
  y.send({ t: "up", pid: 7, x: 500, y: 400 });
  assert.equal(y.v.saves, 1, "only its own pointer lets go");
  clean(y);
});
ok("a second press while dragging is ignored", () => {
  const x = view();
  startDrag(x, 1);
  x.send({ t: "press", pid: 2, x: 5, y: 5, src: { from: "map", tl: "mia", wid: "twaaaaaaaaaa" }, page: "main" });
  x.send({ t: "move", pid: 2, x: 50, y: 50 });
  assert.equal((x.v.st as { pid: number }).pid, 1);
  x.send({ t: "up", pid: 1, x: 500, y: 400 });
  assert.deepEqual(Object.values(x.v.widgets).map((w) => w.tl), ["wed"]);
  clean(x);
});
ok("keyboard: Enter starts, arrows move, a mouse release does not drop it, Enter puts it down, Esc puts it back", () => {
  const x = view();
  x.send({ t: "key", src: PANEL, x: 720, y: 450, page: "main" });
  assert.equal(x.v.flags.has("hint"), true);
  x.send({ t: "nudge", dx: 48, dy: 0 });
  x.send({ t: "up", pid: 1, x: 0, y: 0 });
  x.send({ t: "move", pid: 1, x: 0, y: 0 });
  assert.equal(x.v.st.s, "dragging");
  assert.deepEqual([(x.v.st as { x: number }).x, (x.v.st as { y: number }).y], [768, 450]);
  x.page("plans01");
  x.send({ t: "enter" });
  clean(x);
  assert.equal(x.v.widgets.tw0000000001.page, "plans01");
  const y = view();
  y.send({ t: "key", src: PANEL, x: 720, y: 450, page: "main" });
  y.page("plans01");
  y.send({ t: "esc" });
  clean(y);
  assert.deepEqual([y.v.page, y.v.saves, y.v.panelOpen], ["main", 0, true]);
});
ok("moving a placed card to another page: one move, the same widget, no second one", () => {
  const x = view({ widgets: { tw0000000009: { tl: "wed", page: "main", x: 0.1, y: 0.1, every: "daily", time: "09:00", main: "days", remSince: AT, changed: AT } }, panelOpen: false });
  startDrag(x, 1, { from: "map", tl: "wed", wid: "tw0000000009" });
  x.page("plans01");
  x.send({ t: "up", pid: 1, x: 300, y: 300 });
  assert.deepEqual(Object.keys(x.v.widgets), ["tw0000000009"]);
  assert.equal(x.v.widgets.tw0000000009.page, "plans01");
  assert.equal(x.v.widgets.tw0000000009.every, "daily", "a move keeps its reminders");
  clean(x);
});
ok("every way out clears the flags exactly once and leaves nothing for a later event to act on", () => {
  const ends: DragEvent[] = [{ t: "up", pid: 1, x: 1, y: 1 }, { t: "esc" }, { t: "blur" }, { t: "hidden" }, { t: "pcancel", pid: 1 }];
  for (const end of ends) {
    const x = view();
    startDrag(x);
    x.send(end);
    assert.equal(x.v.log.filter((e) => e === "clear").length, 1, end.t);
    const len = x.v.log.length;
    for (const later of ends) x.send(later);
    x.send({ t: "page", page: "zzzz0001" });
    assert.equal(x.v.log.length, len, `${end.t}: nothing after the end`);
    clean(x);
  }
});
ok("no em or en dashes in the drag files", () => {
  for (const f of ["core/twdrag.ts", "views/TimelineWidgets.tsx", "views/timelinewidgets.css", "tlwatch.ts"]) assert.equal(/[–—]/.test(readFileSync(new URL(`../src/${f}`, import.meta.url), "utf8")), false, f);
});

console.log(`\n${n} checks passed`);
