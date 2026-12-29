// Master 1.80 the island's grey bar (the developer, 1 Dec 2026: when the Dynamic Island is off, "the small grey bar" stays where the
// island last was, so it is easy to bring back; "When you go on the tab overlay, I want the small grey bar to be visible").
// Right click the bar: Turn on (the island comes back with an animation and a sound). Right click the island's own grey
// line: Turn off, or Turn off and hide the bar ("the grey bar disappears"); Settings brings it back.
// This file is the page's half, pure (no vault, no clock): the synced choice, what the page tells the Mac, and the
// settings patch for each answer from the Mac's menus. ps-mac IslandGhostBar.swift draws the bar and its menu.
//
// Synced as settings.islandBar, its own top level object, NOT inside settings.island: an older build reads and writes
// settings.island through islandPrefs, which keeps only the fields it knows, so a choice kept there would be lost the
// first time an older build saved any island setting. A top level key is carried as it is by every build
// (core/cardsync.ts settingsWrite spreads the stored record), and fields a newer build adds inside it are kept here too.
import type { Settings } from "./model";

/** When the bar shows while the island is off or hidden: in the Tab list only (the default), also outside it as a faint
 *  bar, or never (Turn off and hide the bar). */
export type BarShow = "tab" | "always" | "never";
export const BAR_SHOWS: readonly BarShow[] = ["tab", "always", "never"];
export const BAR_DEFAULT: BarShow = "tab";
export interface IslandBarPrefs { show: BarShow }

/** The choice, cleaned: anything unknown is the default. */
export function islandBarPrefs(v: unknown): IslandBarPrefs {
  const o = v && typeof v === "object" && !Array.isArray(v) ? v as Record<string, unknown> : {};
  return { show: BAR_SHOWS.includes(o.show as BarShow) ? o.show as BarShow : BAR_DEFAULT };
}

/** The stored object with one change: every field this build does not know (a newer build's) kept as stored. */
function withShow(stored: unknown, show: BarShow): Record<string, unknown> {
  const o = stored && typeof stored === "object" && !Array.isArray(stored) ? stored as Record<string, unknown> : {};
  return { ...o, show };
}

/** The island's modes the bar may turn it back on to. */
export type OnMode = "notch" | "pill";
const onMode = (v: unknown): OnMode | null => (v === "notch" || v === "pill" ? v : null);

/** What the Mac's menus send back ({type:"islandAction"}): action "islandMode" with id "on|notch", "on|pill" (the
 *  mode this Mac last had on; "on" alone means Around the notch), "off" or "offHide"; action "islandBar" with id
 *  "tab", "always" or "never" (Settings, and Hide the bar on the bar's own menu). */
export type BarAnswer = { action: "islandMode"; id: string } | { action: "islandBar"; id: string };

/**
 * The settings patch for one answer, from the newest saved settings, or null when nothing changes (a second click, an
 * answer that is not one). Turn off keeps the bar (and brings a hidden bar back, since the person chose the kind of off
 * that keeps it); Turn off and hide the bar hides it; Turn on goes back to the mode this Mac last had on.
 */
export function barAnswerPatch(a: { action?: unknown; id?: unknown }, st: Partial<Settings> | null | undefined): Partial<Settings> | null {
  const id = typeof a.id === "string" ? a.id : "";
  const mode = st?.island && typeof st.island === "object" ? st.island.mode : "notch";
  const bar = islandBarPrefs(st?.islandBar);
  if (a.action === "islandBar") {
    const show = BAR_SHOWS.includes(id as BarShow) ? id as BarShow : null;
    return show && show !== bar.show ? { islandBar: withShow(st?.islandBar, show) } : null;
  }
  if (a.action !== "islandMode") return null;
  if (id === "off" || id === "offHide") {
    const show: BarShow = id === "offHide" ? "never" : bar.show === "never" ? BAR_DEFAULT : bar.show;
    const patch: Partial<Settings> = {};
    if (mode !== "off") patch.island = { mode: "off" } as Settings["island"];
    if (show !== bar.show) patch.islandBar = withShow(st?.islandBar, show);
    return Object.keys(patch).length ? patch : null;
  }
  if (id === "on" || id.startsWith("on|")) {
    if (mode !== "off") return null;
    return { island: { mode: onMode(id.slice(3)) ?? "notch" } as Settings["island"] };
  }
  return null;
}

/** What the island's state tells the Mac about the bar: only while the vault is open (signed out or locked the island is
 *  off for that reason, and the bar never shows then). */
export function barState(st: Partial<Settings> | null | undefined): BarShow {
  return islandBarPrefs(st?.islandBar).show;
}

/** The words of the bar's choice in Settings (views/IslandSettings.tsx). */
export const BAR_LABELS: Record<BarShow, string> = { tab: "In the Tab list", always: "Always, faint", never: "Hidden" };
