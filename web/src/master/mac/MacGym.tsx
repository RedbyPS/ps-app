// The Gym's Today on the Mac, for both designs. In the new design an open workout is the approved phone screen itself (gos/master/
// GymLive.tsx, its look fitness/gym-look.css), only laid out for a wide window (gym-desk.css): Minimise and the other screens are
// already in the window's own bar and list, so those two buttons are not drawn twice. In the old design, and with no workout open, it
// is fitness/Gym.tsx as always.
import { useEffect, useState } from "react";
import { fitnessNow, type FitView } from "../../fitness/store";
import type { FitArg, FitSection } from "../../fitness/nav-logic";
import type { FitTheme } from "../../fitness/theme";
import type { FitChrome } from "../../fitness/FitnessApp";
import type { Summary } from "../../fitness/gym-logic";
import { Gym, SummaryCard } from "../../fitness/Gym";
import { dropGymPlace, handGymPlace } from "../../fitness/gymplace";
import { GymLive } from "../../gos/master/GymLive";
import { useMacDesign } from "./store";
import "../../gos/master/gym.css";
import "./gym-desk.css";

/** Something of the workout is open or being typed: a note, a search, a sheet, the number keys. */
function busy(): boolean {
  if (typeof document === "undefined") return false;
  const a = document.activeElement;
  return !!document.querySelector(".fit-scr :is(.fg-ov:not(.out), .gx-pad)") || (!!a?.closest(".fit-scr .fit-view") && /^(INPUT|TEXTAREA)$/.test(a.tagName));
}
/** The design of the workout screen. It follows the switch at once, except while something in it is open or being typed: then this one
 *  screen changes when that is closed, so no word is lost. Its colours change with everything else. */
function useGymDesign(): boolean {
  const mm = useMacDesign(), [held, setHeld] = useState(mm);
  const now = held !== mm && !busy() ? mm : held;
  if (now !== held) { handGymPlace(); setHeld(now); }
  useEffect(() => { if (now === mm) { dropGymPlace(); return; } const t = window.setInterval(() => { if (!busy()) { handGymPlace(); setHeld(mm); } }, 200); return () => clearInterval(t); }, [now, mm]);
  return now;
}

export function MacGym({ v, desk, theme, go, chrome, pick }: { v: FitView; desk: boolean; theme: FitTheme | null; go: (s: FitSection, arg?: FitArg) => void; chrome: FitChrome; pick: boolean }) {
  const isNew = useGymDesign();
  const [done, setDone] = useState<{ id: string; s: Summary; label: string } | null>(null);
  return (
    <>
      {isNew && v.open ? (
        <div className="gx-desk"><GymLive key={v.open.id} v={v} theme={theme} go={go} chrome={chrome} onFinished={(id, s, label) => setDone({ id, s, label: label.replace(" · ", ", ") })} /></div>
      ) : <Gym v={v} desk={desk} onOpen={(t) => go(t)} pick={pick} />}
      {done && !v.open && <div className="fg gx-over gx-desk-over"><SummaryCard id={done.id} s={done.s} label={done.label} onClose={() => { setDone(null); if (fitnessNow().open) go("gym"); }} /></div>}
    </>
  );
}
