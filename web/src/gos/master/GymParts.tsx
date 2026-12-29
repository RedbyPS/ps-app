// The small parts of the Master Gym (GymHome.tsx, GymLive.tsx): the shortcuts, the More sheet, the big number with its
// minus and plus, and the number pad. The look is fitness/gym-look.css, the phone's layout is gym.css.
import { useEffect, useRef, useState, type PointerEvent as RPointerEvent, type ReactNode } from "react";
import { haptic } from "../bridge";
import { NavIcons } from "../../fitness/Nav";
import type { FitSection } from "../../fitness/nav-logic";
import { stepValue } from "../../fitness/gym-logic";
import { fmtKg } from "../../core/fitness";
import { useFitSync } from "../../fitness/sync";
import { setFitTheme, type FitTheme } from "../../fitness/theme";
import { Overlay } from "../../fitness/Overlay";
import { GX, GX_SECTIONS } from "./gymwords";

export const Ico = ({ d, size = 24, w = 2.2 }: { d: string; size?: number; w?: number }) => (
  <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={w} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d={d} /></svg>
);
export const D = {
  tick: "M4.5 12.5l5 5L19.5 7", plus: "M12 5v14M5 12h14", minus: "M5 12h14", x: "M6 6l12 12M18 6L6 18", down: "M6 9l6 6 6-6", right: "M9 6l6 6-6 6", back: "M15 5l-7 7 7 7",
  swap: "M7 7h12l-3-3M17 17H5l3 3", up: "M12 19V6M6 11l6-6 6 6", low: "M12 5v13M6 13l6 6 6-6", drop: "M12 4v13M6 11l6 6 6-6M5 20h14", note: "M5 5h14v10H11l-4 4v-4H5z",
  sun: "M12 8a4 4 0 1 0 0 8 4 4 0 0 0 0-8zM12 2.5v2M12 19.5v2M2.5 12h2M19.5 12h2M5.3 5.3l1.4 1.4M17.3 17.3l1.4 1.4M5.3 18.7l1.4-1.4M17.3 6.7l1.4-1.4", moon: "M20 14.5A8.5 8.5 0 0 1 9.5 4a8.5 8.5 0 1 0 10.5 10.5z",
  sync: "M20 12a8 8 0 0 1-14.3 4.9M4 12A8 8 0 0 1 18.3 7.1M18.5 3v4.3h-4.3M5.5 21v-4.3h4.3", del: "M9 6h11v12H9l-6-6zM12.5 9.5l5 5M17.5 9.5l-5 5", camera: "M4 8h3l1.5-2h7L17 8h3v10H4zM12 10a3 3 0 1 0 0 6 3 3 0 0 0 0-6z",
};

/** The Gym's other screens: the same shortcuts at the end of its first page and in a workout's More. */
export function Shortcuts({ onPick }: { onPick: (k: FitSection) => void }) {
  return (
    <div className="gx-short">
      {GX_SECTIONS.map((s) => { const I = NavIcons[s.k]; return (
        <button type="button" key={s.k} data-sec={s.k} onClick={() => { haptic("press"); onPick(s.k); }}><I size={26} /><span>{s.t}</span></button>); })}
    </div>
  );
}
/** Sync (what it says, and a tap sends and pulls now) and the light look, as two rows. */
export function SyncAndLight({ theme }: { theme: FitTheme | null }) {
  const s = useFitSync(), light = theme === "light";
  return (
    <>
      {theme && (
        <button type="button" className="gy-row" role="switch" aria-checked={light} onClick={() => { haptic("press"); setFitTheme(light ? "dark" : "light"); }}>
          <Ico d={D.sun} /><span className="gy-row-t"><b>{GX.light}</b><small>{GX.lightLine}</small></span><i className={`gx-switch${light ? " on" : ""}`} aria-hidden="true" />
        </button>
      )}
      <button type="button" className={`gy-row gx-sync ${s.tone}${s.spinning ? " spin" : ""}`} onClick={() => { haptic("press"); s.force(); }}>
        <Ico d={D.sync} /><span className="gy-row-t"><b>{GX.sync}</b><small aria-live="polite">{s.text}</small></span>
      </button>
    </>
  );
}
/** More, in a workout: every other screen, the light look and Sync. The workout stays open behind it. */
export function GymMore({ theme, onPick, onLeave, onClose }: { theme: FitTheme | null; onPick: (k: FitSection) => void; onLeave: () => void; onClose: () => void }) {
  return (
    <Overlay label={GX.more} onClose={onClose}>
      {(close) => (
        <div className="gx-sheet">
          <SheetHead title={GX.gym} close={close} />
          <Shortcuts onPick={(k) => { close(); onPick(k); }} />
          <div className="gx-full">
            <SyncAndLight theme={theme} />
            <button type="button" className="gy-row" onClick={onLeave}><Ico d={D.x} /><span className="gy-row-t"><b>{GX.close}</b><small>{GX.closeLine}</small></span></button>
          </div>
        </div>
      )}
    </Overlay>
  );
}
export const SheetHead = ({ title, close, children }: { title: string; close: () => void; children?: ReactNode }) => (
  <header className="gx-sheet-h"><h3 className="gy-h">{title}{children}</h3><button type="button" className="gx-ic" onClick={close} aria-label={GX.cancel}><Ico d={D.x} /></button></header>
);

/** One number in hand: huge, with minus and plus under it. A tap on the number opens the pad. The tap counts even when the
 *  finger slides (a wet hand), a hold repeats. */
export function BigNumber({ unit, name, value, step, whole, onChange, onPad }: { unit: string; name: string; value: number | null; step: number; whole?: boolean; onChange: (n: number) => void; onPad: () => void }) {
  const [pend, setPend] = useState<number | null>(null);   // shown at once, before the saved copy lands
  const shown = pend ?? value, now = useRef(shown);
  now.current = shown;
  useEffect(() => { if (pend != null && value === pend) setPend(null); }, [value, pend]);
  useEffect(() => { if (pend == null) return; const t = window.setTimeout(() => setPend(null), 2500); return () => clearTimeout(t); }, [pend]);
  const hold = useRef<{ t: number; ran: boolean } | null>(null);
  useEffect(() => () => { if (hold.current) clearTimeout(hold.current.t); }, []);
  const add = (dir: number, save: boolean) => { const n = stepValue(now.current, dir * step); now.current = n; setPend(n); if (save) onChange(n); };
  const down = (dir: number) => (ev: RPointerEvent<HTMLButtonElement>) => {
    if (ev.pointerType === "mouse" && ev.button !== 0) return;
    try { ev.currentTarget.setPointerCapture(ev.pointerId); } catch { /* gone */ }
    if (hold.current) clearTimeout(hold.current.t);
    const h = { t: 0, ran: false };
    const again = (ms: number) => { h.t = window.setTimeout(() => { h.ran = true; add(dir, false); again(Math.max(70, ms * .8)); }, ms); };
    again(420);
    hold.current = h;
  };
  const up = (dir: number, tap: boolean) => {
    const h = hold.current; if (!h) return;
    hold.current = null; clearTimeout(h.t);
    if (h.ran) { if (now.current != null) onChange(now.current); } else if (tap) { haptic("press"); add(dir, true); }
  };
  const b = (dir: number, d: string, word: string) => (
    <button type="button" aria-label={`${word} ${name}`} onPointerDown={down(dir)} onPointerUp={() => up(dir, true)} onPointerCancel={() => up(dir, false)}
      onContextMenu={(e) => e.preventDefault()} onClick={(e) => { if (e.detail === 0) add(dir, true); }}><Ico d={d} size={30} w={2.6} /></button>
  );
  const text = shown == null ? "0" : whole ? String(shown) : fmtKg(shown);
  return (
    <div className="gx-num">
      <button type="button" className={`gx-num-v${shown == null ? " none" : ""}${text.length > 4 ? " long" : ""}`} onClick={() => { haptic("press"); onPad(); }} aria-label={`${name}: ${shown == null ? "none" : text}. ${GX.type}`}>
        <b className="gy-num">{text}</b><small>{unit}</small>
      </button>
      <div className="gx-num-b">{b(-1, D.minus, "Less")}{b(1, D.plus, "More")}</div>
    </div>
  );
}

/** The number pad: keys the size of a thumb, in the place of the steppers. The first key replaces what was there. */
export function Pad({ kind, value, unit, onSet, onClose }: { kind: "kg" | "reps"; value: number | null; unit: string; onSet: (n: number) => void; onClose: () => void }) {
  const [t, setT] = useState<string | null>(null);
  const shown = t ?? (value == null ? "0" : kind === "kg" ? fmtKg(value) : String(value));
  const n = Number(shown), ok = shown !== "" && Number.isFinite(n) && shown !== ".";
  const key = (k: string) => {
    haptic("press");
    setT((was) => {
      const s = was ?? "";
      if (k === "del") return was == null ? "" : s.slice(0, -1);
      if (k === ".") return s.includes(".") ? s : `${s || "0"}.`;
      const next = s === "0" ? k : s + k;
      return (kind === "kg" ? /^\d{0,3}(\.\d{0,2})?$/ : /^\d{0,3}$/).test(next) ? next : s;
    });
  };
  const done = () => { haptic("tick"); if (t != null && ok) onSet(n); onClose(); };
  useEffect(() => {
    const back = (e: Event) => { e.preventDefault(); e.stopImmediatePropagation(); onClose(); };
    const type = (e: KeyboardEvent) => {
      const k = e.key === "Backspace" ? "del" : e.key === "," ? "." : e.key;
      if (e.key === "Escape") { e.preventDefault(); e.stopImmediatePropagation(); onClose(); } else if (e.key === "Enter") { e.preventDefault(); done(); } else if (/^(\d|del)$/.test(k) || (k === "." && kind === "kg")) { e.preventDefault(); key(k); }
    };
    window.addEventListener("gos-back", back, true); window.addEventListener("keydown", type, true);
    return () => { window.removeEventListener("gos-back", back, true); window.removeEventListener("keydown", type, true); };
  });
  return (
    <div className="gx-pad" role="group" aria-label={unit} data-fit-owns-back="">
      <div className="gx-pad-h"><span className={`gx-pad-v${t == null ? " was" : ""}`}><b className="gy-num">{shown || "0"}</b><small>{unit}</small></span><button type="button" className="gy-btn" onClick={onClose}>{GX.cancel}</button></div>
      <div className="gx-pad-k">
        {["1", "2", "3", "4", "5", "6", "7", "8", "9"].map((k) => <button type="button" key={k} onClick={() => key(k)}>{k}</button>)}
        {kind === "kg" ? <button type="button" onClick={() => key(".")}>.</button> : <span />}
        <button type="button" onClick={() => key("0")}>0</button>
        <button type="button" onClick={() => key("del")} aria-label={GX.del}><Ico d={D.del} size={28} w={2} /></button>
      </div>
      <button type="button" className="gy-go" disabled={!ok} onClick={done}>{kind === "kg" ? GX.setKg(shown || "0") : GX.setReps(shown || "0")}</button>
    </div>
  );
}
