// 1.93 Grace: the save state lines (Settings "Pending changes" and its banner), from the approved words (core/keptwords.ts).
// "All saved" and the offline line promising that changes are saved are never shown while something is not on disk.
import { KW, REUSED } from "./keptwords.ts";

const SAVED_OFFLINE = "Offline. Changes are saved on this device and will sync.";
const SHOWING_SAVED = "Offline. Showing your saved copy.";
type S = { pendingCount: number; unsaved?: boolean; waitingCount?: number; syncError: string | null };
/** The line under "Pending changes": zero, all waiting, mixed, pending, or not saved. */
export function pendingLine(s: S): string {
  if (s.unsaved) return KW.notSaved;
  const p = s.pendingCount, w = Math.min(s.waitingCount ?? 0, p);
  if (!p) return REUSED.allSaved;
  if (w === p) return KW.waitingAll;
  if (w > 0) return KW.waitingSome;
  return REUSED.willSync;
}
/** The sync line (banner, badge tooltip): a refused save keeps its reason; the saved-offline promise yields to "not saved".
 *  Capacity warnings: under the provider's confirmed block (`block`, its first line) the offline lines name the block instead
 *  (they promised a sync the block holds back); Grace's "not saved" and a refused save's own reason still win. */
export function syncLine(s: S, block?: string | null): string | null {
  if (s.unsaved && (!s.syncError || s.syncError === SAVED_OFFLINE)) return s.syncError ? KW.notSaved : null;
  if (block && (s.syncError === SAVED_OFFLINE || s.syncError === SHOWING_SAVED)) return block;
  return s.syncError;
}
/** Web review r1: the pending number shown counts what will sync; rows waiting on another device's copy are in Kept versions. */
export const pendingShown = (s: { pendingCount: number; waitingCount?: number }) => Math.max(0, s.pendingCount - Math.min(s.waitingCount ?? 0, s.pendingCount));
