// Native Wake up persistence: the main page owns the encrypted Fitness writer; the mirrored page only displays the chooser.
import { vaultStore } from "../core/vault";
import { homeTz } from "../core/tz";
import { macWakeEvent, persistMacWake, retryMacWake, sameSleepAccount, sleepAccount } from "../core/sleepmode";
import { savePrefs } from "../fitness/store";
import { masterInOverlay, masterPost } from "../master";
const writes = new Map<string, Promise<"done" | "retry" | "wrongAccount">>();
export async function writeMacWake(m: { account?: unknown; wakeId?: unknown; stopped?: unknown; woke?: unknown; wakeSince?: unknown }) {
  const id = typeof m.wakeId === "string" && /^[A-Za-z0-9_-]{1,24}$/.test(m.wakeId) ? m.wakeId : null;
  const wake = macWakeEvent(m, null), account = sleepAccount(m.account);
  if (!id || !wake || !account || masterInOverlay()) return;
  let result = writes.get(id);
  if (!result) {
    result = retryMacWake(async () => {
      const active = vaultStore.get();
      if (active.status !== "unlocked") return "retry";
      if (!sameSleepAccount(account, active.userId)) return "wrongAccount";
      const ok = await persistMacWake(wake.at, wake.since, homeTz(), change => savePrefs(p => {
        if (!sameSleepAccount(account, vaultStore.get().userId)) throw new Error("Vault changed");
        const next = change(p.sleepOpen ?? null); return next ? { sleepOpen: next } : null;
      }, account));
      return ok ? "done" : "retry";
    }, ms => new Promise(resolve => window.setTimeout(resolve, ms)));
    writes.set(id, result);
  }
  const outcome = await result;
  if (outcome !== "done") writes.delete(id); else window.setTimeout(() => writes.delete(id), 120_000);
  masterPost({ type: "sleep:wakeSaved", id, account, ok: outcome === "done", wrongAccount: outcome === "wrongAccount" });
}
