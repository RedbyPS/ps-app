// Master 1.88 carry187, the main page's part (the why: core/carry.ts). The developer's own build and the developer's own account only (coordinator,
// 11 Dec 2026: looking in Downloads can make macOS ask for Downloads access, so nobody else's Master ever asks; the Mac checks
// its build again, ps-mac CarryCore.allowed). Once per unlock, after a download from the server worked (so the sign in is
// there and the safe import can ask the server), it asks Master on the Mac to look for a 1.87 backup in Downloads
// ({type:"carry:look"}). Nothing else: the Mac answers the Tab list, never here.
import { isRedAccount } from "./core/account";
import { CARRY_LOOK } from "./core/carry";
import { profileName } from "./core/profile";
import { freshCopy, unlockToken, vaultStore, type Snapshot } from "./core/vault";

/** Whether this page may ask: the developer's account (core/account.ts, as every the developer only feature), in a build that is not anyone
 *  else's (the G Squad build says "gsquad", Jan's "jan"; the developer's private build has no profile or says "red"). */
export function carryHere(s: Pick<Snapshot, "status" | "role" | "red">): boolean {
  const name = profileName();
  return (name === null || name === "red") && isRedAccount(s);
}

/** Tries again at most this often while the server cannot be reached (each try is one ordinary download). */
const RETRY_MS = 60_000;

export function startCarryLook(post: (m: object) => void, now: () => number = Date.now): () => void {
  let asked: (() => boolean) | null = null;    // the unlock that already asked
  let triedFor: (() => boolean) | null = null; // the unlock of the last try
  let busy = false, triedAt = -Infinity, again: ReturnType<typeof setTimeout> | null = null;
  const look = async () => {
    const s = vaultStore.get();
    if (busy || s.status !== "unlocked" || s.role !== "owner" || s.local || !carryHere(s) || asked?.()) return;
    // Master 1.89 merge (round 7): this unlock, by keep189's unlock id (1.88's unlockGuard went with the import revert).
    const sid0 = unlockToken();
    if (!sid0) return;
    const g = { current: () => unlockToken() === sid0 };
    if (triedFor && !triedFor()) triedAt = -Infinity;   // another unlock: at once
    if (now() - triedAt < RETRY_MS) return;
    busy = true; triedAt = now(); triedFor = g.current;
    try {
      // Master 1.89 keep189 (Astra r5 7): the ask names this unlock; the Mac's offer carries it back (core/carry.ts).
      const sid = g.current() ? unlockToken() : null;
      // Egress r3 (review r2 blocker 3): an automatic check, so it sends nothing while the background loops are paused.
      if (await freshCopy(30_000, 15_000, { background: true }) && g.current() && sid && unlockToken() === sid) { asked = g.current; post({ type: CARRY_LOOK, sid }); return; }
    } catch { /* below */ } finally { busy = false; }
    if (g.current() && !again) again = setTimeout(() => { again = null; void look(); }, RETRY_MS);
  };
  const off = vaultStore.subscribe(() => { void look(); });
  void look();
  return () => { off(); if (again) clearTimeout(again); };
}
