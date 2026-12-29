// Rain over the Tab list (V1.40, the developer 7 Nov 2026: "a rain effect... multiple different rain effects. It's quite
// soothing, to some people it's therapeutic to see rain"). Pure rules, no DOM: the kinds, the saved settings, how many
// drops each kind draws for a screen size, and when it may run. The drawing is views/Rain.tsx (Canvas 2D, no WebGL).
// Saved in the vault settings (synced): tmRain (a kind id, default "off") and tmRainAmount (0 to 100, default 50).

export type RainId = "off" | "drizzle" | "steady" | "windy" | "storm" | "glass" | "mist" | "sunshower" | "downpour" | "flurries" | "snowfall" | "blizzard";
export const RAIN_KINDS: { id: RainId; label: string; note: string }[] = [
  { id: "off", label: "No rain", note: "Nothing falls. The default." },
  { id: "drizzle", label: "Light drizzle", note: "Fine, slow drops, far apart. The quietest one." },
  { id: "steady", label: "Steady rain", note: "An even shower falling straight down." },
  { id: "windy", label: "Windswept", note: "Rain blown at a slant, with slow gusts." },
  { id: "storm", label: "Heavy storm", note: "Fast, dense rain and now and then a soft lightning flash." },
  { id: "mist", label: "Rain mist", note: "A fine spray that drifts across the background." },
  { id: "sunshower", label: "Sunshower", note: "Light rain lit with warm gold." },
  { id: "downpour", label: "Downpour", note: "Fast sheets of heavy rain." },
  { id: "flurries", label: "Flurries", note: "Small flakes drifting in loose swirls." },
  { id: "snowfall", label: "Soft snowfall", note: "Slow, soft flakes with several layers of depth." },
  { id: "blizzard", label: "Blizzard", note: "Dense snow swept sideways in gusts." },
  { id: "glass", label: "Rain on glass", note: "Drops land on the screen and slowly run down it, leaving trails." },
];
const IDS = new Set<string>(RAIN_KINDS.map((k) => k.id));
export const RAIN_DEFAULT_AMOUNT = 50;
/** The most drops any kind draws at once, whatever the screen (keeps every frame cheap). */
export const MAX_DROPS = 700;
/** Frames are drawn at most this often (60 a second), even on a 120 Hz screen: half the work, looks the same. */
export const FRAME_MS = 1000 / 60;

/** A saved or posted rain kind, checked: unknown is off. */
export const rainKind = (v: unknown): RainId => (typeof v === "string" && IDS.has(v) ? (v as RainId) : "off");
/** A saved or posted amount, 0 to 100 (whole numbers), default 50. */
export function rainAmount(v: unknown): number {
  const n = Number(v);
  return v === null || v === undefined || v === "" || !Number.isFinite(n) ? RAIN_DEFAULT_AMOUNT : Math.max(0, Math.min(100, Math.round(n)));
}

/** The update's snow is a local effect above the saved weather, with previews above both. */
export function listWeather(saved: { tmRain?: unknown; tmRainAmount?: unknown }, preview: { kind?: RainId; amount?: number } | null, snow: boolean) {
  return {
    kind: rainKind(preview?.kind ?? (snow ? "snowfall" : saved.tmRain)),
    amount: rainAmount(preview?.amount ?? (snow ? RAIN_DEFAULT_AMOUNT : saved.tmRainAmount)),
  };
}

export type RainSpec = {
  /** How many drops (or beads on glass) at once. */
  drops: number;
  /** Fall speed, screen heights per second (the far layer gets the low end). */
  speed: [number, number];
  /** Streak length in px (at 1x). */
  len: [number, number];
  /** Sideways drift per px of fall (0 straight down). */
  slant: number;
  /** How much the slant swings with the gusts (0 none). */
  gust: number;
  /** Streak opacity, far to near. */
  alpha: [number, number];
  /** Streak width in px (at 1x). */
  width: number;
  /** Seconds between lightning flashes (storm only), else null. */
  flash: [number, number] | null;
  /** Rain on glass: beads that sit and run down, not falling streaks. */
  glass: boolean;
  snow?: boolean;
  warm?: boolean;
};

/** What a kind draws on a screen of w by h css px at an amount (0 to 100). Off gives 0 drops. */
export function rainSpec(kind: RainId, amount: number, w: number, h: number): RainSpec {
  const a = 0.2 + 0.8 * Math.max(0, Math.min(100, amount)) / 100;     // even 0 keeps a few drops: Off is the kind, not the slider
  const area = Math.max(0.25, Math.min(3, (Math.max(0, w) * Math.max(0, h)) / (1440 * 900)));
  const n = (base: number) => Math.max(0, Math.min(MAX_DROPS, Math.round(base * a * area)));
  switch (kind) {
    case "drizzle": return { drops: n(110), speed: [0.45, 0.7], len: [6, 12], slant: 0.04, gust: 0.02, alpha: [0.12, 0.3], width: 1, flash: null, glass: false };
    case "steady": return { drops: n(260), speed: [0.9, 1.35], len: [14, 26], slant: 0.02, gust: 0, alpha: [0.14, 0.38], width: 1.1, flash: null, glass: false };
    case "windy": return { drops: n(280), speed: [1.0, 1.5], len: [16, 28], slant: 0.38, gust: 0.16, alpha: [0.14, 0.36], width: 1.1, flash: null, glass: false };
    case "storm": return { drops: n(520), speed: [1.6, 2.3], len: [22, 40], slant: 0.18, gust: 0.1, alpha: [0.16, 0.44], width: 1.3, flash: [7, 18], glass: false };
    case "mist": return { drops: n(330), speed: [0.18, 0.36], len: [2, 7], slant: 0.85, gust: 0.42, alpha: [0.08, 0.21], width: 0.8, flash: null, glass: false };
    case "sunshower": return { drops: n(175), speed: [0.52, 0.91], len: [10, 28], slant: 0.13, gust: 0.07, alpha: [0.22, 0.62], width: 1.3, flash: null, glass: false, warm: true };
    case "downpour": return { drops: n(650), speed: [2.05, 2.65], len: [28, 52], slant: 0.32, gust: 0.16, alpha: [0.19, 0.54], width: 1.7, flash: null, glass: false };
    case "flurries": return { drops: n(128), speed: [0.035, 0.11], len: [0.8, 2.6], slant: 0.2, gust: 0.45, alpha: [0.25, 0.68], width: 1, flash: null, glass: false, snow: true };
    case "snowfall": return { drops: n(200), speed: [0.045, 0.13], len: [1, 4.5], slant: 0.08, gust: 0.3, alpha: [0.24, 0.7], width: 1, flash: null, glass: false, snow: true };
    case "blizzard": return { drops: n(460), speed: [0.22, 0.48], len: [0.75, 2.9], slant: 1.3, gust: 0.75, alpha: [0.24, 0.71], width: 1, flash: null, glass: false, snow: true };
    case "glass": return { drops: n(150), speed: [0.05, 0.16], len: [0, 0], slant: 0, gust: 0, alpha: [0.35, 0.7], width: 1, flash: null, glass: true };
    default: return { drops: 0, speed: [0, 0], len: [0, 0], slant: 0, gust: 0, alpha: [0, 0], width: 0, flash: null, glass: false };
  }
}

/** Whether rain may draw frames now: a kind is on, the list is showing, the page is visible and Reduce motion is off.
 *  Anything else stops the frame loop completely (no work at all while Master is hidden). */
export function rainRuns(o: { kind: RainId; shown: boolean; visible: boolean; reduced: boolean; docked: boolean }): boolean {
  return o.kind !== "off" && o.shown && o.visible && !o.reduced && !o.docked;
}
