// The Dynamic Orb's switch, the app half (Master 1.88). The rules and the messages are in core/orbit.ts; this keeps what
// the Mac last said for the Settings row. Nothing here is saved anywhere: not in the vault's settings, not in
// localStorage. The Mac keeps the choice (ps-mac OrbitFeed.swift, UserDefaults "orbit.prefs").
import { useSyncExternalStore } from "react";
import { cleanOrbitState, orbitGetMessage, orbitSetMessage, type OrbitState } from "./core/orbit.ts";
// No import of ./master here (it imports this file): master.ts hands its post over with bindOrbitShell.
let masterPost: (m: object) => void = () => {};
let state: OrbitState | null = null;
const listeners = new Set<() => void>();
/** master.ts, once: how to talk to the Mac shell. */
export function bindOrbitShell(post: (m: object) => void) { masterPost = post; }
/** From the Mac shell (both pages): true when the message was the Dynamic Orb's, so nothing else looks at it. */
export function orbitShellMessage(m: { type?: string }): boolean {
  if (m.type !== "orbit:state") return false;
  const next = cleanOrbitState(m);
  if (next && (!state || state.enabled !== next.enabled || state.chats !== next.chats)) { state = next; listeners.forEach((l) => l()); }
  return true;
}
/** null until the Mac answered (the switch waits, greyed, like every Mac setting). */
export function useOrbit(): OrbitState | null {
  return useSyncExternalStore((l) => { listeners.add(l); return () => { listeners.delete(l); }; }, () => state);
}
export function askOrbit() { masterPost(orbitGetMessage()); }
export function setOrbit(enabled: boolean) { masterPost(orbitSetMessage(enabled)); }
