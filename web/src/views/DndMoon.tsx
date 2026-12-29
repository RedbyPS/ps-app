// Master 1.80 the Do Not Disturb moon (the developer, 1 Dec 2026: "so you KNOW you're in DND"; core/dndisland.ts). While Do Not Disturb is
// on, a purple crescent floats at the top right of the Tab list, just left of Screen time: a slow levitation with a soft glow
// and a shadow under it that breathes with it. It rises in with a little settle when Do Not Disturb turns on and sinks away
// when it turns off, each with a soft sound (only while the list is on screen, the Tab list's volume, never in a test copy's
// silence). A click opens the Do Not Disturb settings (views/DndSettings.tsx), the same card the cog opens.
// Reduced motion: no float, no settle; it fades in and out.
// Also here: the "Moon on the island" switch for the Do Not Disturb settings (Master on a Mac), which saves through the main
// window like every Tab list setting (master.ts cleanLooks, dndIslandOp).
import { useEffect, useRef, useState } from "react";
import type { Settings } from "../core/model";
import type { Snapshot } from "../core/vault";
import { activeMode, type DndOp } from "../core/dnd";
import { DND_ISLAND_SWITCH, DND_TONES, dndIslandPrefs, moonCue } from "../core/dndisland";
import { DndSettings } from "./DndSettings";
import { useDndNow } from "./Dnd";
import { masterOverlayShown } from "../master";
import { taskMapActions } from "./TaskMap";
import { sfx, toneSfx } from "../ui/sfx";
import "./dndmoon.css";

type Phase = "off" | "in" | "on" | "out";

/** The crescent: one shape (a circle with a round bite out of its top right), drawn here, not Apple's symbol. */
export function MoonGlyph({ size = 18 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" aria-hidden="true" className="dndm-glyph">
      <defs>
        <linearGradient id="dndm-fill" x1="0.15" y1="0.1" x2="0.85" y2="0.95">
          <stop offset="0" stopColor="#B7B5FF" />
          <stop offset="0.45" stopColor="#7D7AFF" />
          <stop offset="1" stopColor="#5E5CE6" />
        </linearGradient>
      </defs>
      <path d="M20.2 15.1A8.6 8.6 0 0 1 8.9 3.8a8.6 8.6 0 1 0 11.3 11.3z" fill="url(#dndm-fill)" />
    </svg>
  );
}

export function DndFloatMoon({ st, s, act, homeTz }: { st: Partial<Settings>; s: Snapshot; act: (o: DndOp) => Promise<unknown>; homeTz?: string }) {
  const on = useDndNow(st);
  const [phase, setPhase] = useState<Phase>(on ? "on" : "off");
  const [settings, setSettings] = useState(false);
  const was = useRef<boolean | null>(null);
  const btn = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    const cue = moonCue(was.current, on);
    was.current = on;
    if (cue === null) return;
    setPhase(on ? "in" : "out");
    if (masterOverlayShown()) toneSfx(cue, DND_TONES[cue]);   // the list is on screen: a soft sound with it
    // Safety net: the animation's end moves it on, but a hidden list may never run it.
    const t = window.setTimeout(() => setPhase((p) => (p === "in" ? "on" : p === "out" ? "off" : p)), 900);
    return () => clearTimeout(t);
  }, [on]);
  const mode = activeMode(st.dnd);
  const name = mode?.name || "Do Not Disturb";
  return (
    <span className="dndm-wrap" onMouseDown={(e) => e.stopPropagation()}>
      {phase !== "off" && (
        <button ref={btn} type="button" className={`dndm dndm-${phase}${settings ? " open" : ""}`}
          onAnimationEnd={(e) => {
            if (e.target !== e.currentTarget) return;
            if (e.animationName === "dndmIn" || e.animationName === "dndmFadeIn") setPhase((p) => (p === "in" ? "on" : p));
            if (e.animationName === "dndmOut" || e.animationName === "dndmFadeOut") setPhase((p) => (p === "out" ? "off" : p));
          }}
          onClick={() => { if (phase === "out") return; sfx.click(); setSettings((v) => !v); }}
          aria-haspopup="dialog" aria-expanded={settings} aria-label={`${name} is on. Open Do Not Disturb settings`}
          data-tip={`${name} is on`} data-tip-line="Click for Do Not Disturb settings">
          <span className="dndm-shadow" aria-hidden="true" />
          <span className="dndm-float" aria-hidden="true">
            <span className="dndm-halo" />
            <MoonGlyph size={18} />
          </span>
        </button>
      )}
      {settings && <DndSettings st={st} s={s} act={act} homeTz={homeTz} anchor={btn} onClose={() => setSettings(false)} />}
    </span>
  );
}

/** "Moon on the island" in the Do Not Disturb settings (Master on a Mac). On unless the person said No or switched it off. */
export function DndIslandSwitch({ st }: { st: Partial<Settings> }) {
  const show = dndIslandPrefs(st.dndIsland).show;
  return (
    <>
    <span className="dnd-h">Dynamic Island</span>
    <ul className="dnd-list">
      <li>
        <button type="button" role="switch" aria-checked={show} className={`dnd-row dnd-plain${show ? " muted" : ""}`}
          onClick={() => { sfx.click(); void taskMapActions.looks({ dndIslandOp: show ? "off" : "on" } as Partial<Settings>); }}>
          <span className="dndm-row-ic" aria-hidden="true"><MoonGlyph size={16} /></span>
          <span className="dnd-l">{DND_ISLAND_SWITCH.label}<em>{show ? DND_ISLAND_SWITCH.on : DND_ISLAND_SWITCH.off}</em></span>
          <i className="dnd-tog" aria-hidden="true"><b /></i>
        </button>
      </li>
    </ul>
    </>
  );
}
