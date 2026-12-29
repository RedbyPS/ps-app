// Hands the converter's currencies to the Mac: {type: "moneyPrefs", mine: ["USD", ...]}, when they change and once somebody is signed in. The Mac keeps
// them (ps-mac MoneyBar.swift), so they are there on the next start before the vault is open. The switch itself goes with the features (featuresync.ts).
import { vaultStore } from "./core/vault";
import { settingsData } from "./core/select";
import { accountOf } from "./featuresync";
import { moneyMine } from "./core/moneyswitch";

let started = false;
export function startMoneyPrefs(post: (m: object) => void): void {
  if (started) return;
  started = true;
  let last = "";
  const run = () => {
    const s = vaultStore.get(), account = accountOf(s);
    if (account === null || s.status !== "unlocked") return;
    const mine = moneyMine(settingsData(s).moneyMine, account === "red"), key = mine.join();
    if (key === last) return;
    last = key; post({ type: "moneyPrefs", mine });
  };
  vaultStore.subscribe(run); run();
}
