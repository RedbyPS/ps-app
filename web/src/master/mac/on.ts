// The two Mac designs of 2.00 (23 Dec 2026): the new one (views/TaskMap.tsx draws the rail, the top of Today and the side pane, and
// html[data-mm] turns the new look on, mac.css) and 1.94's. The person switches between them while the app runs (MacSwitch.tsx).
//  - MAC_SWITCH: is there a new design in this build at all? On the Mac from version 1.94 by itself (ps-version.json), or with
//    VITE_MASTER_MAC=1 for an earlier version; VITE_MASTER_MAC=0 takes the design AND the switch away. Without it the Mac is exactly
//    1.93. Never on a phone or the website. Fixed when the app is built, so it may be read once.
//  - macDesign(): is the new design showing NOW? It can change at any moment: ask it when you need it, in React with useMacDesign()
//    (store.ts). Never keep its answer in a constant.
// Remembered on this Mac only (localStorage), never in the vault. The Mac app hears it at the start and at each change
// ({type:"macDesign", on}), for the island and the corner cards. Pure: no React.
import { from194 } from "../../gos/master/on.ts";
declare const __MASTER_VERSION__: { name: string } | undefined;
const env = ((import.meta as { env?: Record<string, string | undefined> }).env ?? {});
export const MAC_SWITCH: boolean = env.MODE === "ps" && (env.VITE_MASTER_MAC ? env.VITE_MASTER_MAC === "1"
  : from194(typeof __MASTER_VERSION__ === "undefined" ? undefined : __MASTER_VERSION__.name));

const KEY = "mac.design";
/** Anything but "old", and storage that cannot be read: the new design. */
const saved = (): boolean => { try { return localStorage.getItem(KEY) !== "old"; } catch { return true; } };
let want = MAC_SWITCH && saved(), on = want;
const subs = new Set<() => void>();
export const macDesign = (): boolean => on;
/** What was asked for, also while the change still waits for its picture (turn.ts). */
export const macDesignWanted = (): boolean => want;
export const onMacDesign = (f: () => void) => { subs.add(f); return () => { subs.delete(f); }; };
/** Asked for, and not on the page yet. */
export const macDesignDue = () => on !== want;
/** How many listen (the tests: switching twenty times leaves none behind). */
export const macDesignListeners = () => subs.size;

const page = () => (typeof document === "undefined" ? null : document.documentElement);
/** data-mm-room: this build has the switch, so the old design's left column leaves it its room (mac.css). */
function mark() { const d = page(); if (!d) return; d.dataset.mmRoom = ""; if (on) d.dataset.mm = ""; else { delete d.dataset.mm; delete d.dataset.mmPane; delete d.dataset.mmEdit; } }
function tell() {
  try { (globalThis as { webkit?: { messageHandlers?: { ps?: { postMessage(s: string): void } } } }).webkit?.messageHandlers?.ps?.postMessage(JSON.stringify({ type: "macDesign", on: want })); } catch { /* not inside the Mac app */ }
}
/** The change itself, in one go: the hook on <html> first, then everyone who listens. */
function flip() { if (on === want) return; on = want; mark(); [...subs].forEach((f) => f()); }
let turner: ((flip: () => void) => void) | null = null;
/** turn.ts plays the change on the Tab list's page; every other page just changes. */
export function setMacTurner(f: ((flip: () => void) => void) | null) { turner = f; }
function take(next: boolean): boolean {
  if (!MAC_SWITCH || next === want) return false;
  want = next;
  if (turner) turner(flip); else flip();
  return true;
}
/** The person's choice, on this page. */
export function setMacDesign(next: boolean) {
  if (!MAC_SWITCH || next === want) return;
  try { localStorage.setItem(KEY, next ? "new" : "old"); } catch { /* not remembered, still changed */ }
  take(next);
  tell();
}
/** Another page of the app changed it (its own storage event), or the Mac app says so. Never told back. */
export function followMacDesign(next: unknown) { if (typeof next === "boolean") take(next); }

/** Before the first paint: the look's hook on <html>, the word to the Mac app, and an ear for the app's other pages. */
export function startMacLook() {
  if (!MAC_SWITCH) return;
  mark(); tell();
  if (typeof window !== "undefined") window.addEventListener("storage", (e) => { if (e.key === KEY || e.key === null) take(saved()); });
}
