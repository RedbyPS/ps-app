// The page side of the phone's bottom corner (Master 1.89; the rules are gos/corner.ts, the looks gos/corner.css).
// Finds every element with the hook data-corner="<name>" (the add button, Do Not Disturb, Sleep, the Gym card, the
// New pill, Undo, the list dots, the Offline note, Notes on the Vault pages), measures it, asks layoutCorner where it
// goes and moves it there with `translate` (the compositor's work: no layout while it glides). It also tells the list,
// the Plan and Inbox panes, a page of panels and the Vault pages how much room to leave at their end, so the last row
// always scrolls clear of the corner.
//
// When it works: only when the corner itself changes. A corner item (or one of the boxes that keep clear of it) comes
// or goes, the pane changes, or an item changes size (a ResizeObserver on the items themselves). Anything else on the
// page, the clock ticking, the list drawing itself again, is looked at for a moment and left alone. No timer and no
// frame loop: a still list costs nothing (gos/calm.ts).
// What it never does: measure inside the website's copy under the home screen (that copy is skipped by the browser
// until Vault is picked; a look at it would lay all of it out, the 1 Nov 2026 freeze).
//
// Hooks an item may carry inside: data-corner-more (the part that folds away when the row is tight, the Gym card's
// and the Asleep pill's words) and data-corner-flex (the part that shrinks, Undo's title).
// Any other item that is wider than the room (review L9: very large text on a 320 px screen, or an item another stream
// adds) is capped at the box the layout gives it, like Undo, and marked data-corner-tight: what it draws stays inside
// that box (corner.css) instead of running past the screen's edge.
import { cornerAsk, cornerClear, cornerRoom, cornerRule, layoutCorner, type CornerItem } from "./corner";

type Size = { w: number; h: number };
interface Known { full: Size | null; folded: Size | null; moreW: number; t: string; maxW: string; busy: number }
/** How long a fold or an unfold glides (corner.css, the Gym card's max-width). While it does, the item's size on
 *  screen is in between: the sizes known from before are used and nothing is measured. */
const FOLD_MS = 400;
let known = new WeakMap<HTMLElement, Known>();
const watched = new Set<HTMLElement>();
let fresh: HTMLElement[] = [];
let running = false, raf = 0, rafOn = 0;
let mo: MutationObserver | null = null, ro: ResizeObserver | null = null;
/** How often it worked and how long that took, for the checks (v189/goscorner). */
export const cornerStats = { passes: 0, ms: 0 };

const CLEAR = "--gos-corner-clear";
const kick = () => { if (running && !raf) raf = requestAnimationFrame(pass); };
/** What a change on the page must touch to matter here: a corner item, a box that keeps clear of the corner, or the
 *  phone layer itself coming or going. */
const MATTERS = "[data-corner], .tm-inner, .tm-side, .pp-page, .gos-home, .gos-dock";
const matters = (n: Node) => n.nodeType === 1 && ((n as Element).matches(MATTERS) || !!(n as Element).querySelector(MATTERS));
function changed(list: MutationRecord[]) {
  for (const m of list) {
    if (m.type === "attributes") { kick(); return; }   // the pane changed, or a hook was put on or taken off
    for (const n of m.addedNodes) if (matters(n)) { kick(); return; }
    for (const n of m.removedNodes) if (matters(n)) { kick(); return; }
  }
}

/** How far what flows in an item runs past its own box: past the right edge (scrollWidth), or past the left edge (a row
 *  packed to its end, which scrollWidth does not count). Offsets, so a scale or a glide on the way changes nothing. */
function overflowOf(el: HTMLElement): number {
  let left = 0;
  for (const c of el.children) if (c instanceof HTMLElement) left = Math.max(left, -c.offsetLeft);
  return Math.max(0, el.scrollWidth - el.clientWidth) + left;
}

function pass() {
  raf = 0;
  if (!running) return;
  const t0 = performance.now();
  try { place(); } catch (e) {
    // Never leave the corner half done: stop, and the rules each item had before take over again (corner.css).
    try { console.warn("Master corner: stopped", e); } catch { /* no console */ }
    stop();
  }
  cornerStats.passes++; cornerStats.ms += performance.now() - t0;
}

function place() {
  // Only while the phone layer is drawn (its navbar is there). During a background check or on the sign in screen there
  // is no corner, and nothing on the page is measured for it.
  if (!document.querySelector(".gos-dock")) return;
  const home = document.querySelector<HTMLElement>(".gos-home");
  const panels = !!home && (home.dataset.pane || "").startsWith("panels");   // a page of panels: the list dots are unseen there
  for (const el of watched) if (!el.isConnected) { ro?.unobserve(el); watched.delete(el); }
  const width = document.documentElement.clientWidth;
  if (!width) return;   // a page with no width yet: nothing to lay out on
  const room = cornerRoom(width);
  const els = new Map<string, HTMLElement>();
  const items: CornerItem[] = [];
  for (const el of document.querySelectorAll<HTMLElement>("[data-corner]")) {
    const id = el.dataset.corner;
    if (!id || els.has(id)) continue;
    if (home && el.closest("#root")) continue;
    if (!watched.has(el)) { watched.add(el); ro?.observe(el); }
    if (id === "lists" && panels) continue;
    const w = el.offsetWidth, h = el.offsetHeight;
    if (!w || !h) continue;   // not drawn (Sleep switched off, a hidden twin)
    const k = known.get(el) ?? { full: null, folded: null, moreW: -1, t: "", maxW: "", busy: 0 };
    known.set(el, k);
    const more = el.querySelector<HTMLElement>("[data-corner-more]");
    const flex = el.querySelector<HTMLElement>("[data-corner-flex]");
    if (more) {
      // It can fold. Both sizes are needed to choose; the other one is read only when this one changed, with its own
      // glide switched off for the read (nothing is drawn in between, so nothing shows).
      const folded = el.hasAttribute("data-corner-compact"), mw = more.offsetWidth;
      const cur = folded ? k.folded : k.full;
      const gliding = !!k.full && !!k.folded && performance.now() < k.busy;
      if (!gliding && (!k.full || !k.folded || !cur || cur.w !== w || cur.h !== h || k.moreW !== mw)) {
        el.style.transition = "none";
        const now = { w: el.offsetWidth, h: el.offsetHeight };
        el.toggleAttribute("data-corner-compact", !folded);
        const other = { w: el.offsetWidth, h: el.offsetHeight };
        el.toggleAttribute("data-corner-compact", folded);
        void el.offsetWidth;
        el.style.transition = "";
        k.full = folded ? other : now;
        k.folded = folded ? now : other;
        k.moreW = mw;
      }
      items.push({ id, w: k.full!.w, h: k.full!.h, alt: k.folded! });
    } else if (flex) {
      const fixed = w - flex.offsetWidth, text = flex.scrollWidth + 1;
      items.push({ id, w: fixed + text, h, minW: fixed + Math.min(text, 44) });
    } else items.push({ id, w: cornerAsk(w, w + overflowOf(el), room), h });
    els.set(id, el);
  }

  const layout = layoutCorner(items, { width });
  let n = 0;
  for (const b of layout.boxes) {
    const el = els.get(b.id)!, k = known.get(el)!;
    if (el.hasAttribute("data-corner-compact") !== b.compact) {
      el.toggleAttribute("data-corner-compact", b.compact);
      // Seen already: it glides to its other size. One more look once that is over, in case its words changed meanwhile.
      if (el.hasAttribute("data-corner-on")) { k.busy = performance.now() + FOLD_MS; window.setTimeout(kick, FOLD_MS + 30); }
    }
    // An item packed from the right hangs on its right edge (corner.css), so when it folds or opens it grows and
    // shrinks to the left and its own place does not change at all. The others hang on their left edge.
    const end = cornerRule(b.id).align === "end";
    if ((el.dataset.cornerSide === "end") !== end) el.dataset.cornerSide = end ? "end" : "start";
    const t = `${end ? Math.round(b.x + b.w) - width : Math.round(b.x)}px ${-Math.round(b.y)}px`;
    if (k.t !== t) { el.style.translate = t; k.t = t; }
    // Undo always, any other item only while it is wider than the room: no wider than its box.
    const flex = !!el.querySelector("[data-corner-flex]");
    const mw = flex ? `${Math.ceil(b.w)}px` : b.tight ? `${Math.floor(b.w)}px` : "";
    if (k.maxW !== mw) { el.style.maxWidth = mw; k.maxW = mw; }
    if (el.hasAttribute("data-corner-tight") !== b.tight) el.toggleAttribute("data-corner-tight", b.tight);
    // New here: placed now, unseen, with no glide from nowhere; shown (and free to glide) from the next frame.
    if (!el.hasAttribute("data-corner-on") && !fresh.includes(el)) { el.style.setProperty("--gos-corner-i", String(n++)); fresh.push(el); }
  }
  if (fresh.length && !rafOn) rafOn = requestAnimationFrame(() => {
    rafOn = 0;
    for (const el of fresh) if (el.isConnected) el.setAttribute("data-corner-on", "");
    fresh = [];
  });

  // The room every scroller under the corner leaves at its end. Set on those boxes only, and only when it changed
  // (a value on the page root would restyle the whole page).
  const clear = cornerClear(layout.height), v = clear ? `${clear}px` : "";
  const boxes = home ? [...home.querySelectorAll<HTMLElement>(".tm-inner, .tm-side"), ...document.querySelectorAll<HTMLElement>(".pp-page")] : [document.getElementById("root")];
  for (const el of boxes) {
    if (!el || el.style.getPropertyValue(CLEAR) === v) continue;
    if (v) el.style.setProperty(CLEAR, v); else el.style.removeProperty(CLEAR);
  }
}

/** Place everything this instant. For a caller about to aim at a corner item in the same breath it appeared (the
 *  Fitness window shrinking into its card, fitness/FitnessPop.tsx): after this its place on screen is the final one. */
export function cornerNow() {
  if (!running) return;
  if (raf) { cancelAnimationFrame(raf); raf = 0; }
  pass();
}

function stop() {
  if (!running) return;
  running = false;
  mo?.disconnect(); ro?.disconnect(); mo = ro = null;
  removeEventListener("resize", kick);
  if (raf) cancelAnimationFrame(raf);
  if (rafOn) cancelAnimationFrame(rafOn);
  raf = rafOn = 0; fresh = []; watched.clear(); known = new WeakMap();
  delete document.documentElement.dataset.gosCorner;
  // Hand every item back to the rules it had before.
  for (const el of document.querySelectorAll<HTMLElement>("[data-corner]")) {
    el.style.translate = ""; el.style.maxWidth = ""; el.style.removeProperty("--gos-corner-i");
    el.removeAttribute("data-corner-on"); el.removeAttribute("data-corner-compact"); el.removeAttribute("data-corner-side"); el.removeAttribute("data-corner-tight");
  }
  for (const el of document.querySelectorAll<HTMLElement>(".gos-home .tm-inner, .gos-home .tm-side, .pp-page, #root")) el.style.removeProperty(CLEAR);
}

/** Start laying the corner out (the phone layer, while it is drawn). Returns the way to stop. */
export function startCornerDock(): () => void {
  if (running) return stop;
  if (typeof document === "undefined" || typeof ResizeObserver === "undefined" || typeof MutationObserver === "undefined") return () => {};
  if (typeof CSS === "undefined" || !CSS.supports?.("translate", "1px 1px")) return () => {};   // an old browser keeps the old places
  running = true;
  document.documentElement.dataset.gosCorner = "";
  ro = new ResizeObserver(kick);
  mo = new MutationObserver(changed);
  mo.observe(document.body, { childList: true, subtree: true, attributes: true, attributeFilter: ["data-pane", "data-corner"] });
  addEventListener("resize", kick);
  pass();
  return stop;
}
