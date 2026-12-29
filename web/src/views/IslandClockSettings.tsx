// Master 1.80 island timers (core/islandclock.ts): Settings, Dynamic Island, Progress check-ins. The 10 timer and 10 stopwatch
// designs with small live previews (hover one, or Show animations, for its 5 second sample, like the Mac's right click menu), Off,
// and putting the clock back on the island. Kept simple: one click picks a design. Check-ins come through Do Not Disturb by
// default; the switch that holds them lives in the Do Not Disturb settings (views/DndSettings.tsx), and this only says so.
import { useEffect, useRef, useState } from "react";
import type { Settings } from "../core/model";
import { settingsData } from "../core/select";
import { islandPrefs } from "../core/island";
import { dndMutes } from "../core/dnd";
import * as C from "../core/islandclock";
import { useVault } from "../ui/kit";
import { sfx } from "../ui/sfx";
import { taskMapActions } from "./TaskMap";
import { ClockArt } from "./IslandClockArt";
import "./islandclock.css";

const reduced = () => typeof matchMedia === "function" && matchMedia("(prefers-reduced-motion: reduce)").matches;
const LEGACY = ["ring", "sand", "text", "line"];

/** The sample's progress, 0 to 1 over 5 seconds from `from` (null: still, at a resting moment). */
function useSample(from: number | null): number | null {
  const [t, setT] = useState<number | null>(null);
  useEffect(() => {
    if (from === null || reduced()) { setT(null); return; }
    let raf = 0;
    const step = () => {
      const x = (Date.now() - from) / C.SAMPLE_MS;
      if (x >= 1) { setT(null); return; }
      setT(Math.max(0, x));
      raf = requestAnimationFrame(step);
    };
    raf = requestAnimationFrame(step);
    return () => cancelAnimationFrame(raf);
  }, [from]);
  return t;
}

/** One design's tile: its preview (still, or its 5 second sample on hover or Show animations), its name and line. */
function DesignTile({ k, label, line, on, all, onPick }: { k: string; label: string; line: string; on: boolean; all: number | null; onPick: () => void }) {
  const [hov, setHov] = useState<number | null>(null);
  const t = useSample(hov ?? all);
  const timer = C.TIMERS.some((x) => x.k === k);
  const rest = timer ? 0.34 : 1334 / 3600;
  return (
    <button type="button" role="radio" aria-checked={on} className={`ip-look ic-tile${on ? " on" : ""}`} onClick={onPick}
      onMouseEnter={() => { setHov(Date.now()); sfx.hover(); }} onMouseLeave={() => setHov(null)}>
      <span className="ip-isle ic-isle" aria-hidden="true"><ClockArt k={k} t={t ?? rest} /></span>
      <b>{label}</b>
      <span>{line}</span>
    </button>
  );
}

/** Under Progress check-ins: the island's timer and stopwatch. */
export function ClockBody() {
  const v = useVault();
  const st = v.status === "unlocked" ? settingsData(v) : null;
  const isl = islandPrefs(st?.island);
  const p = C.clockPrefs(st?.islandClock, isl.progress.look);
  const [all, setAll] = useState<number | null>(null);
  const allTimer = useRef(0);
  useEffect(() => () => clearTimeout(allTimer.current), []);
  const save = (change: Partial<C.ClockPrefs>) => {
    if (!st) return;
    const patch: Partial<Settings> = { islandClock: change as Record<string, unknown> };
    // Older builds read the 1.77 look: kept in step while the picked timer is one of the four it knows.
    if (change.timer && LEGACY.includes(change.timer)) patch.island = { progress: { look: change.timer } } as Settings["island"];
    void taskMapActions.looks(patch);
  };
  const shown = C.clockShows(p, 1);
  const pick = (k: string) => { const c = C.pickDesign(k); if (c) { sfx.click(); save(c); } };
  // Only when the person chose to hold them in the Do Not Disturb settings and it is on now.
  const held = !!st && dndMutes(st.dnd, "island") && p.dndHold;
  return (
    <div className="ip-body ic-body">
      {held && <div className="ip-part"><span className="ip-hint ip-warn">{C.CLOCK_WORDS.held}</span></div>}
      <div className="ip-part">
        <span className="ic-head">
          <span className="te-label">{C.CLOCK_WORDS.timers}</span>
          <button type="button" className="te-chip" disabled={reduced()} onClick={() => { sfx.click(); setAll(Date.now()); clearTimeout(allTimer.current); allTimer.current = window.setTimeout(() => setAll(null), C.SAMPLE_MS + 200); }}>{C.CLOCK_WORDS.show}</button>
        </span>
        <div className="ip-looks ic-grid" role="radiogroup" aria-label={C.CLOCK_WORDS.timers}>
          {C.TIMERS.map((x) => <DesignTile key={x.k} k={x.k} label={x.label} line={x.line} all={all} on={p.on !== false && p.kind === "timer" && p.timer === x.k} onPick={() => pick(x.k)} />)}
        </div>
        <span className="ip-hint">Only on a task with an expected time. Without one, the stopwatch shows.</span>
      </div>
      <div className="ip-part">
        <span className="te-label">{C.CLOCK_WORDS.watches}</span>
        <div className="ip-looks ic-grid" role="radiogroup" aria-label={C.CLOCK_WORDS.watches}>
          {C.WATCHES.map((x) => <DesignTile key={x.k} k={x.k} label={x.label} line={x.line} all={all} on={p.on !== false && p.kind === "watch" && p.watch === x.k} onPick={() => pick(x.k)} />)}
        </div>
      </div>
      <div className="ip-part ip-try ic-row">
        {shown
          ? <button type="button" className="te-chip" onClick={() => { sfx.click(); save({ on: false }); }}>{C.CLOCK_WORDS.off}</button>
          : <button type="button" className="te-chip on" onClick={() => { sfx.click(); save({ on: true }); }}>{C.CLOCK_WORDS.turnOn}</button>}
        {p.dock && <button type="button" className="te-chip" onClick={() => { sfx.click(); save({ dock: null }); }}>{C.CLOCK_WORDS.reset}</button>}
      </div>
    </div>
  );
}
