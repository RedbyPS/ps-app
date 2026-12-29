// "Vogel is now Master" (1.94, the developer, 29 Dec 2026: "make sure there's some sort of animation that makes it clear that the Vogel app is now called
// the Master app"): when the small picture of the old bird turning into the new M shows. Pure: tests/nameturn.test.ts runs it, views/NameTurn.tsx draws it.
//  - By itself: with the notes after an update that came from a version before 1.94, so once on each device, never at a first install.
//  - From the What's new button: only in 1.94 itself, the version that brought the name.
//  - Seen on one device is not seen for the turn: every device that ran an earlier version shows 1.94's notes with it once (eachDeviceOnce).
//  - Never where the person gave the Mac app a name of their own: that app is still called what they called it.
import { DEFAULT_APP_NAME } from "./appname.ts";
import { cleanVersion, cmpVersion, type WhatsNewPlan } from "./whatsnew.ts";

export const NAME_SINCE = "1.94";
export const NAME_WORDS = "Vogel is now Master";
/** Has this Mac's own start scene shown the turn already? Set by src/macupdate.ts from what the Mac says. It stands here, and not there, so that
 *  views/WhatsNew.tsx does not load macupdate.ts (which does something as it loads) before master.ts is ready. */
export const startTurned = { here: false };
/** The whole turn, in milliseconds (views/nameturn.css is drawn to it). */
export const NAME_TURN_MS = 2500;

/** The developer, 29 Dec 2026: the turn comes on EVERY device once. A device that ran an earlier version and has not handled 1.94 itself shows 1.94's own notes
 *  (that one version, nothing older again) although another device has shown them. `keeps`: this device can remember that it did; a device that
 *  cannot goes by the synced record alone, as before, so the turn never comes at every start. */
export function eachDeviceOnce(plan: WhatsNewPlan, i: { version: string; hasNotes: boolean; localSeen?: string | null; syncedSeen?: string | null; deviceRan?: boolean; keeps: boolean; name: string }): WhatsNewPlan {
  const here = cleanVersion(i.localSeen);
  if (i.version !== NAME_SINCE || i.name !== DEFAULT_APP_NAME || !i.hasNotes || !i.keeps || cleanVersion(i.syncedSeen) !== NAME_SINCE) return plan;
  if (here ? cmpVersion(here, NAME_SINCE) >= 0 : i.deviceRan !== true) return plan;
  return { step: "show", since: null, back: 1 };
}

/** `plan`: what the notes do by themselves now (core/whatsnew.ts), or "asked" for the button. */
export function nameTurns(i: { version: string; name: string; plan: WhatsNewPlan | "asked" }): boolean {
  const v = cleanVersion(i.version);
  if (!v || cmpVersion(v, NAME_SINCE) < 0 || i.name !== DEFAULT_APP_NAME) return false;
  if (i.plan === "asked") return v === NAME_SINCE;
  return i.plan.step === "show" && cmpVersion(i.plan.since, NAME_SINCE) < 0;   // no version known (a device that lost its record): it ran something older
}

/** May the panel come by itself on a phone or the website right now? Never over the start scene, a workout (its sets and its rests), a call,
 *  Sleep mode or Sentry mode, and never into the middle of typing. It waits and comes at the next quiet moment. The button always opens it. */
export interface NowOn { startScene: boolean; workout: boolean; call: boolean; sleep: boolean; sentry: boolean; typing: boolean }
export const quietNow = (n: NowOn): boolean => !(n.startScene || n.workout || n.call || n.sleep || n.sentry || n.typing);
