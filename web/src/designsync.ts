// The devices' designs (core/designs.ts has the rules): this device notes what the person chose here, tells the account, and follows a newer
// word from another device. Only on the page that holds the vault, only on a Mac or a phone that has both designs. The device's own switch
// stays the only thing read at the start: master/mac/on.ts, gos/master/on.ts.
import { saveSettings } from "./core/actions";
import { cleanWord, COMMON_PLACE, designStep, mergeDesigns, wordOf, type DesignKind, type DesignWord } from "./core/designs";
import { settings } from "./core/select";
import { serverTime, vaultStore } from "./core/vault";
import { followPhoneDesign, onPhoneDesign, phoneDesign } from "./gos/master/design";
import { PHONE_SWITCH } from "./gos/master/on";
import { MAC_SWITCH, macDesignWanted, onMacDesign } from "./master/mac/on";

/** This device's own kind; null: it has no two designs (the website, an earlier version). */
export const myDesignKind = (): DesignKind | null => (MAC_SWITCH ? "mac" : !PHONE_SWITCH ? null : import.meta.env.MODE === "gos" ? "gos" : "ios");
const KEY = "design.word";   // {v, t}: what this device chose or followed last
let noted: DesignWord | null | undefined;
const own = (): DesignWord | null => { if (noted === undefined) try { noted = cleanWord(JSON.parse(localStorage.getItem(KEY) || "null")); } catch { noted = null; } return noted; };
const note = (w: DesignWord) => { noted = w; try { localStorage.setItem(KEY, JSON.stringify(w)); } catch { /* this run only */ } };
const shows = () => (MAC_SWITCH ? macDesignWanted() : phoneDesign().on);
/** Did this page start again by itself or by a pull? A phone that forgets its storage at every start must not follow the word, start again and follow it again. */
const restarted = () => { try { return (performance.getEntriesByType("navigation")[0] as PerformanceNavigationTiming | undefined)?.type === "reload"; } catch { return true; } };

let following = false, tried = 0, writing = false;
function step() {
  const kind = myDesignKind(), s = vaultStore.get();
  if (!kind || following) return;
  const ready = s.status === "unlocked" && s.role === "owner" && !s.local && !!s.lastSync && s.userId !== "ps-overlay" && s.userId !== "dev", st = ready ? settings(s)?.data : undefined;
  if (!st) {   // locked or offline from the start: only the note, with the time of the choice
    const o = own(), v = shows() ? "new" : "old";
    if (o && o.v !== v) note({ v, t: Math.max(serverTime(Date.now()), o.t + 1) });
    return;
  }
  const word = wordOf(st.designs, kind), r = designStep({ on: shows(), own: own(), word, now: serverTime(Date.now()) });
  if (r.note) note(r.note);
  if (r.follow && COMMON_PLACE && !MAC_SWITCH && tried !== r.follow.t && (own() || !restarted())) {   // the Mac: its Tab list does it, when nobody is in the middle of something (master/mac/follow.ts)
    tried = r.follow.t; following = true;   // once for each word: a phone that cannot keep it is not asked again and again
    try { followPhoneDesign(r.follow.v === "new"); if (shows() === (r.follow.v === "new")) note(r.follow); } finally { following = false; }
  }
  if (r.write && !writing) {
    const w = r.write; writing = true;
    void saveSettings((cur) => { const now = wordOf(cur?.designs, kind); return now && now.t >= w.t ? null : { designs: { ...mergeDesigns(cur?.designs, null), [kind]: w } }; }, s.userId ?? undefined)
      .catch(() => {}).finally(() => { writing = false; });
  }
}
let started = false;
export function startDesignSync() {
  if (started || !myDesignKind()) return;
  started = true;
  if (MAC_SWITCH) onMacDesign(step); else onPhoneDesign(step);
  vaultStore.subscribe(step);
}
