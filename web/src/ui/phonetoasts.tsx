// Short messages on the phone (2.00). The website draws them among its pages, and on the phone those pages lie hidden under the
// home screen, so nobody ever saw one. Here they are drawn on top of everything, above the bottom bar.
// Two rules: never over a button he has to press, and gone the moment he moves on (another page, a sheet, a question, back).
import { useEffect, useLayoutEffect, useRef } from "react";
import { createPortal } from "react-dom";
import { apart, movedOn, type Box, type Scene } from "./phonetoastrules";

type Item = { id: number; text: string; action?: { label: string; run: () => void } };
// the list itself is a dialog on the Mac (.tm-overlay); on the phone it is the page
const LAYER = '[role="dialog"]:not(.tm-overlay), [role="alertdialog"], [aria-modal="true"]:not(.tm-overlay), .mx-sheet-wrap.open, .gos-sheet-wrap.open, .tm-add-layer, .gos-gym';
const PRESS = 'button, a[href], input, textarea, select, [role="button"], [contenteditable="true"]';
const seen = (e: Element) => e.checkVisibility?.({ visibilityProperty: true, opacityProperty: true, contentVisibilityAuto: true }) !== false && e.getClientRects().length > 0;

const numbers = new WeakMap<Element, number>();
let next = 0;
const numberOf = (e: Element) => { let n = numbers.get(e); if (!n) numbers.set(e, n = ++next); return n; };

function scene(): Scene {
  const home = document.querySelector(".gos-home");
  return {
    layers: [...document.querySelectorAll(LAYER)].filter(seen).map(numberOf),
    page: [home ? 1 : 0, home?.getAttribute("data-pane"), home?.getAttribute("data-show"), document.querySelector('.gos-dock [aria-current="page"]')?.getAttribute("data-spot"), location.pathname].join("|"),
  };
}
/** Above the bottom bar (the style sheet), then up past any button that would be under it. */
function place(el: HTMLElement) {
  el.style.removeProperty("bottom"); el.style.removeProperty("top");
  const r = el.getBoundingClientRect(), H = window.innerHeight;
  if (!r.height) return;
  const under = document.elementsFromPoint(r.left + r.width / 2, r.top + r.height / 2).find((e) => !el.contains(e)), layer = under?.closest(LAYER) ?? null;
  const boxes: Box[] = [...(layer ?? document).querySelectorAll(PRESS)]
    .filter((e) => !el.contains(e) && seen(e) && (layer || (e.closest(".gos-home, #root") ? !e.closest("li, .tm-row, .tm-scroll, .tm-left, .tm-right") : true)))   // a page scrolls on under it, as it does under the bottom bar; only what stands still there counts
    .map((e) => e.getBoundingClientRect());
  const top = parseFloat(getComputedStyle(document.documentElement).getPropertyValue("--gos-top")) || 0;
  const to = apart({ left: r.left, right: r.right, top: r.top, bottom: r.bottom }, boxes, top + 8);
  if (to !== null && to !== r.top) el.style.bottom = `${H - (to + r.height)}px`;
}

export function PhoneToasts({ list, drop }: { list: Item[]; drop: (ids: number[]) => void }) {
  const box = useRef<HTMLDivElement>(null), born = useRef(new Map<number, { at: number; scene: Scene }>());
  const ids = list.map((t) => t.id).join();
  useLayoutEffect(() => { if (box.current && list.length) place(box.current); }, [ids]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    if (!list.length) { born.current.clear(); return; }
    const now = scene();
    for (const t of list) if (!born.current.has(t.id)) born.current.set(t.id, { at: performance.now(), scene: now });
    let touched = 0;
    const touch = (e: Event) => { if (!box.current?.contains(e.target as Node)) touched = performance.now(); };
    const look = () => {
      const s = scene(), at = performance.now();
      const go = list.filter((t) => { const b = born.current.get(t.id)!; if (at - b.at < 350 && touched < b.at) { b.scene = s; return false; } return movedOn(b.scene, s, touched > b.at); });
      if (go.length) drop(go.map((t) => t.id));
    };
    const back = () => drop(list.map((t) => t.id));
    window.addEventListener("pointerdown", touch, true); window.addEventListener("keydown", touch, true); window.addEventListener("gos-back", back, true); window.addEventListener("popstate", back);
    const t = window.setInterval(look, 80);
    return () => { window.clearInterval(t); window.removeEventListener("pointerdown", touch, true); window.removeEventListener("keydown", touch, true); window.removeEventListener("gos-back", back, true); window.removeEventListener("popstate", back); };
  }, [ids]); // eslint-disable-line react-hooks/exhaustive-deps
  return createPortal(
    <div className="phone-toasts" role="status" aria-live="polite" ref={box}>
      {list.map((t) => (
        <div className="phone-toast" key={t.id}><span>{t.text}</span>
          {t.action && <button type="button" onClick={() => { t.action!.run(); drop([t.id]); }}>{t.action.label}</button>}</div>
      ))}
    </div>, document.body);
}
