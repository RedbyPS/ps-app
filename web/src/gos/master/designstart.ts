// What "New design" on a phone needs from the running app (design.ts has the rule): is something going on, save it all, start again, and
// when Master was opened again. The GrapheneOS app and the iPhone web app both start it once.
import { calendarMeetings } from "../../core/meetingselect";
import { isMeeting } from "../../core/notescard";
import { saveBeforeLeaving } from "../../core/savenow";
import { allSaved, vaultStore } from "../../core/vault";
import { fitnessNow } from "../../fitness/store";
import { rest } from "../../fitness/rest";
import { openSleep, phoneStartBusy } from "../../sleepmode/engine";
import { playerState } from "../../soundboard/player";
import { GOS, gosPost, gosState, onShell } from "../bridge";
import { designOpened, setDesignDeps } from "./design";
import { MASTER, PHONE_SWITCH } from "./on";

const TEXT = "textarea, [contenteditable=''], [contenteditable='true'], input:not([type]), input[type='text'], input[type='search'], input[type='number'], input[type='email'], input[type='url'], input[type='password']";
/** Something is being typed: the box the keyboard is in, or a box with words in an open window other than Settings
 *  (its own boxes save themselves when they are left). The list itself (.tm-overlay) is a dialog too, and in the old design its heading is a box
 *  that always holds words: it is no open window, or the way back to the new design would stay shut. */
export function typing(doc: Document = document): boolean {
  const at = doc.activeElement;
  if (at?.matches(TEXT) && !at.closest(".gs-layer")) return true;
  return [...doc.querySelectorAll<HTMLElement>("[role='dialog']:not(.tm-overlay), .tm-add-layer")].some((w) => !w.closest(".gs-layer") && w.getClientRects().length > 0 && [...w.querySelectorAll<HTMLInputElement>(TEXT)].some((b) => b.getClientRects().length > 0 && !!(b.value ?? b.textContent)?.trim()));
}
/** A meeting with people or a link is on now, from the calendar. */
function inMeeting(now = Date.now()): boolean {
  const s = vaultStore.get();
  return s.status === "unlocked" && calendarMeetings(s, true).some((e) => isMeeting(e) && Date.parse(e.start!) <= now && Date.parse(e.end!) > now);
}
/** A phone call, a ringing alarm or the sleep screen: only GrapheneOS's shell knows (Design.kt, "call:get"). An older shell never answers: no call known. */
const onCall = (): Promise<boolean> => !GOS ? Promise.resolve(false) : new Promise((done) => {
  const end = (on: boolean) => { window.clearTimeout(t); off(); done(on); }, t = window.setTimeout(() => end(false), 600), off = onShell((m) => { if (m.type === "call") end(m.on === true); });
  gosPost({ type: "call:get" });
});
const busy = () => { const r = rest.now(); return typing() || (!!r && !r.over) || !!fitnessNow().open || inMeeting() || !!openSleep() || phoneStartBusy() || playerState().playing || onCall(); };

let openedFor = 0, touched = 0;
export function startPhoneDesign() {
  // The shell follows the page (ps-gos Design.kt): what shows now, and what the next start shows. Before "ready", so its first answer is
  // right. A shell before 1.94 does not know the message and drops it.
  const tell = (next: boolean) => gosPost({ type: "design", on: MASTER, next });
  if (!PHONE_SWITCH) { gosPost({ type: "design", on: false }); return; }
  tell(MASTER);
  for (const e of ["pointerdown", "keydown"]) window.addEventListener(e, () => { touched = Date.now(); }, { capture: true, passive: true });
  setDesignDeps({ busy, tell, calm: () => gosState().visible && document.visibilityState !== "hidden" && Date.now() - touched > 5000, save: async () => (await saveBeforeLeaving(window)) && allSaved(), restart: () => location.reload() });
  // Opened again. Opened for something (a reminder, Add task): that first, the design another time.
  // Stay signed in off and still locked: his fingerprint first, or the phone would ask for it twice at the same moment.
  let wait: (() => void) | null = null;
  const go = () => { if (gosState().visible && document.visibilityState !== "hidden" && Date.now() - openedFor > 3000) void designOpened(); };
  const opened = () => { window.setTimeout(() => {
    wait?.(); wait = null;
    const g = gosState();
    if (!GOS || !g.remembered || g.prefs?.stay !== false || vaultStore.get().status === "unlocked") { go(); return; }
    wait = vaultStore.subscribe(() => { if (vaultStore.get().status === "unlocked") { wait?.(); wait = null; go(); } });
  }, 400); };
  onShell((m) => { if (m.type === "open") openedFor = Date.now(); else if (m.type === "visible" && m.on === true) opened(); });
  document.addEventListener("visibilitychange", () => { if (document.visibilityState === "visible") opened(); });
}
