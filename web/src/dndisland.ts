// Master 1.80 the Do Not Disturb moon on the island, the main window half (core/dndisland.ts decides). The Mac's answers to its
// first time card ("Show Do Not Disturb on your island?") come back as {type:"islandAction", action:"dndIsland", id} with id
// "seen" (the card showed), "yes", "no" or "closed" (no answer: counts as Yes), and are saved once on the newest settings,
// only for the account that was open when the card was answered (src/island.ts passes them on).
import { vaultStore } from "./core/vault";
import { saveSettings } from "./core/actions";
import { dndIslandPatch } from "./core/dndisland";

export function dndIslandAnswer(answer: unknown, userId: string | null | undefined) {
  if (answer !== "seen" && answer !== "yes" && answer !== "no" && answer !== "closed") return;
  void saveSettings((st) => {
    const now = vaultStore.get();
    if (now.status !== "unlocked" || now.userId !== userId) return null;
    return dndIslandPatch(answer, st);
  }).catch(() => {});
}
