// The switch between the new and the old Mac design: small, always there, bottom left of the Tab list, at the same spot in both
// designs (spot.ts). It sits on the page's body, over the list, so Edit mode does not shrink it; a big screen that opens over the list lies
// over it too (mac.css). Settings, Appearance has the same switch as a row (views/SettingsGroups.tsx).
// A press on it is nobody else's business: it takes no focus from what is being typed, closes no menu and starts no drag.
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { useEditing } from "../../views/EditMode";
import { onRelayout, tucked } from "../../ui/relayout";
import { sfx } from "../../ui/sfx";
import type { TabLayout } from "../../core/tablayout";
import { macDesign, setMacDesign } from "./on";
import { useMacDesign } from "./store";
import { SWITCH_B, SWITCH_LEFT, switchSpot, type Box } from "./spot";
import { MW } from "./words";
import "./mac.css";

const LIST = ".tm-overlay:not(.tm-docked):not(.en-pic)";   // en-pic: a small picture of a panel (views/editpics.ts)
/** The panels someone placed, and the page dots: laid out boxes, so neither Edit mode's zoom nor the new design's step aside counts. */
function placed(): Box[] {
  const out: Box[] = [];
  document.querySelectorAll<HTMLElement>(`${LIST} .ed-slot.ed-moved:not(.ed-hidden), ${LIST} .tw-page:not([data-park]) .tw-card`).forEach((e) => { if (e.offsetWidth) out.push({ left: e.offsetLeft, top: e.offsetTop, right: e.offsetLeft + e.offsetWidth, bottom: e.offsetTop + e.offsetHeight }); });
  return out;
}

export function MacSwitch({ layout, shown, page }: { layout: TabLayout; shown: boolean; page: string }) {
  const on = useMacDesign(), editing = useEditing();
  const btn = useRef<HTMLButtonElement>(null);
  const [spot, setSpot] = useState({ left: SWITCH_LEFT, bottom: SWITCH_B, free: true });
  useLayoutEffect(() => {
    const fit = () => {
      if (tucked()) return;
      const col = document.querySelector<HTMLElement>(`${LIST} .tm-side.tm-right`)?.offsetWidth || 300, w = btn.current?.offsetWidth || 120;
      const n = switchSpot(innerWidth, innerHeight, w, placed(), Math.min(300, col));
      setSpot((o) => (o.left === n.left && o.bottom === n.bottom && o.free === n.free ? o : n));
    };
    fit();
    const t = window.setTimeout(fit, 300), off = onRelayout(fit);
    return () => { window.clearTimeout(t); off(); };
  }, [layout, shown, page, editing, on]);
  useEffect(() => {
    const mine = (e: Event) => !!btn.current && e.target instanceof Node && btn.current.contains(e.target);
    const hush = (e: Event) => { if (!mine(e)) return; if (e.type === "mousedown") e.preventDefault(); e.stopImmediatePropagation(); };
    const click = (e: Event) => { if (!mine(e)) return; e.preventDefault(); e.stopImmediatePropagation(); sfx.click(); setMacDesign(!macDesign()); };
    const kinds = ["pointerdown", "mousedown", "pointerup", "mouseup", "dblclick"] as const;
    for (const k of kinds) window.addEventListener(k, hush, true);
    window.addEventListener("click", click, true);
    return () => { for (const k of kinds) window.removeEventListener(k, hush, true); window.removeEventListener("click", click, true); };
  }, []);
  return createPortal(
    <button ref={btn} type="button" role="switch" aria-checked={on} className={`mm-switch${on ? " on" : ""}${spot.free ? "" : " under"}`} style={{ left: `${spot.left}px`, bottom: `${spot.bottom}px` }}>
      <span className="mm-switch-t" aria-hidden="true"><i /></span>{MW.design}
    </button>, document.body);
}
