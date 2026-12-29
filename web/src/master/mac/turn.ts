// The change from one Mac design to the other, on the Tab list's page: in one step, about 200 ms, calm. The browser keeps a picture of
// the old design and the whole new one is built behind it in a single turn (one style change, one React draw), so no frame ever holds
// half of each. Then the tasks glide from their old place to their new one and take their new look on the way, what only the old design
// has fades out, and only then what the new one has fades in. So the tasks are there in every frame, and nothing is drawn twice. With Reduce Motion, during a drag, or where the browser cannot: the same single step, no animation.
// Nothing is mounted again but the two designs' own parts, so everything open, typed, running or half done goes on. What needs a hand
// is here: the scroll place, the cursor, and a panel that shows somewhere else in the other design.
import { flushSync } from "react-dom";
import { relayoutNow, tucked } from "../../ui/relayout";
import { macDesign, macDesignDue, setMacTurner } from "./on";
import { paneNow, sayTurn, setPane, type PaneId } from "./store";

export const TURN_MS = 200;
const LIST = ".tm-overlay:not(.tm-docked):not(.en-pic)";   // en-pic: a small picture of a panel (views/editpics.ts)
const one = <T extends HTMLElement = HTMLElement>(s: string) => document.querySelector<T>(`${LIST} ${s}`);
const all = (s: string) => [...document.querySelectorAll<HTMLElement>(s.split(",").map((x) => `${LIST} ${x.trim()}`).join(","))];
const PANE_OF: Record<string, PaneId> = { meetings: "meetings", clocks: "clocks", screentime: "screentime", mail: "inbox", newtasks: "inbox", overdue: "inbox", squadp1: "inbox", leftovers: "inbox" };
const field = (e: Element | null): e is HTMLInputElement | HTMLTextAreaElement => e instanceof HTMLInputElement || e instanceof HTMLTextAreaElement;

/** What is open in the old design that the new one shows in its pane. What is being typed in counts first. */
function openPanel(): PaneId | null {
  const slot = document.activeElement?.closest<HTMLElement>(`${LIST} .ed-slot:not(.ed-moved)`)?.dataset.slot;
  if (slot && PANE_OF[slot] && (field(document.activeElement) || (document.activeElement as HTMLElement).isContentEditable)) return PANE_OF[slot];
  if (one(".tm-menu-pop")) return "more";
  if (one(".tm-tr [data-slot='screentime']:not(.ed-moved) .tm-st.open")) return "screentime";
  if (one(".tm-side [data-slot='clocks']:not(.ed-moved) .tm-ckdock.open")) return "clocks";
  return null;
}

// ---------- the cursor ----------
type Hold = { el: HTMLElement; from: number | null; to: number | null; title: string | null };
const TITLE = ".tm-title-edit", USUAL = new Set(["Mission agenda", "Today"]);
function holdCursor(): Hold | null {
  const el = document.activeElement as HTMLElement | null;
  if (!el || el === document.body) return null;
  if (field(el)) { let from: number | null = null, to: number | null = null; try { from = el.selectionStart; to = el.selectionEnd; } catch { /* a kind with no cursor */ } return { el, from, to, title: null }; }
  if (el.matches(TITLE)) { const s = getSelection(), r = s?.rangeCount ? s.getRangeAt(0) : null; return { el, from: r?.startOffset ?? null, to: r?.endOffset ?? null, title: el.textContent }; }
  return { el, from: null, to: null, title: null };
}
function giveCursor(h: Hold | null) {
  if (!h) return;
  // The headline is drawn in another place in each design: the words typed so far and the cursor go with it.
  const el = h.title !== null && !h.el.isConnected ? one(TITLE) : h.el;
  if (!el?.isConnected) return;
  if (h.title !== null && el !== h.el && !USUAL.has(h.title)) el.textContent = h.title;
  if (document.activeElement !== el) el.focus({ preventScroll: true });
  if (h.from === null) return;
  try {
    if (field(el)) { if (el.selectionStart !== h.from || el.selectionEnd !== h.to) el.setSelectionRange(h.from, h.to); }
    else if (h.title !== null && el.firstChild) { const n = el.firstChild, len = n.textContent?.length ?? 0, s = getSelection(); s?.setBaseAndExtent(n, Math.min(h.from, len), n, Math.min(h.to ?? h.from, len)); }
  } catch { /* the field is gone */ }
}

// ---------- the scroll place ----------
let lastTop: { from: number; to: number } | null = null;   // straight back again: exactly where he was
type Place = { sc: HTMLElement; top: number; row: HTMLElement | null; y: number } | null;
const seen = (e: HTMLElement) => { const r = e.getBoundingClientRect(); return r.width > 3 && r.height > 3 && r.bottom > 0 && r.top < innerHeight && r.right > 0 && r.left < innerWidth ? r : null; };
function holdPlace(): Place {
  const sc = one(".tm-scroll");
  if (!sc) return null;
  const rows = all(".tm-scroll .tm-row"), typed = document.activeElement?.closest<HTMLElement>(".tm-row") ?? null;
  const row = typed && rows.includes(typed) && seen(typed) ? typed : rows.find((e) => { const r = seen(e); return !!r && r.top >= 90; }) ?? null;
  return { sc, top: sc.scrollTop, row, y: row?.getBoundingClientRect().top ?? 0 };
}
function givePlace(p: Place) {
  if (!p) return;
  if (p.top > 0) {
    if (lastTop && Math.abs(lastTop.to - p.top) < 1) p.sc.scrollTop = lastTop.from;
    else if (p.row?.isConnected) p.sc.scrollTop += p.row.getBoundingClientRect().top - p.y;
  } else p.sc.scrollTop = 0;
  lastTop = { from: p.top, to: p.sc.scrollTop };
}

// ---------- one step ----------
function step(flip: () => void) {
  if (!macDesignDue()) return;   // switched twice in one breath: there is nothing left to change
  const root = document.documentElement, toNew = !macDesign(), pane = toNew ? openPanel() : paneNow();
  const cursor = holdCursor(), place = holdPlace(), was = new Set(document.getAnimations?.() ?? []);
  root.dataset.mmTurn = "";   // no colour or size creeps from one design to the other on its own (mac.css)
  flushSync(() => { flip(); setPane(toNew ? pane : null); sayTurn({ toNew, pane }); });
  // Everything that measures itself measures now, and what that draws is drawn now.
  flushSync(() => { relayoutNow(); window.dispatchEvent(new Event("resize")); });
  giveCursor(cursor); givePlace(place);
  // Entrances belong to opening something, not to this: they are over at once. What runs for ever goes on, and
  // so does what a part of the list plays by script (the light round the Priority 1 frame).
  for (const a of document.getAnimations?.() ?? []) if (!was.has(a) && !(a.constructor === Animation)) { const end = Number(a.effect?.getComputedTiming().endTime); if (Number.isFinite(end) && end < 3000) try { a.finish(); } catch { /* it has no end */ } }
  void root.offsetWidth;
}
const settle = () => { requestAnimationFrame(() => requestAnimationFrame(() => { delete document.documentElement.dataset.mmTurn; })); };

// ---------- the pictures ----------
// Not named: the glass bar at the top (a picture of glass has nothing behind it to blur, so it would change shade at the end) and the
// dark sheet behind the rail (it goes with the background, all the way through).
const POPS = "[role='dialog']:not(.tm-overlay), [role='alertdialog'], [aria-modal='true']:not(.tm-overlay), .dx-layer, .clw-layer, .rb-layer, .nt-layer, .tm-add-layer, .gs-layer, .ov-track, .tm-ctx, .tm-ctx-ed, .cd-menu, .tm-eod-ask, .p1c-menu, .dnd-menu, .sc-menu, .gs-pop, .tm-isl-menu, .tm-tl-panel, .tm-endday, .slp-cust-layer, .nt-pop, .tm-add-win, dialog[open]";
const OLD_PARTS = ".tm-side.tm-left, .tm-side.tm-right, .tm-tr, .ed-corner, .tm-head, .rt-daybar, .tm-sec-h, .tl-strip, .tl-dots, .tm-done-bar, .slp-end";
const NEW_PARTS = ".mm-rail, .mm-pane, .tm-side.tm-left, .tm-side.tm-right, .tm-tr, .tm-glass-wrap, .mm-top, .rt-daybar, .mm-foot, .tm-sec-h, .tl-strip, .tl-dots, .tm-done-bar";
/** mask: the list fades out under the top bar; a part of it that reaches up there keeps that soft edge in its picture. */
type Named = { el: HTMLElement; name: string; mask?: string };
function maskOf(el: HTMLElement, sc: HTMLElement | null): string | undefined {
  if (!sc?.contains(el)) return undefined;
  const m = getComputedStyle(sc).maskImage, top = el.getBoundingClientRect().top;
  return m && m !== "none" && top < 130 ? m.replace(/(-?[\d.]+)px/g, (_s, n) => `${(Number(n) - top).toFixed(1)}px`) : undefined;
}
/** The parts that move or fade on their own. None of them while something lies over the list: then the whole picture fades as one. */
function parts(isNew: boolean, plain: boolean, first: boolean): Named[] {
  if (plain) return [];
  const out: Named[] = [], used = new Set<string>(), sc = one(".tm-scroll");
  const add = (el: HTMLElement, name: string) => { if (!used.has(name)) { used.add(name); out.push({ el, name, mask: maskOf(el, sc) }); } };
  // Nothing lies on it (asked before the change only: during it the browser answers every such question with the whole page).
  const bare = (el: HTMLElement, r: DOMRect) => { if (!first) return true; const t = document.elementFromPoint(Math.min(innerWidth - 1, r.left + 70), Math.min(innerHeight - 1, r.top + r.height / 2)); return !!t && el.contains(t); };
  for (const el of all(".tm-scroll .tm-row[data-id]")) { const r = seen(el); if (r && r.bottom > 60 && bare(el, r)) add(el, `mm-r-${el.dataset.id!.replace(/[^\w-]/g, "")}`); }
  const p1 = one(".tm-sec-p1 > .tm-list"), pr = p1 && seen(p1);   // the Priority 1 frame goes along with its tasks
  if (p1 && pr) add(p1, "mm-p1");
  for (const el of all(".ed-slot.ed-moved:not(.ed-hidden)")) if (seen(el)) add(el, `mm-p-${el.dataset.slot!.replace(/[^\w-]/g, "-")}`);
  all(isNew ? NEW_PARTS : OLD_PARTS).forEach((el, i) => { if (seen(el) && getComputedStyle(el).visibility !== "hidden") add(el, `mm-${isNew ? "n" : "o"}-${i}`); });
  const sw = document.querySelector<HTMLElement>(".mm-switch");
  if (sw) add(sw, "mm-switch");
  return out;
}
const put = (l: Named[]) => l.forEach((x) => x.el.style.setProperty("view-transition-name", x.name));
const off = (l: Named[]) => l.forEach((x) => x.el.style.removeProperty("view-transition-name"));
/** Every fade reads ONE clock, --mm-clock from 0 to 1 (mac.css), so no two of them can ever be a frame apart: a fade out that ran one frame
 *  ahead of its fade in let the screen behind flash through.
 *  soft: a picture or a video lies behind the list. What fades out and what fades in then overlap a little, so it never shines through between them. */
function rules(o: Named[], n: Named[], soft: boolean): string {
  const out = soft ? .62 : .5, H = "html.mm-turning", T = "var(--mm-clock)", A = new Set(o.map((x) => x.name)), B = new Set(n.map((x) => x.name));
  const css = [`${H}::view-transition-old(root){opacity:calc(1 - ${T})}${H}::view-transition-new(root){opacity:${T}}`];
  for (const name of new Set([...A, ...B])) {
    if (name === "mm-switch") css.push(`${H}::view-transition-old(${name}){display:none}`);
    // Half way along it takes its new look, from one frame to the next: a fade here would draw every task's words twice.
    else if (A.has(name) && B.has(name)) css.push(`${H}::view-transition-old(${name}){opacity:clamp(0, (.5 - ${T}) * 9999 + 1, 1)}${H}::view-transition-new(${name}){opacity:clamp(0, (${T} - .5) * 9999, 1)}`);
    else if (A.has(name)) css.push(`${H}::view-transition-old(${name}){opacity:clamp(0, 1 - ${T} / ${out}, 1)}`);
    else css.push(`${H}::view-transition-new(${name}){opacity:clamp(0, 1 - (1 - ${T}) / ${out}, 1)}`);
  }
  for (const [l, which] of [[o, "old"], [n, "new"]] as const) for (const x of l) if (x.mask) css.push(`${H}::view-transition-${which}(${x.name}){-webkit-mask-image:${x.mask};mask-image:${x.mask}}`);
  return css.join("\n");
}
type Vt = { finished: Promise<unknown>; ready: Promise<unknown>; updateCallbackDone: Promise<unknown>; skipTransition(): void };
let sheet: CSSStyleSheet | null = null, running = 0, named: Named[] = [];
const unname = () => { off(named); named = []; };
const calm = () => matchMedia("(prefers-reduced-motion: reduce)").matches;
const dragging = () => document.documentElement.classList.contains("tm-dragging") || document.body.classList.contains("is-dragging") || !!document.querySelector(".tm-ghost, .dx-ghost, .ed-dragging, .tw-ghost");

function turn(flip: () => void) {
  const doc = document as Document & { startViewTransition?: (f: () => void) => Vt };
  if (!doc.startViewTransition || calm() || document.visibilityState !== "visible" || tucked() || !one(".tm-scroll") || dragging()) { step(flip); settle(); return; }
  const root = document.documentElement, me = ++running;
  const plain = root.classList.contains("ov-on") || [...document.querySelectorAll<HTMLElement>(POPS)].some((e) => !!seen(e));   // something lies over the list
  let before: Named[] = [], done = false;
  const change = () => {
    if (done) return;
    done = true;
    unname(); step(flip);
    if (me !== running) return;
    named = parts(macDesign(), plain, false); put(named);
    try { sheet ??= new CSSStyleSheet(); if (!document.adoptedStyleSheets.includes(sheet)) document.adoptedStyleSheets = [...document.adoptedStyleSheets, sheet]; sheet.replaceSync(rules(before, named, !!one(".tm-bgvideo, .tm-p1-scene, .tm-bgcolour"))); } catch { /* the browser's own fade */ }
  };
  const over = () => { if (me !== running) return; unname(); root.classList.remove("mm-turning"); if (sheet) document.adoptedStyleSheets = document.adoptedStyleSheets.filter((x) => x !== sheet); settle(); };
  try {
    unname(); before = named = parts(macDesign(), plain, true); put(named);
    root.classList.add("mm-turning");
    const vt = doc.startViewTransition(change);
    vt.ready.catch(() => { /* skipped: the change itself is done */ });
    vt.finished.then(over, over);
    window.setTimeout(() => { if (!done) { vt.skipTransition(); change(); } }, 400);   // the picture never came: change anyway
  } catch { unname(); root.classList.remove("mm-turning"); if (!done) { done = true; step(flip); } settle(); }
}
/** The Tab list's page plays the change; every other page of the app just changes. */
export function startMacTurn() { setMacTurner(turn); return () => setMacTurner(null); }
