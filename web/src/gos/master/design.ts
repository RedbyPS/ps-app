// "New design" on a phone (29 Dec 2026): the person's choice, and when the page may start again to show it. MASTER (on.ts) is read once, so
// the choice is kept first and the page starts again after it.
//  - Never in the middle of something (a set, a rest, a note being typed, a call, a save on its way): then it waits, says so on its row, and
//    is tried again when the person opens Master the next time.
//  - No loop: it starts again only when the phone has really kept the other design (read back), and the page that starts then shows it.
// Pure: what is busy, how to save and how to start again come from designstart.ts. Tested in tests/phone-design.test.ts.
import { useSyncExternalStore } from "react";
import { MASTER, PHONE_KEY, PHONE_SWITCH, phoneKeeps } from "./on.ts";

/** say: later = it waits for the next time Master is opened; lost = this phone could not keep it. */
export type PhoneDesign = { on: boolean; say: "later" | "lost" | null };
export type DesignDeps = { /** Is something going on that a new start would cut off? */ busy: () => boolean | Promise<boolean>; /** Save everything; true when it is all on this phone. */ save: () => Promise<boolean>; restart: () => void;
  /** Is nobody using the phone right now, with Master in front? Only for a change that comes from another device. */ calm?: () => boolean;
  /** The person's choice for the next start, for the phone's shell (it draws around the page). */ tell?: (next: boolean) => void };

let st: PhoneDesign = { on: MASTER, say: null }, deps: DesignDeps | null = null, turn = 0, leaving = false;
const subs = new Set<() => void>();
const show = (n: PhoneDesign) => { if (n.on === st.on && n.say === st.say) return; st = n; subs.forEach((f) => f()); };
export const phoneDesign = (): PhoneDesign => st;
export const usePhoneDesign = (): PhoneDesign => useSyncExternalStore((f) => { subs.add(f); return () => { subs.delete(f); }; }, phoneDesign, phoneDesign);
export const onPhoneDesign = (f: () => void) => { subs.add(f); return () => { subs.delete(f); }; };
export const setDesignDeps = (d: DesignDeps | null) => { deps = d; };

/** Kept on this phone, and read back: true only when the next start will really show it. */
function keep(on: boolean): boolean {
  try { localStorage.setItem(PHONE_KEY, on ? "new" : "old"); } catch { if (on) try { localStorage.removeItem(PHONE_KEY); } catch { /* the read below says so */ } }   // a full phone can still let go of "old"
  return (phoneKeeps() ?? true) === on;
}
const due = () => PHONE_SWITCH && !leaving && st.on !== MASTER && (phoneKeeps() ?? true) === st.on;

async function turnNow(far = false): Promise<void> {
  const me = ++turn, d = deps, mine = () => me === turn && due();
  if (!d || !mine()) return;
  let free = false;
  try { free = !(far && !d.calm?.()) && !(await d.busy()) && mine() && (await d.save()) && mine() && !(await d.busy()) && !(far && !d.calm?.()); } catch { /* not known: it waits */ }
  if (!mine()) return;   // changed again meanwhile: that one speaks
  if (!free) { show({ on: st.on, say: "later" }); return; }
  leaving = true;
  d.restart();
}
/** The person's choice, on this phone. */
export async function setPhoneDesign(on: boolean, far = false): Promise<void> {
  if (!PHONE_SWITCH || leaving || (on === st.on && st.say !== "lost")) return;
  turn++;
  const kept = keep(on);
  deps?.tell?.(kept ? on : MASTER);
  if (!kept) { show({ on: MASTER, say: "lost" }); return; }
  show({ on, say: null });
  await turnNow(far);
}
/** Another device of his said so (src/designsync.ts): the same, and only while he is not using this phone. Otherwise at the next opening. */
export const followPhoneDesign = (on: boolean): void => { void setPhoneDesign(on, true); };
/** Master was opened again: a choice that waited gets its turn. */
export const designOpened = (): Promise<void> => (due() ? turnNow() : Promise.resolve());
