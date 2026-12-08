import { useEffect, useId, useRef, useState } from "react";
import type { ProductivityFeature } from "../core/productivity";
import { dndMutes } from "../core/dnd";
import { settingsData } from "../core/select";
import { vaultStore } from "../core/vault";
import { PS } from "../ps";
import { isPhoneBuild } from "../squad/phonehost";
import { frontIsProtected } from "./Tips";
import { primeSfx, sfxAudio } from "../ui/sfx";

const demos = {
  "plan-today": [
    ["Open Plan today from your list.", "Plan today", "45 min free", "Review designs", "30 min", "Send the brief", "25 min"],
    ["Move a task to tomorrow if it doesn't fit.", "Plan today", "15 min spare", "Review designs", "30 min", "Send the brief", "Tomorrow"],
    ["Select Start next when you're ready to work.", "Working on", "Timer running", "Review designs", "Started", "Send the brief", "Tomorrow"],
  ],
  "map-blocks": [
    ["In Map, choose Block task time or Add event.", "Map", "Tuesday", "Team check-in", "10:00 to 10:30", "Write the brief", "New block"],
    ["If it overlaps, choose the suggested free time or pick your own.", "Map", "Available at 10:30", "Team check-in", "10:00 to 10:30", "Write the brief", "10:30 to 11:00"],
    ["Save the block in PS. For an event, you can also choose Google Calendar.", "Map", "Saved in PS", "Team check-in", "10:00 to 10:30", "Write the brief", "10:30 to 11:00"],
  ],
  "resume-context": [
    ["Open a task editor and enter the next thing you want to do.", "Edit task", "Draft", "Review designs", "Next step", "Check the mobile mockup", ""],
    ["Add a source link if you need it. Save the context on the task.", "Edit task", "Context saved", "Check the mobile mockup", "Next step", "Design mockup", "Optional link"],
    ["When you return to your Mac, Welcome Back can show the step and let you open the source.", "Welcome Back", "Pick up here", "Check the mobile mockup", "Next step", "Open the source", "Link"],
  ],
  "smart-views": [
    ["Open Smart views and choose filters for open tasks.", "Smart views", "30 min or less", "Review designs", "30 min", "Quarterly plan", "90 min"],
    ["Pin this view so the same filters are ready next time.", "Smart views", "Short tasks pinned", "Review designs", "30 min", "", ""],
    ["Select Short tasks from your list to open the saved view.", "Pinned views", "Short tasks", "Review designs", "30 min", "", ""],
  ],
} as const satisfies Record<ProductivityFeature, readonly (readonly [string, string, string, string, string, string, string])[]>;
const PLAY = "ps:productivity-demo-play";
const REDUCED = "(prefers-reduced-motion: reduce)";

function cue(step: number, tones: OscillatorNode[]) {
  const st = settingsData(vaultStore.get());
  const device = isPhoneBuild() ? "phone" : PS ? "mac" : "web";
  if (st.privateMode || (PS && frontIsProtected()) || dndMutes(st.dnd, "sounds", Date.now(), device)) return;
  const { a, v } = sfxAudio();
  if (!a || a.state !== "running") return;
  const notes = [[330, 440], [392, 523], [440, 587, 659]][step] ?? [];
  notes.forEach((hz, i) => {
    const at = a.currentTime + i * 0.07;
    const tone = a.createOscillator(), gain = a.createGain();
    tone.type = "sine";
    tone.frequency.value = hz;
    gain.gain.setValueAtTime(0, at);
    gain.gain.linearRampToValueAtTime(0.035 * v, at + 0.025);
    gain.gain.exponentialRampToValueAtTime(0.0001, at + 0.22);
    tone.connect(gain).connect(a.destination);
    tone.start(at);
    tone.stop(at + 0.23);
    tones.push(tone);
    tone.onended = () => { tone.disconnect(); gain.disconnect(); };
  });
}

export function ProductivityDemo({ feature, autoplay = false, silent = false }: {
  feature: ProductivityFeature; autoplay?: boolean; silent?: boolean;
}) {
  const stageId = useId();
  const scenes = demos[feature];
  const [step, setStep] = useState<number | null>(autoplay ? 0 : null);
  const [playing, setPlaying] = useState(() => autoplay && !window.matchMedia(REDUCED).matches);
  const [heard, setHeard] = useState(false);
  const [reduced, setReduced] = useState(() => window.matchMedia(REDUCED).matches);
  const tones = useRef<OscillatorNode[]>([]);
  const stopSound = () => {
    for (const tone of tones.current.splice(0)) {
      tone.disconnect();
      try { tone.stop(); } catch { /* already ended */ }
    }
  };
  useEffect(() => stopSound, []);
  useEffect(() => {
    const stop = () => {
      stopSound();
      setPlaying(false);
      setHeard(false);
    };
    const visible = () => { if (document.visibilityState !== "visible") stop(); };
    const other = (e: Event) => { if ((e as CustomEvent<string>).detail !== stageId) stop(); };
    const motion = window.matchMedia(REDUCED);
    const motionChanged = () => { setReduced(motion.matches); if (motion.matches) stop(); };
    document.addEventListener("visibilitychange", visible);
    window.addEventListener(PLAY, other);
    motion.addEventListener("change", motionChanged);
    return () => {
      document.removeEventListener("visibilitychange", visible);
      window.removeEventListener(PLAY, other);
      motion.removeEventListener("change", motionChanged);
    };
  }, [stageId]);
  useEffect(() => {
    if (step === null) return;
    stopSound();
    if (!silent && heard && document.visibilityState === "visible") cue(step, tones.current);
    if (!playing || step >= scenes.length - 1) return;
    const timer = window.setTimeout(() => {
      if (document.visibilityState === "visible" && !window.matchMedia(REDUCED).matches) setStep(step + 1);
      else setPlaying(false);
    }, 2350);
    return () => window.clearTimeout(timer);
  }, [step, playing, heard, scenes.length, silent]);
  const activate = () => {
    window.dispatchEvent(new CustomEvent(PLAY, { detail: stageId }));
    if (!silent) { primeSfx(); setHeard(true); }
  };
  const play = () => {
    activate();
    setPlaying(!window.matchMedia(REDUCED).matches);
    setStep(0);
  };
  const [caption, title, status, first, firstBadge, second, secondBadge] = scenes[step ?? 0];
  const final = step === scenes.length - 1;
  const close = () => { stopSound(); setPlaying(false); setStep(null); };
  const playback = () => {
    if (final || reduced) { play(); return; }
    if (playing) { stopSound(); setHeard(false); setPlaying(false); return; }
    activate();
    setPlaying(true);
  };
  return <>
    {!autoplay && <button type="button" className="tm-ed-chip productivity-demo-open" aria-expanded={step !== null}
      aria-controls={stageId} onClick={step === null ? play : close}>{step === null ? "Watch how it works" : "Close demo"}</button>}
    {step !== null && <div id={stageId} className="productivity-demo">
    <div className="productivity-demo-stage" data-stage={step} aria-hidden="true">
      <div className="productivity-demo-panel" key={step}>
        <div className="productivity-demo-title"><strong>{title}</strong><span>{status}</span></div>
        <div className="productivity-demo-row"><span>{first}</span>{firstBadge && <b>{firstBadge}</b>}</div>
        {second && <div className="productivity-demo-row"><span>{second}</span>{secondBadge && <b>{secondBadge}</b>}</div>}
      </div>
    </div>
    <p className="productivity-demo-caption" aria-live="polite">{caption}</p>
    <div className="productivity-demo-tools" aria-label="Walkthrough controls">
      <button className="tm-ed-chip" type="button" aria-disabled={final}
        onClick={() => { if (!final) { activate(); setPlaying(false); setStep(step + 1); } }}>Next step</button>
      <button className="tm-ed-chip" type="button" onClick={playback}>
        {final ? "Replay" : reduced ? "Back to start" : playing ? "Pause" : "Resume"}
      </button>
    </div>
    </div>}
  </>;
}
