// Master 1.87 (the developer): one colour store and one set of effects for the Dynamic Island and the Routines widget.
//  - Saved colours: a custom colour the person adds in either picker is kept as a swatch and offered in every picker
//    (the island's text and lightning colours, the Routines widget's colours). Each can be removed.
//  - The island's text colour, its effect (rain, snow or lightning) and the lightning colour. Off by default.
//  - The Routines widget keeps routineWidgetColour and routineWidgetEffect as in 1.86 (core/routineappearance.ts) and
//    gains the same three effects, a text colour and a lightning colour there.
// Saved in the synced settings as `lookFx` ({ swatches, islandText, islandFx, islandBolt }), a key no 1.86 build writes, so an older device saving the island
// (settings.island) never drops these. Writes are small operations applied to the stored record as it is, so every
// field and swatch this build cannot read (a newer build's) stays exactly as stored (core/keepunknown.ts rule). Two
// devices' edits merge field by field and swatch by swatch (core/cardsync.ts mergeStale, core/keepedits.ts mergeList).
// Pure: no DOM, no clock (ids are handed in).
// Run: node --experimental-strip-types tests/lookfx.test.ts
import { p1Color } from "./prio.ts";
import { rainSpec, type RainSpec } from "./rain.ts";

export type FxKind = "none" | "rain" | "snow" | "lightning";
/** The effects, in the order every picker shows them. None is the default everywhere. */
export const FX_KINDS: { id: FxKind; label: string }[] = [
  { id: "none", label: "None" },
  { id: "rain", label: "Rain" },
  { id: "snow", label: "Snow" },
  { id: "lightning", label: "Lightning" },
];
export const fxKind = (v: unknown): FxKind => (FX_KINDS.some((k) => k.id === v) ? v as FxKind : "none");

/** Lightning colours. The developer included (the developer asked for it); the soft blue is the default, the island Halo's own glow. */
export const BOLT_DEFAULT = "#8ab4ff";
export const BOLT_COLOURS: { id: string; label: string }[] = [
  { id: BOLT_DEFAULT, label: "Electric blue" },
  { id: "#f4f7ff", label: "White" },
  { id: "#ff2e3e", label: "Red" },
  { id: "#a35bff", label: "Purple" },
  { id: "#ffd21f", label: "Gold" },
  { id: "#1fe0ff", label: "Cyan" },
  { id: "#ff3dc8", label: "Pink" },
];
/** Text colour presets (Auto, the readable colour worked out for the look, comes first in the picker). */
export const TEXT_COLOURS: { id: string; label: string }[] = [
  { id: "#ffffff", label: "White" },
  { id: "#f4f1ea", label: "Cream" },
  { id: "#ffd21f", label: "Yellow" },
  { id: "#3dff7a", label: "Green" },
  { id: "#1fe0ff", label: "Cyan" },
  { id: "#8ab4ff", label: "Sky" },
  { id: "#ff7a9c", label: "Rose" },
  { id: "#ff2e3e", label: "Red" },
  { id: "#121216", label: "Ink" },
];

// ---------- saved colours ----------
export interface Swatch { id: string; c: string }
/** The most saved colours kept. A full store takes no more until one is removed (nothing is ever dropped by itself). */
export const SWATCH_MAX = 16;
const SWATCH_ID = /^[a-z0-9]{4,24}$/;
type Obj = Record<string, unknown>;
const isObj = (v: unknown): v is Obj => !!v && typeof v === "object" && !Array.isArray(v);
/** "#rrggbb", lower case, or null (three digit codes are widened). */
export function hexColour(v: unknown): string | null {
  if (typeof v !== "string") return null;
  const s = v.trim().toLowerCase();
  const short = /^#([0-9a-f])([0-9a-f])([0-9a-f])$/.exec(s);
  if (short) return `#${short[1]}${short[1]}${short[2]}${short[2]}${short[3]}${short[3]}`;
  return p1Color(s) ? s : null;
}
/** The saved colours this build can read: well formed, each id and each colour once, at most SWATCH_MAX. */
export function cleanSwatches(v: unknown): Swatch[] {
  if (!Array.isArray(v)) return [];
  const out: Swatch[] = [];
  for (const x of v) {
    if (!isObj(x) || typeof x.id !== "string" || !SWATCH_ID.test(x.id)) continue;
    const c = hexColour(x.c);
    if (!c || out.some((s) => s.id === x.id || s.c === c)) continue;
    out.push({ id: x.id, c });
    if (out.length >= SWATCH_MAX) break;
  }
  return out;
}

// ---------- the island's look extras ----------
export interface IslandFx { text: string | null; fx: FxKind; bolt: string }
export const ISLAND_FX_DEFAULT: IslandFx = { text: null, fx: "none", bolt: BOLT_DEFAULT };
export interface LookFx { swatches: Swatch[]; island: IslandFx }
/** The stored fields of the island's extras. Flat, one key each, so two devices' edits of different ones both stay
 *  (the settings merge, core/keepedits.ts mergeFields, merges a record's own keys, not the keys of an object in it). */
const ISLAND_KEYS = { text: "islandText", fx: "islandFx", bolt: "islandBolt" } as const;
/** What this build reads of settings.lookFx: anything missing or odd is the default (no text colour, no effect). */
export function lookFx(v: unknown): LookFx {
  const o = isObj(v) ? v : {};
  return {
    swatches: cleanSwatches(o.swatches),
    island: { text: hexColour(o.islandText), fx: fxKind(o.islandFx), bolt: hexColour(o.islandBolt) ?? BOLT_DEFAULT },
  };
}

/** One change: a field of the island's extras (null text: Auto), a colour saved, or a saved colour removed. */
export type LookFxOp =
  | { island: Partial<{ text: string | null; fx: FxKind; bolt: string }> }
  | { addSwatch: string; id: string }
  | { removeSwatch: string };

/** Only well formed operations: a bad colour, effect or id is no operation at all. */
export function cleanLookFxOp(v: unknown): LookFxOp | null {
  if (!isObj(v)) return null;
  if (typeof v.addSwatch === "string") {
    const c = hexColour(v.addSwatch);
    return c && typeof v.id === "string" && SWATCH_ID.test(v.id) ? { addSwatch: c, id: v.id } : null;
  }
  if (typeof v.removeSwatch === "string") return SWATCH_ID.test(v.removeSwatch) ? { removeSwatch: v.removeSwatch } : null;
  if (isObj(v.island)) {
    const i = v.island, p: Partial<IslandFx> = {};
    if (i.text === null) p.text = null; else if (hexColour(i.text)) p.text = hexColour(i.text);
    if (FX_KINDS.some((k) => k.id === i.fx)) p.fx = i.fx as FxKind;
    if (hexColour(i.bolt)) p.bolt = hexColour(i.bolt)!;
    return Object.keys(p).length ? { island: p } : null;
  }
  return null;
}

/** A fresh swatch id (the caller hands in randomness, so tests are repeatable). */
export const swatchId = (rand: () => number = Math.random) => `s${Math.floor(rand() * 36 ** 8).toString(36).padStart(8, "0")}`;

/** The stored record after one operation. Every field, island field and swatch this build does not know is kept as it
 *  was stored; only what the operation names changes. A colour already saved is not saved twice; a full store (of
 *  colours this build can read) takes no more. Swatches without a string id (never written by any build) are dropped. */
export function applyLookFx(stored: unknown, op: LookFxOp): Obj {
  const raw: Obj = isObj(stored) ? { ...stored } : {};
  const list = Array.isArray(raw.swatches) ? raw.swatches.filter((x) => isObj(x) && typeof x.id === "string") as Obj[] : [];
  if ("island" in op) {
    for (const [k, v] of Object.entries(op.island)) if (k in ISLAND_KEYS) raw[ISLAND_KEYS[k as keyof typeof ISLAND_KEYS]] = v;
    return raw;
  }
  if ("addSwatch" in op) {
    const known = cleanSwatches(list);
    if (known.some((s) => s.c === op.addSwatch || s.id === op.id) || known.length >= SWATCH_MAX) { raw.swatches = list; return raw; }
    raw.swatches = [...list, { id: op.id, c: op.addSwatch }];
    return raw;
  }
  // Master 1.88 (review finding 13): two devices can save the same colour at once under two ids; the picker shows it once, so
  // removing it removes every copy of that colour. A swatch this build cannot read is kept as it was.
  const gone = list.find((x) => x.id === op.removeSwatch), c = gone ? hexColour(gone.c) : null;
  raw.swatches = list.filter((x) => x.id !== op.removeSwatch && (c === null || hexColour(x.c) !== c));
  return raw;
}
/** Whether one more colour can be saved. */
export const swatchRoom = (fx: LookFx) => fx.swatches.length < SWATCH_MAX;

// ---------- the effects themselves (the island's on the Mac, Island.swift IslandFx; the web's views/LookFx.tsx) ----------
/** The rain and snow of a small surface come from the Tab list's own rain (core/rain.ts): Steady rain and Soft snowfall
 *  at the middle amount, so the island and the widget fall the way the list's rain does. */
export const FX_RAIN = "steady", FX_SNOW = "snowfall";
/** At most this many drops on a small surface: it is a few dozen pixels high, and each drop costs a stroke a frame. */
export const FX_MAX_DROPS = 28;
/** Frames at most 30 a second on a small surface (the list's rain is 60): drops a few pixels long look the same. */
export const FX_FRAME_MS = 1000 / 30;
/** The list's rain is sized for a whole screen (speeds in screen heights a second, streaks up to 26 px). On a surface
 *  `h` px high the drops keep the pixel speed they have on a 160 px band and get shorter streaks (rain) or smaller
 *  flakes (snow), and never more than FX_MAX_DROPS. ps-mac IslandFxCore.swift spec() is the same sum. */
export function fxTune(s: RainSpec, h: number): RainSpec {
  const tall = Math.max(1, h), v = Math.max(1, 160 / tall);
  const k = s.snow ? Math.max(0.5, Math.min(1, tall / 60)) : Math.max(0.35, Math.min(1, tall / 120));
  return { ...s, drops: Math.min(FX_MAX_DROPS, s.drops), speed: [s.speed[0] * v, s.speed[1] * v], len: [s.len[0] * k, s.len[1] * k] };
}
/** What the rain or snow of a w by h surface draws. Lightning and None draw no drops. */
export function fxSpec(kind: FxKind, w: number, h: number): RainSpec {
  const id = kind === "rain" ? FX_RAIN : kind === "snow" ? FX_SNOW : "off";
  return fxTune(rainSpec(id, 50, w, h), h);
}
/** Lightning: a strike every this many seconds, flashing like the Overdue card's bolts (views/overduelook.css od-strike). */
export const BOLT_CYCLE_S = 3.6;
/** The strike's brightness through one cycle (0 to 1 of it): dark, a flash, a flicker, a second flash, dark. */
export const BOLT_KEYS: [number, number][] = [[0, 0], [0.08, 0.95], [0.1, 0.1], [0.12, 0.8], [0.16, 0], [1, 0]];
export function boltAlpha(t: number): number {
  const p = ((t % BOLT_CYCLE_S) + BOLT_CYCLE_S) % BOLT_CYCLE_S / BOLT_CYCLE_S;
  for (let i = 1; i < BOLT_KEYS.length; i++) {
    const [, va] = BOLT_KEYS[i - 1], [b] = BOLT_KEYS[i];
    if (p < b) return va;   // steps, like the CSS (steps(1, end)): sharp flashes, no fade
  }
  return 0;
}
/** The bolts drawn across a surface (a 100 by 40 box, stretched): the Overdue card's lightning paths. */
export const BOLT_PATHS = ["M8 0 L14 12 L10 13 L18 28 L13 29 L20 40", "M52 0 L46 10 L51 11 L44 24 L49 25 L42 40", "M90 0 L85 14 L90 15 L83 40"];

/** Whether an effect may move now: one is chosen, its surface is showing, the page is visible, Low Power Mode has
 *  not put the backgrounds to sleep and Reduce motion is off. Anything else draws nothing and runs no frames. */
export function fxRuns(o: { kind: FxKind; shown: boolean; visible: boolean; asleep: boolean; reduced: boolean }): boolean {
  return o.kind !== "none" && o.shown && o.visible && !o.asleep && !o.reduced;
}
