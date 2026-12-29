// Travel mode (Master 1.80 "Altitude", the developer 1 Dec 2026), the page's pure rules. The Mac does the work (ps-mac Travel.swift,
// TravelCore.swift, TravelScene.swift); views/Travel.tsx draws the button, its menu, the 1.80 card and the settings.
// macOS only, every build. Nothing here is the developer only.
//
// - The button: a black button with a white plane and the words "Travel mode", the plane also large and faint behind
//   it, at the very bottom left of the Tab screen (the first thing in the row under Dimension X; the rest moves right).
//   Right click: Settings, Remove. Settings, Travel mode, Show the button brings it back.
// - Edit mode: a person whose Tab layout was moved from the default before 1.80 does not get the button forced into it.
//   They get the 1.80 card with the developer's approved words (CARD_WORDS) and drag the button to where it lives; it is then
//   saved in the Tab layout like any moved panel (core/tablayout.ts, kept by older builds through carryUnknown).
//   The choice ("row" or "card") is written once, in the layout record's own settings for the button (cfg.travel.place),
//   so moving some other panel later never takes the button out of its row.
// - On, off, the timer and the radios live on the Mac only (never synced): a longer timer or Off asks for the Mac
//   password there, which a synced setting could get around.
import { hideSlot, isDefault, moveSlot, putOnPage, showSlot, setCfg, type SlotPos, type TabLayout } from "./tablayout.ts";

export const TRAVEL_SLOT = "travel";

/** The developer's approved words (1 Dec 2026). Changed by nobody, not even the punctuation. */
export const BUTTON_WORDS = "Travel mode";
export const CARD_WORDS = "Meet Travel mode. Drag the button anywhere on your screen and let go. That is where it lives.";
export const ACTIVATED_WORDS = "Travel mode activated";
export const ISLAND_WORDS = "Maximum security mode has been engaged";

/** The other new words, plain and short (listed in the 1.80 handover). */
export const WORDS = {
  menuSettings: "Settings",
  menuRemove: "Remove",
  on: "On",
  turnOff: "Turn off",
  turnOn: "Turn on",
  close: "Close",
  settingsLine: "Restarts after 2 hours locked by default. Bluetooth can be switched off.",
  statusOff: "Off",
  statusOn: (since: string) => `On since ${since}`,
  restartLine: (m: number) => `Restarts after ${minutesLabel(m)} locked. Unlocking starts the time again.`,
  helperMissing: "The restart needs the restart helper. Set it up in Security.",
  setUp: "Set up",
  wifi: "Wi-Fi",
  bluetooth: "Bluetooth",
  radioOn: "On",
  radioOff: "Off",
  radioUnknown: "Not known yet",
  radioNone: "None on this Mac",
  backOn: "Turn back on",
  hotspot: "Instant Hotspot needs Wi-Fi and Bluetooth. Keep Bluetooth on to use it.",
  authNote: "Turning it off or a longer time asks for your Mac password.",
  button: "Show the button",
  buttonLine: "Bottom left of your Tab screen. Right click it to remove it.",
} as const;

/** What the Mac says when something did not happen. */
export const NOTES: Record<string, string> = {
  "not-allowed": "Travel mode stays as it was. Your Mac password or Touch ID is needed for that.",
  "protected": "Switch to another app first, then try again.",
  "radio-off-failed": "Some radios could not be switched off. Use Control Centre.",
  "radio-on-failed": "Some radios could not be switched back on. Use Control Centre.",
};

// ---------- the timer ----------
export const MINUTE_CHOICES = [30, 60, 120, 240, 480, 720] as const;
export const DEFAULT_MINUTES = 120;
export function minutesLabel(m: number): string {
  if (m < 60) return `${m} min`;
  const h = m / 60;
  return Number.isInteger(h) ? `${h} ${h === 1 ? "hour" : "hours"}` : `${Math.floor(h)} h ${m % 60} min`;
}
/** True when the new time is longer while Travel mode is on: the Mac will ask for the password. */
export const longerNeedsAuth = (on: boolean, from: number, to: number) => on && to > from;

// ---------- the Mac's state (window.__psTravel) ----------
export type Radio = "on" | "off" | "unknown" | "none";
export type TravelState = {
  on: boolean; since: number | null; minutes: number; wifi: boolean; bluetooth: boolean;
  radios: { wifi: Radio; bluetooth: Radio }; helper: string; note: string | null;
};
export const TRAVEL_OFF: TravelState = { on: false, since: null, minutes: DEFAULT_MINUTES, wifi: false, bluetooth: false, radios: { wifi: "unknown", bluetooth: "unknown" }, helper: "unknown", note: null };
const radio = (v: unknown): Radio => (v === "on" || v === "off" || v === "none" ? v : "unknown");
export function travelOf(m: unknown): TravelState {
  if (!m || typeof m !== "object") return TRAVEL_OFF;
  const o = m as Record<string, unknown>;
  const r = (o.radios && typeof o.radios === "object" ? o.radios : {}) as Record<string, unknown>;
  const mins = typeof o.minutes === "number" && Number.isInteger(o.minutes) && o.minutes >= 10 && o.minutes <= 1440 ? o.minutes : DEFAULT_MINUTES;
  return {
    on: o.on === true,
    since: o.on === true && typeof o.since === "number" && Number.isFinite(o.since) ? o.since : null,
    minutes: mins,
    wifi: o.wifi === true,   // legacy preference, read only
    bluetooth: o.bluetooth === true,
    radios: { wifi: radio(r.wifi), bluetooth: radio(r.bluetooth) },
    helper: typeof o.helper === "string" ? o.helper.slice(0, 20) : "unknown",
    note: typeof o.note === "string" && o.note in NOTES ? o.note : null,
  };
}
/** The restart helper is known to be missing (the restart would not happen). */
export const helperMissing = (s: TravelState) => s.helper !== "on" && s.helper !== "unknown" && s.helper !== "test";

// ---------- where the button lives ----------
export type TravelPlace = "row" | "card" | "placed" | "removed";
/** The layout without anything of the Travel button itself. */
function withoutTravel(l: TabLayout): TabLayout {
  const pos = { ...l.pos }; delete pos[TRAVEL_SLOT];
  const strip = <T>(m?: Record<string, T>) => { if (!m) return undefined; const c = { ...m }; delete c[TRAVEL_SLOT]; return Object.keys(c).length ? c : undefined; };
  const out: TabLayout = { pos, hidden: l.hidden.filter((h) => h !== TRAVEL_SLOT), at: l.at };
  if (l.extra?.length) out.extra = l.extra;
  const page = strip(l.page), size = strip(l.size), cfg = strip(l.cfg);
  if (page) out.page = page;
  if (size) out.size = size;
  if (cfg) out.cfg = cfg;
  return out;
}
/** The person moved, removed, added or resized something in Edit mode (the button itself does not count). */
export const movedFromDefault = (l: TabLayout) => !isDefault(withoutTravel(l));
/** What was decided and written down for this account, or null before 1.80's first look at it. */
export function decidedPlace(l: TabLayout): TravelPlace | null {
  if (l.hidden.includes(TRAVEL_SLOT)) return "removed";
  if (l.pos[TRAVEL_SLOT]) return "placed";
  const p = l.cfg?.[TRAVEL_SLOT]?.place;
  return p === "row" || p === "card" ? p : null;
}
/** Where the button is drawn now: what was decided, else what the first look would decide. */
export const travelPlace = (l: TabLayout): TravelPlace => decidedPlace(l) ?? (movedFromDefault(l) ? "card" : "row");
/** The first look (once the account's own layout is in): the decision to write, or null when there is nothing to write. */
export function firstLook(l: TabLayout, at: string): TabLayout | null {
  if (decidedPlace(l)) return null;
  return setCfg(l, TRAVEL_SLOT, { place: movedFromDefault(l) ? "card" : "row" }, at);
}
/** The card's drop: the button lives where it was let go. */
export const placeButton = (l: TabLayout, p: SlotPos, at: string, page?: string) => {
  const placed = moveSlot(l, TRAVEL_SLOT, p, at);
  return page ? putOnPage(placed, TRAVEL_SLOT, page, at) : placed;
};
/** Right click, Remove (or the card's Close): off the screen. Settings, Show the button brings it back. */
export const removeButton = (l: TabLayout, at: string) => hideSlot(l, TRAVEL_SLOT, at);
/** Settings, Show the button: back where it was, or at the bottom left. */
export function showButton(l: TabLayout, at: string): TabLayout {
  const shown = showSlot(l, TRAVEL_SLOT, at);
  return shown.pos[TRAVEL_SLOT] ? shown : setCfg(shown, TRAVEL_SLOT, { place: "row" }, at);
}
/** The card shows only while the button waits for its place. */
export const cardDue = (l: TabLayout) => travelPlace(l) === "card";

// ---------- sounds (ps-mac TravelCore.tones has the same numbers; the Mac plays them, travel:sfx) ----------
export type TravelTone = { f: number; to?: number; dur: number; peak: number; wave: 0 | 1 | 2 | 3; at: number };
export const TRAVEL_TONES = {
  "travel-press": [{ f: 240, to: 150, dur: 0.12, peak: 0.16, wave: 0, at: 0 }, { f: 1600, to: 1200, dur: 0.04, peak: 0.04, wave: 1, at: 0 }],
  "travel-place": [{ f: 330, to: 196, dur: 0.12, peak: 0.16, wave: 0, at: 0 }, { f: 1318.5, dur: 0.3, peak: 0.05, wave: 0, at: 0.05 }, { f: 1975.5, dur: 0.4, peak: 0.035, wave: 0, at: 0.1 }],
  "travel-tick": [{ f: 1900, to: 1500, dur: 0.025, peak: 0.05, wave: 1, at: 0 }],
  "travel-off": [{ f: 1046.5, to: 784, dur: 0.3, peak: 0.06, wave: 0, at: 0 }, { f: 659.25, to: 523.25, dur: 0.45, peak: 0.06, wave: 0, at: 0.14 }, { f: 1800, to: 300, dur: 0.5, peak: 0.03, wave: 3, at: 0.05 }],
} as const satisfies Record<string, readonly TravelTone[]>;
export type TravelSound = keyof typeof TRAVEL_TONES;
