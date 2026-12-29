// Master 1.90 Timeline widgets on the Tab map (task_3eef71ca57a6; rules in core/timelinewidgets.ts, the Mac contract in
// ps-handover-notes/v190/timeline-widgets/interface.md, the approved look in that folder's preview). The Mac's Tab list only.
// - Drag a countdown out of the Timelines panel by its handle (views/Timelines.tsx): the panel fades away, the live card follows
//   the pointer; hold it on a page edge or a page dot and that page comes in (views/ListPager.tsx listDragHint, listDropAt); let go
//   anywhere and it stays there, kept fully on screen. Esc, a cancelled pointer or the window losing focus put everything back.
// - The keyboard does the same: Enter on a handle, the arrow keys (Shift for bigger steps), Page Up and Page Down for the page,
//   Enter to put it down, Esc to cancel.
// - On the map each card has Move, Reminders, Keep on desktop and Take off the screen (Undo brings it back). The first time a
//   card lands, a small pop-up beside it asks about reminders: Off (chosen), Daily or Weekly at a time (09:00 suggested), and the
//   units (days on top by default, any others below, each a total). A move never asks again.
// Every change goes to the main window as one op (taskMapActions.looks {timelineWidgetOp}); what was done shows at once here.
import { useEffect, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore, type CSSProperties, type ReactNode } from "react";
import { createPortal, flushSync } from "react-dom";
import { useParkedPages } from "./EditMode";
import type { Settings, TimelineItem } from "../core/model";
import { TW_UNITS, allLines, kindInfo, phaseOf, progressOf, remainWords, type Line, type TwUnit } from "../core/timelines";
import {
  TLW_TONES, WEEKDAYS_PLURAL, applyWidgetOp, cardDate, cleanWidgetOp, cleanWidgets, clampXY, fromFrac, newWidgetId, remLine, toFrac, widgetOf,
  type MapBox, type TimelineWidget, type TwEvery, type TwSound, type WidgetOp, type Widgets,
} from "../core/timelinewidgets";
import { masterPost, useOverlayShown } from "../master";
import { toneSfx } from "../ui/sfx";
import { goToPage, listDragHint, listDropAt, listName } from "./ListPager";
import { pushUndoAction, taskMapActions } from "./TaskMap";
import { KindIcon } from "./Timelines";
import { dragStep, type DragEvent, type DragSrc, type DragState } from "../core/twdrag";
import "./timelinewidgets.css";

const reduced = () => typeof matchMedia === "function" && matchMedia("(prefers-reduced-motion: reduce)").matches;
const isoNow = () => new Date().toISOString();
const sound = (name: TwSound) => toneSfx(name, TLW_TONES[name]);
export const CARD_W = 272;
/** The usable map: under the island band, above the page dots, EDGE (12) from the sides. */
export function mapBox(): MapBox {
  const st = typeof getComputedStyle === "function" ? getComputedStyle(document.documentElement) : null;
  const safe = parseFloat(st?.getPropertyValue("--safe-top") || "0") || 0;
  return { w: innerWidth, h: innerHeight, top: Math.max(58, safe + 46), bottom: 66 };
}

// ---------- what the map shows now (set by the layer on every draw) and the open Timelines panel ----------
type Ctx = { widgets: Widgets; line: (id: string) => Line | null; page: string; op: (op: WidgetOp) => void; land: (wid: string, first: boolean) => void };
let ctx: Ctx = { widgets: {}, line: () => null, page: "main", op: () => {}, land: () => {} };
type Panel = { lift: (on: boolean) => void; close: () => void };
let panel: Panel | null = null;
/** The Timelines panel says it is open (views/Timelines.tsx): a drag out of it fades it, a drop closes it. */
export function registerTimelinesPanel(p: Panel) { panel = p; return () => { if (panel === p) panel = null; }; }

// ---------- the drag (its decisions are core/twdrag.ts: letting go commits at once; before that, Esc, blur, the Tab list closing
// or a cancelled pointer put everything back; afterwards nothing can change it; only the pointer that started it counts) ----------
type Src = DragSrc & { srcEl?: HTMLElement | null };
/** What only the view needs for the drag in progress: the card in hand's size and grab point, the page edge or dot it waits on. */
type Live = { src: Src; kb: boolean; x: number; y: number; ox: number; oy: number; cw: number; ch: number; r: DOMRect | null;
  at: string | null; atT: number; lock: string | null; raf: number; token: number };
let st: DragState = { s: "idle" };
let live: Live | null = null;
let pressed: { srcEl: HTMLElement | null; r: DOMRect | null } | null = null;
const subs = new Set<() => void>();
const emit = () => subs.forEach((f) => f());
const useDrag = () => useSyncExternalStore((f) => { subs.add(f); return () => { subs.delete(f); }; }, () => live);
let ghostEl: HTMLDivElement | null = null;
/** A drag (or a keyboard placement) is on: the Timelines panel's Esc and Master's own Esc leave it to us. */
export const timelineDragActive = () => st.s === "dragging";

function dispatch(ev: DragEvent) {
  const [next, effects] = dragStep(st, ev);
  st = next;
  for (const fx of effects) {
    if (fx.e === "begin") beginView(fx.src, fx.kb, fx.x, fx.y);
    else if (fx.e === "follow" && live) { live.x = fx.x; live.y = fx.y; const l = live; cancelAnimationFrame(l.raf); l.raf = requestAnimationFrame(() => { if (live !== l) return; place(); hover(l.x, l.y); }); }
    else if (fx.e === "clear") clearView();
    else if (fx.e === "commit") commitView(fx.page, fx.x, fx.y);
    else if (fx.e === "restore") restoreView(fx.startPage);
  }
}
function place() {
  const d = live;
  if (!d || !ghostEl) return;
  let x = d.x - d.ox, y = d.y - d.oy;
  if (d.kb) {
    const c = clampXY(mapBox(), d.cw, d.ch, x, y); x = c.x; y = c.y; d.x = x + d.ox; d.y = y + d.oy;
    if (st.s === "dragging") st = { ...st, x: d.x, y: d.y };   // the keys never push it past the edge
  }
  ghostEl.style.transform = `translate(${Math.round(x)}px, ${Math.round(y)}px)`;
}
/** Over a page dot or a page edge for a moment: that page comes in, the card still in hand. */
function hover(x: number, y: number) {
  const d = live;
  if (!d || d.kb) return;
  listDragHint(x, y);
  const to = listDropAt(x, y);
  const key = to ? `${to.side}:${to.page}` : null;
  if (d.lock && key !== d.lock) d.lock = null;
  if (key === d.at) return;
  window.clearTimeout(d.atT);
  d.at = key;
  if (!to || key === d.lock) return;
  const token = d.token;
  d.atT = window.setTimeout(() => {
    if (!live || live.token !== token || live.at !== key || st.s !== "dragging") return;
    live.lock = key; live.at = null;
    goToPage(to.page);
    dispatch({ t: "page", page: to.page });   // where it lands from now on, even while the page is still sliding in
  }, to.side === "dot" ? 380 : 520);
}
let tokens = 0;
function beginView(src: DragSrc, kb: boolean, x: number, y: number) {
  const extra = kb ? keyed : pressed;
  const r = extra?.r ?? null;
  live = { src: { ...src, srcEl: extra?.srcEl ?? null }, kb, x, y, ox: 0, oy: 0, cw: CARD_W, ch: 150, r, at: null, atT: 0, lock: null, raf: 0, token: ++tokens };
  pressed = null; keyed = null;
  flushSync(emit);   // the card in hand is drawn now, so its real size can be measured
  const card = ghostEl?.firstElementChild as HTMLElement | null;
  const d = live;
  d.cw = card?.offsetWidth || CARD_W; d.ch = card?.offsetHeight || 150;
  if (kb) { d.ox = d.cw / 2; d.oy = d.ch / 2; }
  else {
    const rr = r ?? new DOMRect(x - d.cw / 2, y - 20, d.cw, d.ch);
    d.ox = Math.min(d.cw - 14, Math.max(14, ((x - rr.left) / Math.max(1, rr.width)) * d.cw));
    d.oy = Math.min(d.ch * 0.4, Math.max(14, y - rr.top));
  }
  card?.style.setProperty("--ox", `${d.ox}px`); card?.style.setProperty("--oy", `${d.oy}px`);
  place();
  if (src.from === "panel") { d.src.srcEl?.classList.add("tw-from"); panel?.lift(true); }
  if (!kb && r && card && !reduced() && card.animate) {
    card.animate([{ transform: `scale(${Math.max(0.6, r.width / d.cw)}, ${Math.max(0.6, r.height / d.ch)})`, opacity: 0.7 }, { transform: "rotate(-1.4deg) scale(1.04)", opacity: 1 }], { duration: 260, easing: "cubic-bezier(.2,1.2,.4,1)" });
  }
  document.body.classList.add("tw-dragging");
  sound("tlw-lift");
}
/** Every flag the drag set, off: the page edges and dot highlights, the body class, the waiting timer, the next frame. */
function clearView() {
  const d = live;
  if (d) { window.clearTimeout(d.atT); cancelAnimationFrame(d.raf); }
  listDragHint(null);
  document.body.classList.remove("tw-dragging");
}
/** Let go: one op at once, on the page showing, kept fully on screen; the panel closes. The card then lands (a look only). */
function commitView(page: string, x: number, y: number) {
  const d = live;
  if (!d) return;
  const box = mapBox();
  const c = clampXY(box, d.cw, d.ch, x - d.ox, y - d.oy);
  const f = toFrac(box, d.cw, d.ch, c.x, c.y);
  const had = d.src.wid && ctx.widgets[d.src.wid] ? ([d.src.wid, ctx.widgets[d.src.wid]] as const) : widgetOf(ctx.widgets, d.src.tl);
  const title = ctx.line(d.src.tl)?.title ?? "";
  live = null;
  d.src.srcEl?.classList.remove("tw-from");
  if (d.src.from === "panel") panel?.close();
  let id: string;
  if (had) {
    const [hid, w] = had;
    id = hid;
    ctx.op({ op: "move", id, page, x: f.x, y: f.y });
    pushUndoAction(`tw:${id}:${Date.now()}`, `Move ${title}`, () => ctx.op({ op: "move", id: hid, page: w.page, x: w.x, y: w.y }));
  } else {
    id = newWidgetId();
    const nid = id;
    ctx.op({ op: "place", id, tl: d.src.tl, page, x: f.x, y: f.y });
    pushUndoAction(`tw:${id}`, `Put ${title} on your screen`, () => ctx.op({ op: "remove", id: nid }));
  }
  ctx.land(id, !had);
  emit();
  sound("tlw-place");
}
/** Put back: the page it started on, the panel back, nothing saved. The card flies home (a detached copy, a look only). */
function restoreView(startPage: string) {
  const d = live;
  if (!d) return;
  live = null;
  goToPage(startPage);   // always: a page still sliding in (a dwell a moment ago) is caught and sent back
  if (d.src.from === "panel") { d.src.srcEl?.classList.remove("tw-from"); panel?.lift(false); }
  const r = d.src.from === "panel" ? d.src.srcEl?.getBoundingClientRect() : document.querySelector(`.tw-card[data-wid="${d.src.wid}"]`)?.getBoundingClientRect();
  const copy = ghostEl && r && !reduced() ? (ghostEl.cloneNode(true) as HTMLDivElement) : null;
  emit();
  if (copy && r && copy.animate) {
    copy.classList.add("tw-home");
    document.body.appendChild(copy);
    const a = copy.animate([{ transform: copy.style.transform, opacity: 1 }, { transform: `translate(${Math.round(r.left)}px, ${Math.round(r.top)}px)`, opacity: d.src.from === "panel" ? 0 : 1 }], { duration: 240, easing: "cubic-bezier(.3,.9,.3,1)", fill: "forwards" });
    const gone = () => copy.remove();
    a.onfinish = gone; a.oncancel = gone;
    window.setTimeout(gone, 600);
  }
}
/** Esc (from the Timelines panel or Master's own Esc) while a countdown is in hand. */
export function cancelTimelineDrag() { dispatch({ t: "esc" }); }
/** The Tab list was put away (or the page hidden): a drag in hand goes back. */
export function timelineDragHidden() { dispatch({ t: "hidden" }); }
/** Pointer down on a handle (or a map card): a drag starts once it moves 4 px, and only that pointer moves it. */
export function pressTimeline(e: React.PointerEvent, src: Src) {
  if (e.button !== 0 || st.s !== "idle") return;
  e.preventDefault(); e.stopPropagation();
  const el = src.srcEl ?? (e.currentTarget as HTMLElement);
  pressed = { srcEl: src.srcEl ?? null, r: el.getBoundingClientRect() };
  try { (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId); } catch { /* fine */ }
  dispatch({ t: "press", pid: e.pointerId, x: e.clientX, y: e.clientY, src: { from: src.from, tl: src.tl, wid: src.wid }, page: ctx.page });
}
let keyed: { srcEl: HTMLElement | null; r: DOMRect | null } | null = null;
/** Enter or Space on a handle: the keyboard placement. */
export function keyTimeline(src: Src) {
  if (st.s !== "idle") return;
  let x = innerWidth / 2, y = innerHeight / 2;
  const el = src.wid ? document.querySelector<HTMLElement>(`.tw-card[data-wid="${src.wid}"]`) : null;
  const r = el?.getBoundingClientRect();
  if (r) { x = r.left + r.width / 2; y = r.top + r.height / 2; }
  keyed = { srcEl: src.srcEl ?? null, r: null };
  dispatch({ t: "key", src: { from: src.from, tl: src.tl, wid: src.wid }, x, y, page: ctx.page });
}
if (typeof window !== "undefined") {
  window.addEventListener("pointermove", (e) => dispatch({ t: "move", pid: e.pointerId, x: e.clientX, y: e.clientY }), { passive: true });
  window.addEventListener("pointerup", (e) => dispatch({ t: "up", pid: e.pointerId, x: e.clientX, y: e.clientY }));
  window.addEventListener("pointercancel", (e) => dispatch({ t: "pcancel", pid: e.pointerId }));
  window.addEventListener("blur", () => dispatch({ t: "blur" }));
  document.addEventListener("visibilitychange", () => { if (document.hidden) dispatch({ t: "hidden" }); });
  // Registered when this file loads, so it comes before the list's own keys (the arrows also move between lists).
  window.addEventListener("keydown", (e) => {
    if (st.s !== "dragging") return;
    e.preventDefault(); e.stopImmediatePropagation();
    if (e.key === "Escape") { dispatch({ t: "esc" }); return; }
    if (st.pid !== null) return;
    const step = e.shiftKey ? 48 : 10;
    if (e.key === "ArrowLeft") dispatch({ t: "nudge", dx: -step, dy: 0 });
    else if (e.key === "ArrowRight") dispatch({ t: "nudge", dx: step, dy: 0 });
    else if (e.key === "ArrowUp") dispatch({ t: "nudge", dx: 0, dy: -step });
    else if (e.key === "ArrowDown") dispatch({ t: "nudge", dx: 0, dy: step });
    else if (e.key === "PageUp" || e.key === "PageDown") {
      const ids = pagesNow(), i = ids.indexOf(st.page) + (e.key === "PageUp" ? -1 : 1);
      if (i >= 0 && i < ids.length) { goToPage(ids[i]); dispatch({ t: "page", page: ids[i] }); }
    }
    else if (e.key === "Enter" || e.key === " ") dispatch({ t: "enter" });
  }, true);
}
let pagesNow = (): string[] => ["main"];
// The dev server only (never in a build): the silent checks' stand in for the main window applies ops with the same rules.
if (import.meta.env.DEV && typeof window !== "undefined") (window as unknown as { __twCore?: unknown }).__twCore = { applyWidgetOp, cleanWidgetOp, peek: () => ({ st, page: ctx.page, pages: pagesNow() }) };

// ---------- the card ----------
function useMinute() {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => { let t = 0; const tick = () => { setNow(Date.now()); t = window.setTimeout(tick, 60000 - (Date.now() % 60000) + 50); }; t = window.setTimeout(tick, 60000 - (Date.now() % 60000) + 50); return () => window.clearTimeout(t); }, []);
  return now;
}
const GRIP = <svg width="14" height="14" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><circle cx="9" cy="6" r="1.6" /><circle cx="15" cy="6" r="1.6" /><circle cx="9" cy="12" r="1.6" /><circle cx="15" cy="12" r="1.6" /><circle cx="9" cy="18" r="1.6" /><circle cx="15" cy="18" r="1.6" /></svg>;
const BELL = (s = 14) => <svg width={s} height={s} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.1" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M6 16V11a6 6 0 0 1 12 0v5l1.5 2h-15z" /><path d="M10 21h4" /></svg>;
const SCREEN = (s = 14) => <svg width={s} height={s} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.1" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><rect x="3" y="4" width="18" height="13" rx="2" /><path d="M8 21h8M12 17v4" /></svg>;
/** The six dot handle on each countdown in the Timelines panel (views/Timelines.tsx). */
export function TimelineGrip({ tl, title, card }: { tl: string; title: string; card: () => HTMLElement | null }) {
  return (
    <button type="button" className="tw-grip no-drag" aria-label={`Put ${title} on your screen`} data-tip="Drag onto your screen, or press Enter"
      onPointerDown={(e) => pressTimeline(e, { from: "panel", tl, srcEl: card() })}
      onKeyDown={(e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); e.stopPropagation(); keyTimeline({ from: "panel", tl, srcEl: card() }); } }}>
      {GRIP}
    </button>
  );
}

function Card({ l, w, wid, now, controls, landing }: { l: Line; w: TimelineWidget | null; wid?: string; now: number; controls?: ReactNode; landing?: boolean }) {
  const info = kindInfo(l.kind);
  const r = remainWords(l, { main: w?.main ?? "days", more: w?.more }, now);
  const pct = phaseOf(l.at, now) === "upcoming" ? progressOf(l, now) : null;
  const rem = w ? remLine(w) : null;
  return (
    <article className={`tw-card${landing ? " landing" : ""}`} data-wid={wid} data-tl={l.id} tabIndex={controls ? 0 : undefined} style={{ "--c": info.colour } as CSSProperties}
      aria-label={`${l.title}, ${r.say}.${controls ? " Press Enter to move it." : ""}`}>
      <div className="tw-top">
        <span className="tl-ico"><KindIcon kind={l.kind} size={15} /></span>
        <span className="tw-kind">{info.label}</span>
        {controls}
      </div>
      <div className="tw-name" title={l.title}>{l.title}</div>
      <div className="tw-big num">
        {r.state === "today" ? <b className="tw-today">{r.big}</b> : <><b>{r.big}</b><span>{r.unit}</span></>}
      </div>
      {r.more && <div className="tw-more">{r.more.split(", ").map((m) => <span key={m}>{m}</span>)}</div>}
      {pct != null && <div className="tl-bar" aria-hidden="true"><span style={{ width: `${pct}%` }} /></div>}
      <div className="tw-foot">
        <span>{cardDate(l.at, l.time)}</span>
        {w?.desk && <span className="tw-pin" title="On your desktop too" aria-label="On your desktop too">{SCREEN(11)}</span>}
        {rem && <span className="tw-rem">{BELL(11)}{rem}</span>}
      </div>
    </article>
  );
}

// ---------- the layer: the cards on the page showing, the card in flight, the pop-up ----------
type Props = {
  widgets?: Record<string, TimelineWidget>; items: TimelineItem[]; birthday?: string | null; hidden?: string[];
  page: string; pages: string[]; save: (op: WidgetOp) => void;
};
export function TimelineWidgets(p: Props) {
  const now = useMinute();
  const d = useDrag();
  // A new screen size (or the list's own zoom): every card is placed again from its saved spot, kept on screen.
  const [, setSize] = useState(0);
  useEffect(() => { const f = () => setSize((x) => x + 1); addEventListener("resize", f); return () => removeEventListener("resize", f); }, []);
  const [pend, setPend] = useState<WidgetOp[]>([]);
  const base = useMemo(() => cleanWidgets(p.widgets), [p.widgets]);
  const key = JSON.stringify(p.widgets ?? {});
  useEffect(() => { setPend([]); }, [key]);
  useEffect(() => { if (!pend.length) return; const t = window.setTimeout(() => setPend([]), 4000); return () => window.clearTimeout(t); }, [pend]);
  const ws = useMemo(() => pend.reduce((acc, op) => applyWidgetOp(acc, op, isoNow()) ?? acc, base), [base, pend]);
  const lines = useMemo(() => new Map(allLines(p.items, now, p.birthday, p.hidden).map((l) => [l.id, l])), [p.items, now, p.birthday, p.hidden]);
  const [pop, setPop] = useState<{ wid: string; first: boolean } | null>(null);
  const [landing, setLanding] = useState<string | null>(null);
  const op = (o: WidgetOp) => { setPend((x) => [...x, o]); p.save(o); };
  // A card just put down lands with a small settle (a look only); the first time, the reminder pop-up opens beside it.
  const land = (wid: string, first: boolean) => {
    setLanding(wid);
    window.setTimeout(() => setLanding((x) => (x === wid ? null : x)), 600);
    if (first) window.setTimeout(() => setPop((x) => x ?? { wid, first: true }), reduced() ? 0 : 280);
  };
  ctx = { widgets: ws, line: (id) => lines.get(id) ?? null, page: p.page, op, land };
  pagesNow = () => p.pages;
  // The page changed while a card is in hand (a page edge, a dot, Page Up or Down): it lands on that page.
  useEffect(() => { dispatch({ t: "page", page: p.page }); }, [p.page]);
  // The Tab list was put away: a card in hand goes back where it came from, nothing saved.
  const shown = useOverlayShown();
  useEffect(() => { if (!shown) timelineDragHidden(); }, [shown]);
  const box = mapBox();
  const ready = useParkedPages();   // the pages beside this one, built and not seen (views/pageflow.ts)
  const here = Object.entries(ws).filter(([, w]) => (w.page === p.page || ready.has(w.page)) && p.pages.includes(w.page) && lines.has(w.tl));
  const remove = (id: string, w: TimelineWidget, title: string) => {
    const el = document.querySelector(`.tw-card[data-wid="${id}"]`);
    const go = () => op({ op: "remove", id });
    pushUndoAction(`tw:${id}:${Date.now()}`, `Take ${title} off your screen`, () => op({ op: "restore", id, w }));
    if (el && !reduced()) { el.classList.add("gone"); window.setTimeout(go, 240); } else go();
  };
  const flying = d ? lines.get(d.src.tl) ?? null : null;
  const flyingW = d ? (d.src.wid ? ws[d.src.wid] : widgetOf(ws, d.src.tl)?.[1]) ?? null : null;
  return (
    <>
      <div className="tw-map" aria-label="Countdowns on this page">
        {here.map(([id, w]) => {
          const l = lines.get(w.tl)!;
          const away = w.page !== p.page;
          return <div key={id} className="tw-page" data-pg={w.page} data-park={away ? "" : undefined} inert={away || undefined}><MapCard id={id} w={w} l={l} now={now} box={box} moving={d?.src.wid === id} landing={landing === id}
            onPop={() => setPop({ wid: id, first: false })} onRemove={() => remove(id, w, l.title)} onDesk={() => op({ op: "desk", id, on: !w.desk })} /></div>;
        })}
      </div>
      {d && flying && createPortal(
        <div ref={(el) => { ghostEl = el; }} className={`tw-ghost${d.kb ? " kb" : ""}`} aria-hidden="true"><Card l={flying} w={flyingW} now={now} /></div>, document.body)}
      {d?.kb && createPortal(<div className="tw-hint" role="status">Arrow keys move it. Page Up and Page Down change the page. Enter puts it here. Esc cancels.</div>, document.body)}
      {pop && ws[pop.wid] && lines.get(ws[pop.wid].tl) && createPortal(
        <ReminderPop key={pop.wid} wid={pop.wid} w={ws[pop.wid]} l={lines.get(ws[pop.wid].tl)!} first={pop.first} now={now}
          onSave={(o) => { op(o); setPop(null); }} onClose={() => { if (!ws[pop.wid].asked) op({ op: "asked", id: pop.wid }); setPop(null); }} />, document.body)}
    </>
  );
}

function MapCard({ id, w, l, now, box, moving, landing, onPop, onRemove, onDesk }: {
  id: string; w: TimelineWidget; l: Line; now: number; box: MapBox; moving: boolean; landing: boolean; onPop: () => void; onRemove: () => void; onDesk: () => void;
}) {
  const el = useRef<HTMLDivElement>(null);
  const [pos, setPos] = useState<{ x: number; y: number } | null>(null);
  // Where it goes on this screen: the saved fractions, kept fully on screen with the card's real size.
  useLayoutEffect(() => {
    const c = el.current?.firstElementChild as HTMLElement | null;
    const r = fromFrac(box, c?.offsetWidth || CARD_W, c?.offsetHeight || 150, w.x, w.y);
    setPos((p) => (p && p.x === r.x && p.y === r.y ? p : r));
  });
  const src = (): Src => ({ from: "map", tl: w.tl, wid: id, srcEl: el.current?.firstElementChild as HTMLElement | null });
  const controls = (
    <span className="tw-acts">
      <button type="button" className="tw-grip" aria-label={`Move ${l.title}`} data-tip="Drag to move it, or press Enter"
        onPointerDown={(e) => pressTimeline(e, src())} onKeyDown={(e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); e.stopPropagation(); keyTimeline(src()); } }}>{GRIP}</button>
      <button type="button" aria-label={`Reminders for ${l.title}`} data-tip="Reminders" aria-haspopup="dialog" onClick={(e) => { e.stopPropagation(); onPop(); }}>{BELL()}</button>
      <button type="button" aria-label="Keep on desktop" data-tip="Keep on desktop" data-tip-line="Stays on your desktop when the Tab list is closed" aria-pressed={!!w.desk} onClick={(e) => { e.stopPropagation(); onDesk(); }}>{SCREEN()}</button>
      <button type="button" aria-label={`Take ${l.title} off your screen`} data-tip={`Take ${l.title} off your screen`} onClick={(e) => { e.stopPropagation(); onRemove(); }}>×</button>
    </span>
  );
  return (
    <div ref={el} className={`tw-slot${moving ? " moving" : ""}`} style={pos ? { left: pos.x, top: pos.y } : { visibility: "hidden" }}
      onPointerDown={(e) => { if ((e.target as HTMLElement).closest("button:not(.tw-grip)")) return; pressTimeline(e, src()); }}
      onKeyDown={(e) => { if ((e.key === "Enter" || e.key === " ") && (e.target as HTMLElement).classList.contains("tw-card")) { e.preventDefault(); keyTimeline(src()); } }}>
      <Card l={l} w={w} wid={id} now={now} controls={controls} landing={landing && !reduced()} />
    </div>
  );
}

// ---------- the reminder pop-up, beside the card ----------
const UNIT_LABEL: Record<TwUnit, string> = { days: "Days", weeks: "Weeks", months: "Months", years: "Years" };
function ReminderPop({ wid, w, l, first, now, onSave, onClose }: {
  wid: string; w: TimelineWidget; l: Line; first: boolean; now: number; onSave: (op: WidgetOp) => void; onClose: () => void;
}) {
  const [dr, setDr] = useState({ every: w.every as TwEvery, time: w.time, day: w.day ?? 1, main: w.main, more: [...(w.more ?? [])] });
  const el = useRef<HTMLDivElement>(null);
  const [at, setAt] = useState<{ x: number; y: number; side: string; ny: number } | null>(null);
  const set = (p: Partial<typeof dr>) => setDr((x) => ({ ...x, ...p }));
  // Master: the Tab list keeps the keyboard while the pop-up is open (typing a time), like the Timelines panel.
  useLayoutEffect(() => { masterPost({ type: "dimx", open: true }); return () => { masterPost({ type: "dimx", open: false }); }; }, []);
  useLayoutEffect(() => {
    const card = document.querySelector(`.tw-card[data-wid="${wid}"]`)?.getBoundingClientRect();
    const box = el.current;
    if (!card || !box) return;
    const pw = box.offsetWidth || 304, ph = (box.offsetHeight || 380) + 1;
    let x: number, side: string;
    if (card.right + 16 + pw <= innerWidth - 12) { x = card.right + 16; side = "right"; }
    else if (card.left - 16 - pw >= 12) { x = card.left - 16 - pw; side = "left"; }
    else { x = Math.min(innerWidth - 12 - pw, Math.max(12, card.left)); side = "below"; }
    const y = side === "below" ? Math.min(innerHeight - 12 - ph, card.bottom + 12) : Math.min(innerHeight - 12 - ph, Math.max(12, card.top - 12));
    const next = { x, y, side, ny: Math.max(16, Math.min(ph - 30, card.top + 22 - y)) };
    setAt((a) => (a && a.x === next.x && a.y === next.y && a.side === next.side ? a : next));
  });
  useEffect(() => { el.current?.querySelector<HTMLElement>('[role="radio"][aria-checked="true"]')?.focus(); }, []);
  // Esc: Not now (or Cancel). Before Master's own Esc and the list's.
  useEffect(() => {
    const key = (e: KeyboardEvent) => { if (e.key === "Escape" && !timelineDragActive()) { e.preventDefault(); e.stopImmediatePropagation(); onClose(); } };
    const g = window as Window & { __psDimxClose?: () => boolean };
    const before = g.__psDimxClose;
    const mine = () => { onClose(); return true; };
    window.addEventListener("keydown", key, true);
    g.__psDimxClose = mine;
    return () => { window.removeEventListener("keydown", key, true); if (g.__psDimxClose === mine) { if (before) g.__psDimxClose = before; else delete g.__psDimxClose; } };
  }, [onClose]);
  const r = remainWords(l, { main: dr.main, more: dr.more }, now);
  const seg = (label: string, opts: [string, string][], cur: string, pick: (v: string) => void) => (
    <div className="tw-seg" role="radiogroup" aria-label={label}>
      {opts.map(([v, t]) => <button key={v} type="button" role="radio" aria-checked={cur === v} onClick={() => pick(v)}>{t}</button>)}
    </div>
  );
  const save = () => onSave({ op: "reminders", id: wid, every: dr.every, time: dr.time, ...(dr.every === "weekly" ? { day: dr.day } : {}), main: dr.main, more: TW_UNITS.filter((u) => u !== dr.main && dr.more.includes(u)) });
  return (
    <div ref={el} className={`tw-pop ${at?.side ?? "right"}`} role="dialog" aria-label={`Reminders for ${l.title}`} onMouseDown={(e) => e.stopPropagation()}
      style={{ "--c": kindInfo(l.kind).colour, "--ny": `${at?.ny ?? 40}px`, left: at?.x ?? -9999, top: at?.y ?? -9999 } as CSSProperties}>
      <h3>{first ? "Remind you about this?" : "Reminders"}</h3>
      {seg("How often", [["off", "Off"], ["daily", "Daily"], ["weekly", "Weekly"]], dr.every, (v) => set({ every: v as TwEvery }))}
      {dr.every !== "off" && (
        <div className="tw-row">
          {dr.every === "weekly" && <>
            <span>On</span>
            <select aria-label="On" value={dr.day} onChange={(e) => set({ day: Number(e.target.value) })}>
              {WEEKDAYS_PLURAL.map((d, i) => <option key={d} value={i + 1}>{d}</option>)}
            </select>
          </>}
          <span>At</span>
          <input type="time" aria-label="At" value={dr.time} onChange={(e) => set({ time: e.target.value || "09:00" })} />
        </div>
      )}
      <span className="tw-sec">Count in</span>
      {seg("Count in", TW_UNITS.map((u) => [u, UNIT_LABEL[u]]), dr.main, (v) => set({ main: v as TwUnit, more: dr.more.filter((m) => m !== v) }))}
      <span className="tw-sec">Also show</span>
      <div className="tw-chips" role="group" aria-label="Also show">
        {TW_UNITS.filter((u) => u !== dr.main).map((u) => (
          <button key={u} type="button" aria-pressed={dr.more.includes(u)} onClick={() => set({ more: dr.more.includes(u) ? dr.more.filter((m) => m !== u) : [...dr.more, u] })}>{UNIT_LABEL[u]}</button>
        ))}
      </div>
      <div className="tw-sample" aria-live="polite">
        <small>The island will say</small>
        <b>{r.say}</b>
        {r.more && <span>{r.more}</span>}
      </div>
      <div className="tw-pfoot">
        <button type="button" className="tl-ghost" onClick={onClose}>{first ? "Not now" : "Cancel"}</button>
        <button type="button" className="tl-save" onClick={save}>Save</button>
      </div>
    </div>
  );
}

/** "On <page name>" for a countdown that is already on the map (the Timelines panel's tag). */
export function placedOn(ws: Record<string, TimelineWidget> | undefined, tl: string): string | null {
  const w = widgetOf(cleanWidgets(ws), tl)?.[1];
  return w ? listName(w.page) || null : null;
}
/** The op route for the Tab list (Master: to the main window; the website never shows widgets). */
export const saveWidgetOp = (op: WidgetOp) => void taskMapActions.looks({ timelineWidgetOp: op } as unknown as Partial<Settings>);
