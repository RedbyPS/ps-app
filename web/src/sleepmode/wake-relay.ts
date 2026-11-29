// Native Wake up persistence: the main page owns the encrypted Fitness writer; the mirrored page only displays the chooser.
import { vaultStore } from "../core/vault";
import { homeTz } from "../core/tz";
import { macWakeEvent, persistMacWake } from "../core/sleepmode";
import { savePrefs } from "../fitness/store";
import { psInOverlay, psPost } from "../ps";
const writes = new Map<string, Promise<boolean>>();
export async function writeMacWake(m: { wakeId?: unknown; stopped?: unknown; woke?: unknown; wakeSince?: unknown }) {
  const id = typeof m.wakeId === "string" && /^[A-Za-z0-9_-]{1,24}$/.test(m.wakeId) ? m.wakeId : null;
  const wake = macWakeEvent(m, null);
  if (!id || !wake || psInOverlay()) return;
  let result = writes.get(id);
  if (!result) {
    result = (async () => {
      if (vaultStore.get().status !== "unlocked") return false;
      return persistMacWake(wake.at, wake.since, homeTz(), change => savePrefs(p => { const next = change(p.sleepOpen ?? null); return next ? { sleepOpen: next } : null; }));
    })();
    writes.set(id, result);
  }
  const ok = await result;
  if (!ok) writes.delete(id); else window.setTimeout(() => writes.delete(id), 120_000);
  psPost({ type: "sleep:wakeSaved", id, ok });
}
