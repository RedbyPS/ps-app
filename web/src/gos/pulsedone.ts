// Master 1.89 (gospush): what the page tells the phone's shell when a background check is done (ps-gos Background.kt Pulse).
//
// The shell decides whether to wake this page by comparing the server's vault_probe with the one it kept from the last
// check. Until 1.88 it kept a probe it took itself AFTER the page said "done", and the page says that 3.5 seconds after
// its sync. A change that landed in those seconds, with no signal of its own, was already inside the kept probe: the
// next check said "nothing changed" and the change waited for the next one, or for the 6 hour full look.
//
// So the page now says which probe values its sync brought this copy up to date with, and the shell keeps exactly those.
// Anything that moved on the server after that sync makes the next check differ, and the page is woken for it.
// Only the probe's own values travel (hashes and a timestamp the shell gets from the same call anyway), no content.
// An older shell ignores the extra field; an older page sends none and the shell keeps doing what it did.

/** The probe values a copy is up to date with: the vault's `seen` (core/vault.ts syncedProbe), part by part. */
export type SyncedProbe = Record<string, unknown> | null | undefined;

const KEY = /^[a-z][a-z0-9_]{0,15}$/;

/** The parts that were really brought up to date: a short name and a text value each. A part that was never read on this
 *  account (the inbox, for most people) or failed this time is left out, so the shell does not hold the page to it. */
export function syncedParts(synced: SyncedProbe): Record<string, string> {
  const out: Record<string, string> = {};
  if (!synced || typeof synced !== "object") return out;
  for (const k of Object.keys(synced).sort()) {
    const v = (synced as Record<string, unknown>)[k];
    if (KEY.test(k) && typeof v === "string" && v.length > 0 && v.length <= 200 && Object.keys(out).length < 12) out[k] = v;
  }
  return out;
}

/** Parts every sync reads on every account (records' fingerprint, workspace keys: never null on the server). One of them
 *  missing while another part came in means that read failed in this check. ("r" is null for an empty vault, so not here.) */
const ALWAYS = ["k", "rfp"];

/** The message. `probe` only after a check that worked and synced at least one part; "type" stays the first field (the
 *  shell tells some messages apart by how they begin).
 *  Review L5: `retry: true` when the page knows a part of this check failed ([retry]: the vault's inbox retry, or a part
 *  every sync reads is missing). The shell then keeps no new mark, so its next check wakes this page to look again. An
 *  older shell ignores the field; an older page never sends it and the shell keeps its 1.89 behaviour. */
export function pulseDoneMessage(ok: boolean, synced: SyncedProbe, retry = false): { type: "pulse:done"; ok: boolean; probe?: Record<string, string>; retry?: true } {
  if (!ok) return { type: "pulse:done", ok };
  const parts = syncedParts(synced);
  const named = Object.keys(parts).length > 0;
  const failed = retry || (named && ALWAYS.some((k) => !(k in parts)));
  return { type: "pulse:done", ok, ...(named ? { probe: parts } : {}), ...(failed ? { retry: true as const } : {}) };
}
