// Master 1.90 Timeline widgets: the drag's decisions, pure (views/TimelineWidgets.tsx draws them; tests/twdrag.test.ts proves them).
// One rule (the manager's review, 13 Dec 2026, option b): letting go COMMITS at once, in the same step (one op, the Timelines
// panel closes, every flag is cleared); what follows is a purely visual settle that can change nothing. Before letting go, Esc,
// the window losing focus, the Tab list closing or a cancelled pointer RESTORE everything (the page it started on, the panel back,
// nothing saved) and clear every flag. After either, the drag is over: any later key, blur or pointer event does nothing.
// The drag belongs to the pointer that started it: another pointer's moves, ups and cancels are ignored. The keyboard placement
// (Enter on a handle) has no pointer; only its own keys move, change the page, put it down or cancel it.

export type DragSrc = { from: "panel" | "map"; tl: string; wid?: string };
export type DragState =
  | { s: "idle" }
  | { s: "pressed"; pid: number; x: number; y: number; src: DragSrc; page: string }
  | { s: "dragging"; pid: number | null; src: DragSrc; startPage: string; page: string; x: number; y: number; token: number };

export type DragEvent =
  | { t: "press"; pid: number; x: number; y: number; src: DragSrc; page: string }
  | { t: "move"; pid: number; x: number; y: number }
  | { t: "up"; pid: number; x: number; y: number }
  | { t: "pcancel"; pid: number }
  | { t: "esc" } | { t: "blur" } | { t: "hidden" }
  | { t: "page"; page: string }                         // the page showing changed (a dwell on an edge or a dot, Page Up or Down)
  | { t: "key"; src: DragSrc; x: number; y: number; page: string }   // Enter on a handle: the keyboard placement starts
  | { t: "nudge"; dx: number; dy: number }              // an arrow key while placing by keyboard
  | { t: "enter" };                                     // Enter while placing by keyboard: put it down

export type DragEffect =
  | { e: "begin"; src: DragSrc; kb: boolean; x: number; y: number }   // draw the card in hand, fade the panel, the lift sound
  | { e: "follow"; x: number; y: number }                            // the card follows; page edges and dots light up
  | { e: "commit"; src: DragSrc; page: string; x: number; y: number } // one op, the panel closes, the place sound
  | { e: "restore"; src: DragSrc; startPage: string }                // back to the start page, the panel back, nothing saved
  | { e: "clear" };                                                   // every flag off: hints, edges, dots, body class, the hint line

/** How far a press must move before it is a drag. */
export const DRAG_SLOP = 4;
const IDLE: DragState = { s: "idle" };
let tokens = 0;

export function dragStep(st: DragState, ev: DragEvent): [DragState, DragEffect[]] {
  switch (ev.t) {
    case "press":
      if (st.s !== "idle") return [st, []];
      return [{ s: "pressed", pid: ev.pid, x: ev.x, y: ev.y, src: ev.src, page: ev.page }, []];
    case "key":
      if (st.s !== "idle") return [st, []];
      return [{ s: "dragging", pid: null, src: ev.src, startPage: ev.page, page: ev.page, x: ev.x, y: ev.y, token: ++tokens }, [{ e: "begin", src: ev.src, kb: true, x: ev.x, y: ev.y }]];
    case "move": {
      if (st.s === "pressed" && ev.pid === st.pid) {
        if (Math.hypot(ev.x - st.x, ev.y - st.y) < DRAG_SLOP) return [st, []];
        return [{ s: "dragging", pid: st.pid, src: st.src, startPage: st.page, page: st.page, x: ev.x, y: ev.y, token: ++tokens }, [{ e: "begin", src: st.src, kb: false, x: ev.x, y: ev.y }, { e: "follow", x: ev.x, y: ev.y }]];
      }
      if (st.s === "dragging" && st.pid !== null && ev.pid === st.pid) return [{ ...st, x: ev.x, y: ev.y }, [{ e: "follow", x: ev.x, y: ev.y }]];
      return [st, []];
    }
    case "page":
      if (st.s !== "dragging") return [st, []];
      return [{ ...st, page: ev.page }, []];
    case "nudge":
      if (st.s !== "dragging" || st.pid !== null) return [st, []];
      return [{ ...st, x: st.x + ev.dx, y: st.y + ev.dy }, [{ e: "follow", x: st.x + ev.dx, y: st.y + ev.dy }]];
    case "up":
      if (st.s === "pressed" && ev.pid === st.pid) return [IDLE, []];   // a click, not a drag
      if (st.s !== "dragging" || st.pid === null || ev.pid !== st.pid) return [st, []];
      return [IDLE, [{ e: "clear" }, { e: "commit", src: st.src, page: st.page, x: ev.x, y: ev.y }]];
    case "enter":
      if (st.s !== "dragging" || st.pid !== null) return [st, []];
      return [IDLE, [{ e: "clear" }, { e: "commit", src: st.src, page: st.page, x: st.x, y: st.y }]];
    case "pcancel":
      if (st.s === "pressed" && ev.pid === st.pid) return [IDLE, []];
      if (st.s !== "dragging" || st.pid === null || ev.pid !== st.pid) return [st, []];
      return [IDLE, [{ e: "clear" }, { e: "restore", src: st.src, startPage: st.startPage }]];
    case "esc": case "blur": case "hidden":
      if (st.s === "pressed") return [IDLE, []];
      if (st.s !== "dragging") return [st, []];
      return [IDLE, [{ e: "clear" }, { e: "restore", src: st.src, startPage: st.startPage }]];
  }
}
export const isDragging = (st: DragState) => st.s === "dragging";
