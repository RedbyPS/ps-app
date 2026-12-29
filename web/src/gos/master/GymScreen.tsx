// The Gym on the phone (Master 2.00): the workout while one is open, else the session with its Start (GymHome.tsx). After
// Finish it is back on the session, with "Workout saved" over it. FitnessApp.tsx shows it in place of its Home and Today.
import { useEffect, useRef, useState } from "react";
import { fitnessNow, type FitView } from "../../fitness/store";
import type { FitArg, FitSection } from "../../fitness/nav-logic";
import type { FitTheme } from "../../fitness/theme";
import type { FitChrome } from "../../fitness/FitnessApp";
import type { Summary } from "../../fitness/gym-logic";
import { SummaryCard } from "../../fitness/Gym";
import { GymHome } from "./GymHome";
import { GymLive } from "./GymLive";
import "./gym.css";

export function GymScreen({ v, live, theme, go, onHome, chrome }: { v: FitView; live: boolean; theme: FitTheme | null; go: (s: FitSection, arg?: FitArg) => void; onHome: () => void; chrome: FitChrome }) {
  const [done, setDone] = useState<{ id: string; s: Summary; label: string } | null>(null);
  const on = live && !!v.open;
  // The workout ended (or was never there): back to the first page, so Back never has an empty step.
  const was = useRef(false);
  useEffect(() => {
    if (on) { was.current = true; return; }
    if (!live || !v.ready) return;
    const t = window.setTimeout(onHome, was.current ? 0 : 800);   // one just started may still be landing
    was.current = false;
    return () => clearTimeout(t);
  }, [on, live, v.ready]); // eslint-disable-line react-hooks/exhaustive-deps
  if (!v.ready) return null;
  return (
    <>
      {on ? <GymLive key={v.open!.id} v={v} theme={theme} go={go} chrome={chrome} onFinished={(id, s, label) => setDone({ id, s, label: label.replace(" · ", ", ") })} />
        : <GymHome v={v} theme={theme} go={go} onClose={v.open ? chrome.onMin : chrome.onClose} />}
      {done && !on && <div className="fg gx-over"><SummaryCard id={done.id} s={done.s} label={done.label} onClose={() => { setDone(null); if (fitnessNow().open) go("gym"); }} /></div>}
    </>
  );
}
