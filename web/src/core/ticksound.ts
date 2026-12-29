// The tick sound (V1.34, the developer 5 Nov 2026: "add different sound effects of the tasks ticking up as well in the
// settings"). Settings, General, To do list: the sound a task makes when it is ticked, anywhere (the list, Overdue,
// the right click menu), or Off. Every sound is made in code (Web Audio on the website and the phone; Master on
// the Mac plays the same tones itself, ps-mac Sources/Sfx.swift "done-<id>"), no sound files. settings.tmTickSound,
// synced like every setting, cleaned here on read and in master.ts cleanLooks on save. Classic is the sound from before.
import type { Settings } from "./model";

/** One tone: start and end frequency, length and loudness, wave (0 sine, 1 triangle, 2 square), when it starts. */
export type Tone = { f: number; to?: number; dur: number; peak: number; wave: 0 | 1 | 2; at: number };
export type TickSoundId = "classic" | "pop" | "sparkle" | "marimba" | "rise" | "bell" | "off";

export const TICK_SOUNDS: { id: Exclude<TickSoundId, "off">; label: string; tones: Tone[] }[] = [
  { id: "classic", label: "Classic", tones: [{ f: 880, dur: 0.09, peak: 0.18, wave: 1, at: 0 }, { f: 1320, dur: 0.14, peak: 0.18, wave: 1, at: 0.07 }] },
  { id: "pop", label: "Pop", tones: [{ f: 520, to: 1250, dur: 0.06, peak: 0.32, wave: 0, at: 0 }, { f: 1900, to: 1500, dur: 0.025, peak: 0.08, wave: 1, at: 0.045 }] },
  { id: "sparkle", label: "Sparkle", tones: [{ f: 1568, dur: 0.08, peak: 0.12, wave: 0, at: 0 }, { f: 2093, dur: 0.09, peak: 0.12, wave: 0, at: 0.05 },
    { f: 2637, dur: 0.22, peak: 0.12, wave: 0, at: 0.1 }] },
  { id: "marimba", label: "Marimba", tones: [{ f: 523.25, dur: 0.28, peak: 0.3, wave: 0, at: 0 }, { f: 2093, dur: 0.05, peak: 0.07, wave: 0, at: 0 },
    { f: 784, dur: 0.3, peak: 0.24, wave: 0, at: 0.09 }] },
  { id: "rise", label: "Rise", tones: [{ f: 330, to: 990, dur: 0.12, peak: 0.16, wave: 1, at: 0 }, { f: 1480, dur: 0.16, peak: 0.12, wave: 0, at: 0.11 }] },
  { id: "bell", label: "Bell", tones: [{ f: 1760, dur: 0.7, peak: 0.12, wave: 0, at: 0 }, { f: 2640, dur: 0.45, peak: 0.05, wave: 0, at: 0 },
    { f: 880, dur: 0.6, peak: 0.06, wave: 0, at: 0 }] },
];
const IDS = new Set<string>([...TICK_SOUNDS.map((s) => s.id), "off"]);
const isId = (v: unknown): v is TickSoundId => typeof v === "string" && IDS.has(v);

/** The chosen tick sound, Classic when unset or unreadable. */
export function tickSoundOf(s: Pick<Settings, "tmTickSound"> | null | undefined): TickSoundId {
  return isId(s?.tmTickSound) ? s!.tmTickSound as TickSoundId : "classic";
}
/** The tick sound part of a settings patch, checked (master.ts cleanLooks). */
export function cleanTickSoundLooks(p: Record<string, unknown>): Partial<Settings> {
  return isId(p.tmTickSound) ? { tmTickSound: p.tmTickSound } : {};
}
/** The name Master on the Mac plays it by (ps-mac Sfx.swift): Classic keeps the old name, "done". */
export function nativeTickName(id: TickSoundId): string | null {
  return id === "off" ? null : id === "classic" ? "done" : `done-${id}`;
}
export function tonesOf(id: TickSoundId): Tone[] {
  return TICK_SOUNDS.find((s) => s.id === id)?.tones ?? [];
}

// ---------- Master 1.87: one tick sound everywhere (the developer: "ticking a task anywhere must play the same tick sound as the Tab list") ----------
// Every place a task is ticked by hand on this device asks ui/ticksfx.ts playTaskTick, which asks tickSoundDecide here: the
// Tab list, its Overdue card, Complete all, mini tasks, Dimension X and its Lists, the CRM's tasks, the phone's island, the
// website's and the iOS web app's lists, Mark done on a message from an AI and Done on a reminder. On the Mac the island and
// Welcome back play natively (ps-mac Sources/TickSoundCore.swift, the same rules), from the choice the page sends with the island's
// state (tickIsland). The data layer (core/actions.ts toggleTodo, setTodoDone) never plays anything, so a tick that came by sync,
// from another device, from Claude or from the Task API is silent by construction; the callers that may run late say so (remote).

/** One tick never plays twice: the same key again within this long is the same tick seen twice (the Mac's island and its page). */
export const TICK_ONCE_MS = 1200;
/** A tick answered on a card or a notification counts as by hand only this soon after the press (later: replayed, silent). */
export const TICK_LIVE_MS = 10_000;
/** The Tab list's default sound volume, percent (views/TaskMap.tsx TM_SOUND_DEFAULT). */
const VOLUME_DEFAULT = 40;

/** The volume a tick plays at, 0 to 1: the Tab list's own sound volume, 0 while its speaker is muted. */
export function tickVolume(s: Pick<Settings, "tmSound" | "tmMuted"> | null | undefined): number {
  if (s?.tmMuted) return 0;
  const v = typeof s?.tmSound === "number" && Number.isFinite(s.tmSound) ? s.tmSound : VOLUME_DEFAULT;
  return Math.max(0, Math.min(1, v / 100));
}

export type TickWhy = "play" | "off" | "muted" | "remote" | "undo" | "protected" | "again";
export interface TickAsk {
  /** The task this tick is for (or "all:<ids>" for Complete all). null: no once check. */
  key: string | null;
  /** settings.tmTickSound, read with tickSoundOf. */
  sound: TickSoundId;
  /** tickVolume of the same settings. */
  volume: number;
  /** It came by sync, from another device or replayed later: never a sound. */
  remote?: boolean;
  /** An untick or an Undo: never a new sound (and the next real tick of the same task plays again). */
  undo?: boolean;
  /** 1Password or Signal in front (the Mac also checks this itself, Protected.swift). */
  protectedFront?: boolean;
  now: number;
  /** When each key last played (the caller keeps it; tickPlayed records into it). */
  played: ReadonlyMap<string, number>;
}
/** Should this tick make the sound? "play", or why not. */
export function tickSoundDecide(a: TickAsk): TickWhy {
  if (a.undo) return "undo";
  if (a.remote) return "remote";
  if (a.sound === "off" || !nativeTickName(a.sound)) return "off";
  if (!(a.volume > 0)) return "muted";
  if (a.protectedFront) return "protected";
  const last = a.key ? a.played.get(a.key) : undefined;
  if (last !== undefined && a.now - last >= 0 && a.now - last < TICK_ONCE_MS) return "again";
  return "play";
}
/** Master 1.88 (review finding 12): the tick sound's key behind an Undo entry, so a successful Undo forgets it (here and on the
 *  Mac) and a quick real tick again plays. `tick`: the entry is a task's own tick (its id is the key). Otherwise only these are
 *  ticks: a mini task's Undo "mini:<task>/<mini>" (key "<task>/<mini>") and Complete all's "all:<first>:<n>" (key
 *  "all:<n>:<first>"). Anything else (a date moved, a delete, an edit, End day) is not a tick: null. */
export function undoTickKey(undoId: string, tick = false): string | null {
  if (!undoId) return null;
  if (tick) return undoId;
  const mini = /^mini:([^/]+\/[^/]+)$/.exec(undoId);
  if (mini) return mini[1];
  const all = /^all:(.+):(\d+)$/.exec(undoId);
  return all ? `all:${all[2]}:${all[1]}` : null;
}
/** Write down what was decided: a play keeps its time, an untick forgets the task (its next tick is a new one). Kept small. */
export function tickPlayed(played: Map<string, number>, key: string | null, why: TickWhy, now: number): void {
  if (!key) return;
  if (why === "undo") { played.delete(key); return; }
  if (why !== "play") return;
  played.set(key, now);
  if (played.size > 200) for (const [k, t] of played) if (now - t >= TICK_ONCE_MS || played.size > 200) played.delete(k);
}
/** Was this answer given just now (by hand), or is it an old one replayed? */
export function tickLive(at: unknown, now: number): boolean {
  return typeof at === "number" && Number.isFinite(at) && at <= now + 1000 && now - at <= TICK_LIVE_MS;
}
/** What the Mac's island plays for its own ticks (sent with the island's state, ps-mac TickSoundCore.choice): the name and the
 *  volume, or null when the tick sound is Off or the list is muted. */
export function tickIsland(s: Pick<Settings, "tmTickSound" | "tmSound" | "tmMuted"> | null | undefined): { name: string; vol: number } | null {
  const name = nativeTickName(tickSoundOf(s)), vol = tickVolume(s);
  return name && vol > 0 ? { name, vol: Math.round(vol * 100) / 100 } : null;
}
