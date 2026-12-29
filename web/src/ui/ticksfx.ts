// Master 1.87: THE tick sound for a task ticked by hand on this device (the developer: "ticking a task anywhere must play the same tick sound as
// the Tab list"). Every hand tick in the web code calls playTaskTick; nothing else plays a task's tick. It reads the choice from
// the vault's settings each time (Settings, To do list, the tick sound; the Tab list's volume and mute), so one setting governs
// every screen, also the ones the Tab list never drew on. The rules are core/ticksound.ts tickSoundDecide (tested): Off, muted,
// a tick that came by sync or late, an untick or Undo, and the same tick a second time stay silent. On the Mac the sound goes to
// Master by name with the task's id, and Master checks 1Password, Signal and the same tick again itself (ps-mac Sources/TickSound.swift),
// which is also where the island and Welcome back play theirs.
import { vaultStore } from "../core/vault";
import { settingsData } from "../core/select";
import { tickPlayed, tickSoundDecide, tickSoundOf, tickVolume, undoTickKey, type TickWhy } from "../core/ticksound";
import { tickOut, untickOut } from "./sfx";

const played = new Map<string, number>();

/** A task ticked by hand here and now (`key`: its id, or "all:<n>" for many at once). `undo`: an untick or an Undo (silent, and the
 *  task's next tick plays again). `remote`: it came from elsewhere or late (silent). Returns why, for the self tests. */
export function playTaskTick(key: string | null, opts: { undo?: boolean; remote?: boolean } = {}): TickWhy {
  const st = settingsData(vaultStore.get());
  const sound = tickSoundOf(st), volume = tickVolume(st), now = Date.now();
  const why = tickSoundDecide({ key, sound, volume, undo: opts.undo, remote: opts.remote, now, played });
  tickPlayed(played, key, why, now);
  if (why === "play") tickOut(sound, volume, key);
  else if (opts.undo && !opts.remote) untickOut(key);   // the Mac forgets it too, so a quick re-tick plays (Gate 2, 9 Dec 2026)
  return why;
}
/** Master 1.88 (review finding 12): an Undo went through: its tick is forgotten here and on the Mac, so the next real tick plays. */
export function undoneTick(undoId: string, tick = false) {
  const k = undoTickKey(undoId, tick);
  if (k) playTaskTick(k, { undo: true });
}
