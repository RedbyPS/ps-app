// Master 1.90 Nebula: the one time introduction of the recording orb inside the Dynamic Island (Mac Sources/ScreenRecOrbCore.swift) and of
// the meeting card's Record Audio and Record Video buttons (the capture side's words, orb-contract.md A3). Pure: words, who it is for,
// and the demo's frames on a fixture clock. views/RecOrbGuide.tsx draws the guide; core/featureintro.ts INTROS has the one entry.
//
// The demo is drawn from fixture time only. Nothing here or in the guide starts a recording, asks for access, opens a permission or
// changes a setting: it never talks to the Mac at all. "Settings, Screen recording" is a plain pointer, not a link.
// Words are a private draft (Rule Zero): ~/Projects/ps-handover-notes/v190/meeting-recording/orb-copy-draft.md.
import type { ScreenRecState } from "./screenrec.ts";

export const REC_ORB_INTRO = {
  id: "rec-orb-190",
  headline: "Recording now lives in the island",
  ask: "While Master records, a red dot sits inside the island. Tap it to pause or stop.",
  show: "Show me",
  later: "Later",
  steps: [
    "While a recording runs, a red dot and the time sit inside the island.",
    "Tap the dot to pause, resume or stop and save. Esc closes it.",
    "When a meeting is coming up or on, open the island and pick Record Audio or Record Video under its name, next to Join.",
    "Private mode hides the dot. The recording keeps going.",
  ],
  settings: "Settings, Screen recording",
  demoLabel: "Demo only. Nothing is recorded.",
  demoAria: "Demo: the red dot in the island counts in, records, opens its controls and pauses. Nothing is recorded.",
  close: "Close",
  // the demo's own fixture words (the Mac's words, drawn small)
  meeting: "Design review",
  meetingWhen: "in 1m",
  copyLink: "Copy Link",
  join: "Join",
  recordAudio: "Record Audio",
  recordVideo: "Record Video",
  countIn: "Recording starts in",
  recording: "Recording",
  paused: "Paused",
  pause: "Pause",
  resume: "Resume",
  stop: "Stop and save",
} as const;

/** Every word the intro and its demo can show. */
export function recOrbIntroCopy(): string[] {
  const w = REC_ORB_INTRO;
  return [w.headline, w.ask, w.show, w.later, ...w.steps, w.settings, w.demoLabel, w.demoAria, w.close, w.meeting, w.meetingWhen, w.copyLink, w.join,
    w.recordAudio, w.recordVideo, w.countIn, w.recording, w.paused, w.pause, w.resume, w.stop];
}

/** Who sees it: only on the Mac (the island is the Mac's), only where the recorder is in this build (the same rule that offers Screen
 *  recording in Settings, settingsShows), never while private mode is on (it waits), and only for people updating (updaterProbe).
 *  Anything not known yet waits ("unknown"): it never shows on a guess. Nothing is asked of macOS: the Mac's saved state only. */
export function recOrbAudience(o: { mac: boolean; st: ScreenRecState | null; privateMode: boolean; updater: "done" | "open" | "unknown" }): "done" | "open" | "unknown" {
  if (!o.mac || !o.st || !o.st.featureOn) return "unknown";
  if (o.privateMode) return "unknown";
  return o.updater;
}
/** The intro may be on screen right now (checked again on every tick, since the read above is only redone every few minutes). */
export function recOrbMayShow(o: { privateMode: boolean }): boolean { return !o.privateMode; }

// ---------- the demo: a 16 second loop on a fixture clock ----------
export const DEMO_LOOP_MS = 16_000;
export interface DemoFrame {
  /** What the island shows: the meeting row with its buttons, the count in, the orb recording or paused, or nothing yet. */
  scene: "meeting" | "count" | "recording" | "paused";
  digit: number | null;
  /** The fixture time beside the orb and in the panel. */
  time: string;
  panelOpen: boolean;
  /** A soft ring where a tap lands (never with reduced motion). */
  tap: "orb" | "record" | "panel" | null;
}
const mmss = (s: number) => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, "0")}`;
/** The frame at `ms` into the loop. Reduced motion: no count in (the Mac skips it too) and no tap rings; the same steps otherwise. */
export function demoFrame(ms: number, calm: boolean): DemoFrame {
  const t = ((ms % DEMO_LOOP_MS) + DEMO_LOOP_MS) % DEMO_LOOP_MS / 1000;
  // 0 to 3: the meeting row, its Record Audio and Record Video buttons; 2.4 a tap on Record Audio
  if (t < 3) return { scene: "meeting", digit: null, time: "0:00", panelOpen: false, tap: !calm && t >= 2.4 ? "record" : null };
  // 3 to 6: the count in (skipped with reduced motion)
  if (t < 6 && !calm) return { scene: "count", digit: 3 - Math.floor(t - 3), time: "0:00", panelOpen: false, tap: null };
  const recStart = calm ? 3 : 6;
  // recording; 8 a tap on the orb opens the panel; 10 Pause; 12.5 Resume; 14.5 Esc folds it
  const pausedFrom = 10, pausedTo = 12.5;
  const run = t < pausedFrom ? t - recStart : t < pausedTo ? pausedFrom - recStart : t - recStart - (pausedTo - pausedFrom);
  const paused = t >= pausedFrom && t < pausedTo;
  return {
    scene: paused ? "paused" : "recording", digit: null, time: mmss(Math.max(0, run)),
    panelOpen: t >= 8 && t < 14.5, tap: calm ? null : t >= 7.6 && t < 8.3 ? "orb" : (t >= 9.6 && t < 10.2) || (t >= 12.1 && t < 12.7) ? "panel" : null,
  };
}
