// Master 1.80 the Do Not Disturb moon (the developer, 1 Dec 2026: "so you KNOW you're in DND").
// 1. The Tab list: a purple moon that floats at the top right, just left of Screen time, while Do Not Disturb is on.
//    A click opens the Do Not Disturb settings (views/DndSettings.tsx). It comes in and goes out with a soft sound.
// 2. The Dynamic Island (ps-mac IslandDndMoon.swift): the same moon at the island's far left, before the task, on by default
//    whenever Do Not Disturb is on. The first time it shows, a small card under the island asks "Show Do Not Disturb on your
//    island?" with Yes and No. No hides the island's moon; a switch in the Do Not Disturb settings changes it later. Closing
//    the card without an answer counts as Yes (the moon stays, as it was by default).
// This file is the page's half, pure (no vault, no clock of its own): the synced choice, what the Mac is told, and the
// settings patch for each answer. The page tells the Mac with the Do Not Disturb state it already sends (src/dnd.ts), so the
// Mac's own end time clock (DND.swift) hides the moon on time.
//
// Synced as settings.dndIsland, its own top level object, NOT inside settings.dnd or settings.island: older builds rewrite
// settings.island through islandPrefs (known fields only). A top level key is carried as it is by every build (core/cardsync.ts
// settingsWrite spreads the stored record), and fields a newer build adds inside it are kept here (core/keepunknown.ts rule).
import type { Settings } from "./model";
import { dndActive, type Dnd } from "./dnd.ts";
import type { EditTone } from "./editsounds";

/** How the choice was last made: the card showed (seen), Yes, No, the card closed without an answer, or the switch. */
export type DndIslandAnswer = "seen" | "yes" | "no" | "closed" | "settings";
export const DND_ISLAND_ANSWERS: readonly DndIslandAnswer[] = ["seen", "yes", "no", "closed", "settings"];
/** What settings.dndIsland holds (any other field is a newer build's and is kept). */
export interface DndIslandStored { show?: boolean; answer?: DndIslandAnswer }
export interface DndIslandPrefs {
  /** The island's moon shows while Do Not Disturb is on. On unless switched off. */
  show: boolean;
  /** The first time question was already asked (on any Mac), or the switch was used. */
  asked: boolean;
  answer: DndIslandAnswer | null;
}

export const DND_ISLAND_WORDS = { title: "Show Do Not Disturb on your island?", yes: "Yes", no: "No" } as const;
/** The switch in the Do Not Disturb settings. */
export const DND_ISLAND_SWITCH = { label: "Moon on the island", on: "Shows at the island's left while it is on", off: "Hidden on the island" } as const;

const obj = (v: unknown): Record<string, unknown> => (v && typeof v === "object" && !Array.isArray(v) ? v as Record<string, unknown> : {});

/** The choice, cleaned: anything odd is the default (shown, never asked). */
export function dndIslandPrefs(v: unknown): DndIslandPrefs {
  const o = obj(v);
  const answer = DND_ISLAND_ANSWERS.includes(o.answer as DndIslandAnswer) ? o.answer as DndIslandAnswer : null;
  return { show: o.show !== false, asked: answer !== null, answer };
}

/** The Tab list's moon: shows while Do Not Disturb is on (its own end time counted). */
export const tabMoonShows = (d: Dnd | null | undefined, now = Date.now()): boolean => dndActive(d, now);
/** The island's moon: Do Not Disturb on, and not switched off. */
export const islandMoonShows = (d: Dnd | null | undefined, v: unknown, now = Date.now()): boolean => dndActive(d, now) && dndIslandPrefs(v).show;
/** The first time question is due: Do Not Disturb on and the moon about to show for the first time. */
export const dndIslandAskDue = (d: Dnd | null | undefined, v: unknown, now = Date.now()): boolean => islandMoonShows(d, v, now) && !dndIslandPrefs(v).asked;

/** What the Mac is told inside the Do Not Disturb state ({type:"dnd", state:{..., moon}}): the choice and the question's words
 *  while it is due. Whether Do Not Disturb is on the Mac knows itself (DND.swift, with its own end time). */
export function dndMoonNative(v: unknown): { show: boolean; ask: boolean; words: typeof DND_ISLAND_WORDS | null } {
  const p = dndIslandPrefs(v);
  return { show: p.show, ask: p.show && !p.asked, words: p.show && !p.asked ? DND_ISLAND_WORDS : null };
}

/** The stored object with these changes: every field this build does not know (a newer build's) kept as stored. */
const withPrefs = (stored: unknown, show: boolean, answer: DndIslandAnswer): NonNullable<Settings["dndIsland"]> => ({ ...obj(stored), show, answer });

/**
 * The settings patch for one answer, from the newest saved settings, or null when nothing changes.
 * - "seen": the card showed. Only the first time: the moon keeps showing, and no Mac asks again.
 * - "yes" / "no": the moon shows, or is hidden on the island.
 * - "closed": the card went without an answer (its close button, or it timed out): counts as Yes. A Yes or No already given wins.
 * - "on" / "off": the switch in the Do Not Disturb settings (the question is never asked after it).
 */
export function dndIslandPatch(answer: unknown, st: Partial<Settings> | null | undefined): Pick<Settings, "dndIsland"> | null {
  const stored = st?.dndIsland;
  const p = dndIslandPrefs(stored);
  const out = (show: boolean, a: DndIslandAnswer) => (p.show === show && p.answer === a ? null : { dndIsland: withPrefs(stored, show, a) });
  switch (answer) {
    case "seen": return p.asked ? null : out(p.show, "seen");
    case "yes": return out(true, "yes");
    case "no": return out(false, "no");
    case "closed": return p.answer === "yes" || p.answer === "no" ? null : out(p.show, "closed");
    case "on": return out(true, p.answer && p.answer !== "seen" ? p.answer : "settings");
    case "off": return out(false, p.answer && p.answer !== "seen" ? p.answer : "settings");
    default: return null;
  }
}

/** What the Tab list's moon plays as Do Not Disturb turns on or off: null the first time it draws (no sound on open). */
export function moonCue(was: boolean | null, now: boolean): "dnd-on" | "dnd-off" | null {
  if (was === null || was === now) return null;
  return now ? "dnd-on" : "dnd-off";
}

/** The two sounds (ps-mac Sfx.swift has the same numbers; the island plays them too). Soft and short: a low airy rise into two
 *  quiet glass notes as it turns on, and the same falling away as it turns off. wave: 0 sine, 1 triangle, 3 soft noise. */
export const DND_TONES = {
  "dnd-on": [
    { f: 500, to: 1700, dur: 0.32, peak: 0.035, wave: 3, at: 0 },
    { f: 739.99, dur: 0.42, peak: 0.05, wave: 0, at: 0.06 },
    { f: 1108.73, dur: 0.6, peak: 0.04, wave: 0, at: 0.16 },
    { f: 2217.46, dur: 0.3, peak: 0.01, wave: 0, at: 0.17 },
  ],
  "dnd-off": [
    { f: 1600, to: 520, dur: 0.3, peak: 0.03, wave: 3, at: 0 },
    { f: 1108.73, dur: 0.3, peak: 0.04, wave: 0, at: 0.03 },
    { f: 739.99, to: 698.46, dur: 0.45, peak: 0.04, wave: 0, at: 0.12 },
  ],
} satisfies Record<"dnd-on" | "dnd-off", EditTone[]>;
