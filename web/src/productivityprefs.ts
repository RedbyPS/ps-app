import { saveSettings } from "./core/actions";
import { choicePatch, productivityChoice } from "./core/productivity";
import { vaultStore, type Snapshot } from "./core/vault";
import { masterInOverlay, masterPost, masterSleepAccountNow } from "./master";

export function productivityAccount(s: Snapshot): string | null {
  if (s.status !== "unlocked" || s.role !== "owner") return null;
  return masterInOverlay() ? masterSleepAccountNow() : s.userId;
}

export async function saveProductivityPreference(account: string, input: unknown) {
  const choice = productivityChoice(input);
  if (!choice || !account || productivityAccount(vaultStore.get()) !== account) throw new Error("Preference could not be saved.");
  await saveSettings((current) => choicePatch(current, choice), account);   // Master 1.87: with the stamp (core/productivity.ts legacyPlaced)
}

export async function chooseProductivity(account: string, input: unknown) {
  const choice = productivityChoice(input);
  if (!choice || !account || productivityAccount(vaultStore.get()) !== account) throw new Error("Preference could not be saved.");
  if (!masterInOverlay()) return saveProductivityPreference(account, choice);
  const id = crypto.randomUUID();
  return new Promise<void>((resolve, reject) => {
    const finish = (ok: boolean) => {
      window.clearTimeout(timeout);
      window.removeEventListener("master-productivity-saved", receive);
      if (ok && productivityAccount(vaultStore.get()) === account) resolve();
      else reject(new Error("Preference could not be saved."));
    };
    const receive = (event: Event) => {
      const result = (event as CustomEvent<{ id: string; ok: boolean }>).detail;
      if (result?.id === id) finish(result.ok === true);
    };
    const timeout = window.setTimeout(() => finish(false), 10_000);
    window.addEventListener("master-productivity-saved", receive);
    masterPost({ type: "looks", patch: { productivityOp: { id, account, choice } } });
  });
}
