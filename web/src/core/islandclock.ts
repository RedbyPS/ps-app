// Master 1.80 island timers (the developer, 1 Dec 2026): the timer or stopwatch beside the task on the Dynamic Island.
//
// What it does:
//  - While a task is being worked on, the closed island shows its clock on the far right: a TIMER (time left, only on a task
//    with an expected time) or a STOPWATCH (time spent, any task, also one with no expected time). Never an invented estimate.
//  - Hovering opens the island; its bottom right shows the clock, or "Turn on timer" when none is on. A click turns one on.
//  - Right click the clock: a small menu with the 10 timer designs, the 10 stopwatch designs and Turn off (one click switches),
//    plus Show animations (all 20 as 5 second samples). Hovering one design plays its own 5 second sample.
//  - Detach: the clock can be dragged off the island to any spot or corner of the screen (dock), and Reset to default puts it
//    back on the island's top right. The spot is synced.
//
// Stored as settings.islandClock, a key of its own (older builds never read it, and a whole settings save keeps a key it does not
// know, core/cardsync.ts settingsWrite). Inside it, fields this build does not know are carried on every write (clockWrite), so a
// newer Master's choices survive this one (core/keepunknown.ts rule). Pure: no clock, no vault, no DOM. ps-mac IslandClockCore.swift has
// the same rules (tests/island-clock-test.sh); tests/islandclock.test.ts checks every rule here.

export type TimerDesign = "ring" | "cw" | "sand" | "text" | "line" | "bar" | "pie" | "dot" | "battery" | "candle";
export type WatchDesign = "digits" | "words" | "sweep" | "orbit" | "fill" | "pulse" | "ticks" | "stack" | "flip" | "comet";
export type ClockKind = "timer" | "watch";

/** The clock's own spot off the island: its centre as fractions of its screen's visible area, x from the left, y from the top. */
export interface ClockDock { x: number; y: number }
/** on: null shows a timer on a task with an expected time and nothing on one without (as Master 1.77 did); true shows the picked
 *  family (a timer falls back to the stopwatch on a task with no expected time); false shows nothing ("Turn on timer"). */
export interface ClockPrefs {
  on: boolean | null; kind: ClockKind; timer: TimerDesign; watch: WatchDesign; dock: ClockDock | null;
  /** Master 1.80 (the developer, 1 Dec 2026): check-ins come through Do Not Disturb by default, calmly and with no sound. True only when the
   *  person switched "Hold check-ins" on in the Do Not Disturb settings (views/DndSettings.tsx): then DND holds them. */
  dndHold: boolean;
}

/** The words (no em or en dashes). Each design has a name and one plain line for Settings. */
export const TIMERS: { k: TimerDesign; label: string; line: string }[] = [
  { k: "ring", label: "Ring", line: "A ring that empties anticlockwise." },
  { k: "cw", label: "Clockwise ring", line: "A ring that empties clockwise." },
  { k: "sand", label: "Sand timer", line: "An hourglass that turns over and runs down." },
  { k: "text", label: "Time left", line: "The time left in plain words, like 16m." },
  { k: "line", label: "Line", line: "A thin line under the task that shrinks." },
  { k: "bar", label: "Island bar", line: "A bar along the bottom of the island that shrinks." },
  { k: "pie", label: "Pie", line: "A slice that gets smaller, like a kitchen timer." },
  { k: "dot", label: "Shrinking dot", line: "A dot that slowly shrinks to nothing." },
  { k: "battery", label: "Battery", line: "A battery that drains one bar at a time." },
  { k: "candle", label: "Candle", line: "A candle that burns down, with a small flame." },
];
export const WATCHES: { k: WatchDesign; label: string; line: string }[] = [
  { k: "digits", label: "Digits", line: "Minutes and seconds counting up, like 12:34." },
  { k: "words", label: "Plain words", line: "The time spent in plain words, like 12m." },
  { k: "sweep", label: "Stopwatch", line: "A small face with a hand that goes round each minute." },
  { k: "orbit", label: "Orbit", line: "A dot that circles once a minute." },
  { k: "fill", label: "Hour ring", line: "A ring that fills up over each hour." },
  { k: "pulse", label: "Pulse", line: "A soft beat each second beside the minutes." },
  { k: "ticks", label: "Ticks", line: "Twelve ticks that light up every 5 minutes." },
  { k: "stack", label: "Stack", line: "A block stacks up every 10 minutes." },
  { k: "flip", label: "Flip clock", line: "Minutes on cards that flip over." },
  { k: "comet", label: "Comet", line: "A comet with a tail going round." },
];
export const CLOCK_WORDS = {
  turnOn: "Turn on timer",
  off: "Turn off",
  show: "Show animations",
  timers: "Timer",
  watches: "Stopwatch",
  reset: "Reset to default",
  drag: "Drag to move",
  dndHold: "Hold island check-ins",
  dndHoldOn: "They wait until Do Not Disturb is off",
  dndHoldOff: "Coming through, calmly and with no sound",
  held: "Do Not Disturb is on, so check-ins wait until it is off.",
} as const;

const isTimer = (v: unknown): v is TimerDesign => TIMERS.some((x) => x.k === v);
const isWatch = (v: unknown): v is WatchDesign => WATCHES.some((x) => x.k === v);
export const CLOCK_DEFAULT: ClockPrefs = { on: null, kind: "timer", timer: "ring", watch: "digits", dock: null, dndHold: false };
/** The 1.77 timer look (settings.island.progress.look) for a stored clock with no timer of its own. */
const LEGACY: readonly string[] = ["ring", "sand", "text", "line"];

const frac = (v: unknown): number | null => (typeof v === "number" && Number.isFinite(v) ? Math.min(1, Math.max(0, Math.round(v * 10000) / 10000)) : null);
export function cleanDock(v: unknown): ClockDock | null {
  if (!v || typeof v !== "object") return null;
  const o = v as Record<string, unknown>, x = frac(o.x), y = frac(o.y);
  return x === null || y === null ? null : { x, y };
}

/** The stored value, read. `legacyLook`: the 1.77 timer look, used until a timer design is picked here. */
export function clockPrefs(v: unknown, legacyLook?: unknown): ClockPrefs {
  const o = v && typeof v === "object" ? (v as Record<string, unknown>) : {};
  const legacy = typeof legacyLook === "string" && LEGACY.includes(legacyLook) ? (legacyLook as TimerDesign) : CLOCK_DEFAULT.timer;
  return {
    on: o.on === true ? true : o.on === false ? false : null,
    kind: o.kind === "watch" ? "watch" : "timer",
    timer: isTimer(o.timer) ? o.timer : legacy,
    watch: isWatch(o.watch) ? o.watch : CLOCK_DEFAULT.watch,
    dock: cleanDock(o.dock),
    dndHold: o.dndHold === true,
  };
}

/** A change from the Mac's menu or Settings, checked: only known fields with good values. null: nothing usable. */
export function clockChange(v: unknown): Partial<ClockPrefs> | null {
  let o: unknown = v;
  if (typeof v === "string") { if (v.length > 400) return null; try { o = JSON.parse(v); } catch { return null; } }
  if (!o || typeof o !== "object" || Array.isArray(o)) return null;
  const r = o as Record<string, unknown>, out: Partial<ClockPrefs> = {};
  if (r.on === true || r.on === false || r.on === null) out.on = r.on;
  if (r.kind === "timer" || r.kind === "watch") out.kind = r.kind;
  if (isTimer(r.timer)) out.timer = r.timer;
  if (isWatch(r.watch)) out.watch = r.watch;
  if (typeof r.dndHold === "boolean") out.dndHold = r.dndHold;
  if (r.dock === null) out.dock = null;
  else if (r.dock !== undefined) { const d = cleanDock(r.dock); if (d) out.dock = d; }
  return Object.keys(out).length ? out : null;
}

/** The value to store: the stored object with the change on top. Every field this build does not know stays as stored. */
export function clockWrite(stored: unknown, change: Partial<ClockPrefs>): Record<string, unknown> {
  const s = stored && typeof stored === "object" && !Array.isArray(stored) ? (stored as Record<string, unknown>) : {};
  const out: Record<string, unknown> = { ...s };
  for (const [k, v] of Object.entries(change)) if (v !== undefined) out[k] = v;
  return out;
}

/** Picking a design in the menu: that family, that design, and the clock on. */
export function pickDesign(k: string): Partial<ClockPrefs> | null {
  if (isTimer(k)) return { on: true, kind: "timer", timer: k };
  if (isWatch(k)) return { on: true, kind: "watch", watch: k };
  return null;
}

/** What the island shows for a task with this expected time (minutes, 0: none), or null. Never a timer with no expected time. */
export function clockShows(p: ClockPrefs, est: number): { kind: ClockKind; design: TimerDesign | WatchDesign } | null {
  if (p.on === false) return null;
  const hasEst = est > 0;
  if (p.on === null) return hasEst ? (p.kind === "watch" ? { kind: "watch", design: p.watch } : { kind: "timer", design: p.timer }) : null;
  if (p.kind === "timer" && hasEst) return { kind: "timer", design: p.timer };
  return { kind: "watch", design: p.watch };
}

// ---------- what the Mac is sent (src/island.ts, the island state's `clock`) ----------
export interface ClockIsland {
  /** The island's task, and the wall clock time it counts from (ms; breaks taken off). The Mac counts on by itself. */
  id: string;
  since: number;
  /** Expected minutes (the timer), 0: none. */
  est: number;
  /** What shows now: "timer", "watch", or null ("Turn on timer" on hover). */
  show: ClockKind | null;
  on: boolean | null;
  kind: ClockKind;
  timer: TimerDesign;
  watch: WatchDesign;
  dock: ClockDock | null;
  words: typeof CLOCK_WORDS;
}
export function clockIsland(p: ClockPrefs, work: { id: string; since: number; est: number } | null): ClockIsland | null {
  if (!work) return null;
  const s = clockShows(p, work.est);
  return { id: work.id, since: Math.round(work.since), est: work.est, show: s ? s.kind : null, on: p.on, kind: p.kind, timer: p.timer,
    watch: p.watch, dock: p.dock, words: CLOCK_WORDS };
}

// ---------- the numbers each design draws (the Mac has the same, IslandClockCore.swift) ----------
/** "12:34" under an hour, "1:02:03" past it (elapsed, counting up). */
export function digits(ms: number): string {
  const s = Math.max(0, Math.floor(ms / 1000)), h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60), x = s % 60;
  const two = (n: number) => String(n).padStart(2, "0");
  return h > 0 ? `${h}:${two(m)}:${two(x)}` : `${m}:${two(x)}`;
}
/** "0m", "12m", "1h", "1h 5m" (elapsed, whole minutes down). */
export function spentShort(ms: number): string {
  const n = Math.max(0, Math.floor(ms / 60_000)), h = Math.floor(n / 60), m = n % 60;
  return h === 0 ? `${m}m` : m === 0 ? `${h}h` : `${h}h ${m}m`;
}
/** The sample a preview plays: 5 seconds that run a whole timer down (1 to 0) or a stopwatch through an hour. */
export const SAMPLE_MS = 5_000;
export const sampleFrac = (t: number) => Math.min(1, Math.max(0, 1 - t / SAMPLE_MS));
