// What the parts of the two Mac designs share: which design shows (useMacDesign), what the side pane shows (nothing, Meetings,
// Inbox, Everything, or one panel), and what a part does when the design changes under it (useMacTurn).
import { useEffect, useRef, useSyncExternalStore } from "react";
import { macDesign, onMacDesign } from "./on";

/** Is the new Mac design showing? Follows the switch at once. */
export const useMacDesign = () => useSyncExternalStore(onMacDesign, macDesign, macDesign);

export type PaneId = "meetings" | "inbox" | "more" | "clocks" | "screentime";
type State = { pane: PaneId | null; from: PaneId | null };
let st: State = { pane: null, from: null };
const subs = new Set<() => void>();
const sub = (f: () => void) => { subs.add(f); return () => { subs.delete(f); }; };
function paint() { const d = document.documentElement; if (st.pane) d.dataset.mmPane = st.pane; else delete d.dataset.mmPane; }
export function setPane(pane: PaneId | null, from: PaneId | null = null) {
  if ((pane && !macDesign()) || (st.pane === pane && st.from === from)) return;
  st = { pane, from }; paint(); subs.forEach((f) => f());
}
export const paneNow = () => st.pane;
export const usePane = () => useSyncExternalStore(sub, () => st);
/** A panel that opens by hover or a click of its own shows open while the pane holds it. */
export const useInPane = (id: PaneId) => useSyncExternalStore(sub, () => st.pane === id);

/** The design just changed (turn.ts), before anything is drawn. toNew: to the new one. pane: what was open in the old design and opens
 *  in the pane now, or what the pane showed and opens where the old design shows it. */
export type Turn = { toNew: boolean; pane: PaneId | null };
const turns = new Set<(t: Turn) => void>();
export function sayTurn(t: Turn) { [...turns].forEach((f) => f(t)); }
export function useMacTurn(f: (t: Turn) => void) {
  const now = useRef(f);
  now.current = f;
  useEffect(() => { const g = (t: Turn) => now.current(t); turns.add(g); return () => { turns.delete(g); }; }, []);
}
export const macTurnListeners = () => turns.size + subs.size;
