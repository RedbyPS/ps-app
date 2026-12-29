// The Dynamic Orb's switch, the pure half (Master 1.88; the Mac's side is ps-mac Sources/OrbitFeed.swift).
// The orb itself is drawn by the Mac app. The page only has its On/Off switch in Settings, Mac. The choice is local to
// that Mac: it lives in the Mac's own preferences (UserDefaults "orbit.prefs"), never in the vault's settings, so it
// never syncs and no other device sees it. Nothing about a chat ever reaches the page except how many there are.
//   page -> Mac   {type:"orbit:set", enabled}            a click on the switch
//   page -> Mac   {type:"orbit:get"}                     the switch came on screen: how do things stand?
//   Mac -> page   {type:"orbit:state", enabled, chats}   on or off, and the number of chats it shows (a count only)
export type OrbitState = { enabled: boolean; chats: number };
export const ORBIT_STATE = "orbit:state";
export const ORBIT_NAME = "Dynamic Orb";
/** The one line under the name in Settings. */
export const ORBIT_LINE = "A circle with a branch for each AI chat on this Mac. Names only. Adds its hooks to Claude Code and Codex.";

/** The Mac's answer, checked: a boolean and a small whole number, nothing else is kept. null: not a usable answer. */
export function cleanOrbitState(m: unknown): OrbitState | null {
  if (!m || typeof m !== "object") return null;
  const o = m as { type?: unknown; enabled?: unknown; chats?: unknown };
  if (o.type !== ORBIT_STATE || typeof o.enabled !== "boolean") return null;
  const n = typeof o.chats === "number" && Number.isFinite(o.chats) ? Math.max(0, Math.min(999, Math.floor(o.chats))) : 0;
  return { enabled: o.enabled, chats: o.enabled ? n : 0 };
}
/** What the switch shows: on until the Mac says otherwise (the Dynamic Orb is on unless switched off). */
export const orbitShown = (s: OrbitState | null | undefined): boolean => (s ? s.enabled : true);
/** The click on the switch, as the Mac takes it. Only a real boolean goes out. */
export const orbitSetMessage = (enabled: boolean) => ({ type: "orbit:set" as const, enabled: enabled === true });
export const orbitGetMessage = () => ({ type: "orbit:get" as const });
