// The Master phone design (23 Dec 2026): ONE switch. Off, nothing in this folder draws and no rule in master.css matches, so the phone is
// exactly 1.94. On, GosLayer.tsx draws the new bottom bar, the Everything sheet and the top of Today, and html[data-master] turns the
// new look on (master.css). Only ever on a phone: the iPhone web app is the same build as the website, which stays as it is.
//  - From version 1.94 it is on by itself (ps-version.json), as in the phone's shell (ps-gos app/build.gradle.kts masterPhone).
//  - VITE_MASTER_PHONE=1 turns it on for an earlier version, =0 keeps it off in a later one.
//  - The person chooses (29 Dec 2026): "New design" in Settings, kept on this phone only (phone.design). MASTER is read once, before the
//    first paint, so a change starts the page again (design.ts says when that is allowed). Storage that cannot be read: the new design.
declare const __MASTER_VERSION__: { name: string } | undefined;
const env = ((import.meta as { env?: Record<string, string | undefined> }).env ?? {});
const phone = env.MODE === "gos" || (globalThis as { __psMobile?: unknown }).__psMobile === true;
/** "V1.94" and later: the ONE number the new design hangs on (also the Mac design, master/mac/on.ts). The Mac app has the same rule (MacDesignCore.swift), and so has the phone's shell (ps-gos app/build.gradle.kts). */
export const from194 = (name: string | undefined): boolean => { const m = /^V?(\d+)\.(\d+)/.exec(name ?? ""); return !!m && (Number(m[1]) > 1 || (Number(m[1]) === 1 && m[2].length === 2 && Number(m[2]) >= 94)); };
const wanted = env.VITE_MASTER_PHONE ? env.VITE_MASTER_PHONE === "1" : from194(typeof __MASTER_VERSION__ === "undefined" ? undefined : __MASTER_VERSION__.name);
/** Does this build have both designs on this phone? Never on the website or the Mac. */
export const PHONE_SWITCH: boolean = phone && wanted;
export const PHONE_KEY = "phone.design";
/** What this phone keeps: true new, false old, null nothing kept or not readable. */
export const phoneKeeps = (): boolean | null => { try { const v = localStorage.getItem(PHONE_KEY); return v === "old" ? false : v === "new" ? true : null; } catch { return null; } };
export const MASTER: boolean = PHONE_SWITCH && phoneKeeps() !== false;
/** The new Gym (GymScreen.tsx), approved by the developer on 23 Dec 2026: on with the phone design. VITE_MASTER_GYM=0 takes it out of a build: then the phone
 *  design shows today's Fitness, in today's colours (master.css). */
export const MASTER_GYM: boolean = MASTER && env.VITE_MASTER_GYM !== "0";
/** Before the first paint: the new look's hook on <html>. */
export function startMasterLook() {
  if (!MASTER || typeof document === "undefined") return;
  document.documentElement.dataset.master = "";
  if (MASTER_GYM) document.documentElement.dataset.masterGym = "";
}
