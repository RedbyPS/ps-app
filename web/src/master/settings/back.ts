// "Changed by you" on the page (the rules are core/settingsback.ts): what every setting is now, from the records and this device, and the
// one place that sends a value back, by the same road its own control takes.
import { useMemo } from "react";
import type { Settings } from "../../core/model";
import { isRedAccount } from "../../core/account";
import { settingsData } from "../../core/select";
import type { Now, Send } from "../../core/settingsback";
import { orbitShown } from "../../core/orbit";
import { saveSettings } from "../../core/actions";
import { useFitness, savePrefs as saveFit } from "../../fitness/store";
import { GOS, gos, MWEB, setWebPrefs, useGos } from "../../gos/bridge";
import { setPhonePref, usePhonePref } from "../../gos/phoneprefs";
import { setLowPower, useLowPower } from "../../lowpower";
import { setOrbit, useOrbit } from "../../orbit";
import { chooseProductivity, productivityAccount } from "../../productivityprefs";
import { MASTER_MAC, masterInOverlay, masterPost, useMasterSettings } from "../../master";
import { setRewindOn } from "../../rewind";
import { useVault } from "../../ui/kit";
import { vaultStore } from "../../core/vault";
import { taskMapActions } from "../../views/TaskMap";
import { MAC_SWITCH, setMacDesign } from "../mac/on";
import { PHONE_SWITCH } from "../../gos/master/on";
import { setPhoneDesign, usePhoneDesign } from "../../gos/master/design";
import { useMacDesign } from "../mac/store";
import { meetPrefs } from "../../meetwatch";
import { bgPatch, shownBg } from "../../views/BgFit";

const PHONE = GOS || MWEB;
export function useNow(): Now {
  const s = useVault(), fit = useFitness().prefs, lp = useLowPower().prefs, ps = useMasterSettings(), orb = useOrbit(), macDesign = useMacDesign(), phoneDesign = usePhoneDesign().on, design = MAC_SWITCH ? macDesign : PHONE_SWITCH ? phoneDesign : null, g = useGos().prefs;
  const island = usePhonePref("island"), addButton = usePhonePref("addButton"), st = settingsData(s), red = isRedAccount(s);
  return useMemo<Now>(() => ({ st, red, fit, lp, mac: MASTER_MAC ? ps : null, orb: MASTER_MAC && orb ? orbitShown(orb) : null, design, bg: shownBg(st) ?? undefined,
    gos: PHONE && g ? g as unknown as Record<string, unknown> : null, pref: PHONE ? { island, addButton } : null }), [st, red, fit, lp, ps, orb, design, g, island, addButton]);
}
/** Which of this device's own values can be put back here: the phone web app keeps only the vibration itself. */
export const knownHere = (s: Send): boolean => s.to !== "gos" || GOS || (MWEB && Object.keys(s.v as object).every((k) => k === "haptics"));

const MAC_MSG: Record<string, string> = { screenTime: "psSettings:screenTime", launchScene: "psSettings:launchScene", tabBlocked: "psSettings:tabBlocked" };
export function send({ to, v }: Send) {
  const one = v as Record<string, never>;
  if (to === "looks") void taskMapActions.looks(v as Partial<Settings>);
  else if (to === "scale") void taskMapActions.scale(v as number);
  else if (to === "sound") void taskMapActions.sound(one);
  else if (to === "homeTz") void taskMapActions.homeTz(v as string | null);
  else if (to === "stHours") void taskMapActions.stHours(v as number);
  else if (to === "backdrop") void taskMapActions.backdrop(v as number, true);
  else if (to === "notify") void taskMapActions.notifyPref(v as boolean);
  else if (to === "bg") void taskMapActions.looks(bgPatch(settingsData(vaultStore.get()), v as string));
  else if (to === "work") void taskMapActions.workStyle(v as string);
  else if (to === "dndIsland") void taskMapActions.looks({ dndIslandOp: v ? "on" : "off" } as Partial<Settings>);
  else if (to === "meet") { if (masterInOverlay()) masterPost({ type: "meetPrefs", prefs: one }); else void saveSettings((cur) => ({ meetAlerts: { ...meetPrefs(cur ?? settingsData(vaultStore.get())), ...one } })); }
  else if (to === "fit") void saveFit(one);
  else if (to === "lp") setLowPower(one);
  else if (to === "mac") for (const [k, on] of Object.entries(one)) masterPost({ type: MAC_MSG[k], on });
  else if (to === "orb") setOrbit(v as boolean);
  else if (to === "design") { if (PHONE_SWITCH) void setPhoneDesign(v as boolean); else setMacDesign(v as boolean); }
  else if (to === "gos") { if (GOS) gos.setPrefs(one); else setWebPrefs(one); }
  else if (to === "pref") for (const [k, on] of Object.entries(one)) setPhonePref(k as "island" | "addButton", on);
  else if (to === "rewind") void setRewindOn(v as boolean);
  else if (to === "productivity") { const a = productivityAccount(vaultStore.get()); if (a) void chooseProductivity(a, v).catch(() => {}); }
}
