// Sleep mode's engine (V1.40, rules in core/sleepmode.ts). It decides where the sleep screen is drawn and keeps it fed:
// - In Master on a Mac: the shell's own full screen window (ps-mac Sources/SleepScreen.swift). This page sends the plan
//   ({type:"sleep:start"|"sleep:plan"|"sleep:stop"}) and hears back through window.__psSleep(state).
// - In Master on the GrapheneOS phone: the shell's screen over the lock screen (ps-gos Sleep.kt), the same plan through
//   gosPost, the state back as {type:"sleep:state"} and Wake up as {type:"sleep:woke", at}.
// - Anywhere else (the iPhone web app, the website): this page draws the screen itself (views/SleepMode.tsx) and
//   holds a screen wake lock while it is up. Alarms there ring only while the page stays open and on screen.
// "Went to sleep" and "woke up" go into the Fitness settings record (fitness/sleep-store.ts sleepOpen, synced), so
// whichever device you pick up first can show the sleep to confirm. Nothing here sends anything to anyone else.
import { useSyncExternalStore } from "react";
import { vaultStore } from "../core/vault";
import { settingsData, todos } from "../core/select";
import { homeTz } from "../core/tz";
import { todayISO } from "../ui/kit";
import { MASTER_MAC, onMasterSettings, masterInOverlay, masterPost, masterSettingsNow, masterSleepAccountNow } from "../master";
import { sentryOf } from "../core/sentry";
import { GOS, gosPost, onShell } from "../gos/bridge";
import { fitnessNow, savePrefs } from "../fitness/store";
import { saveSleep, sleepNow } from "../fitness/sleep-store";
import { usual, type SleepLog } from "../core/sleep";
import { breakOpen, breakStage, buildPlan, moreOpen, pauseOpen, propose, resumeOpen, sleepModeOf, timeoutOpen, timerOpen, todayTasks, upOpen, wakeCard, wokeElsewhere, macWakeEvent, sameSleepAccount, sleepAccount,
  type SleepPlan, unsavedLog } from "../core/sleepmode";
import { okWakeIn, wakeInAt, type SleepTimer } from "../core/sleepwake";
import type { OpenSleep } from "../core/fitness";
import { onSleepSquad, sleepSquadNow } from "./squad";
import { cancelMacOnceEdits, clearSpentOnce, macOnceResult, onceAuthAnswer, onceFromShell, onceOn } from "./once";
import { lpInterval } from "../core/lowpower.ts";
import { lullUnlockSid } from "./lullaby";

export type Where = "mac" | "phone" | "web";
// The build mode itself, not master.ts's Master: this module can load before master.ts finishes (they import each other), and then
// Master is not ready yet (the dev server's ?fake page went blank, 17 Nov 2026).
export const WHERE: Where = import.meta.env.MODE === "ps" ? "mac" : import.meta.env.MODE === "gos" ? "phone" : "web";

export interface SleepState {
  here: boolean;                       // the sleep screen is up on this device
  woke: { at: string; tz: string; woke: string; breaks?: { start: string; end: string }[] | null } | null;   // the Sleep log card, shown at once, saved or not
  choose: { at: number; since: number | null } | null;   // V1.43: Wake up pressed here: "Up for the day, or just checking something?"
  breakAsk: number;                    // V1.43: "Go back to sleep?" is showing: which ask (1 to BREAK_ASKS), 0 none
  breakHidden: number;                 // the ask Esc put away (the next one shows again)
  since: number | null;                // went to sleep (ms)
  asking: boolean;                     // pressed, waiting for the Mac or phone to say it is up
  onBattery: boolean; pct: number | null;   // Mac only
  note: string | null;                 // a plain sentence to show once (refused, stopped on battery, an old Master)
  wakeLock: "on" | "off" | "none";     // web only: the screen wake lock
  customising: boolean;                // V1.42: Customise is open (from the settings, the web screen, or the Mac or phone screen)
}
let st: SleepState = { here: false, woke: null, choose: null, breakAsk: 0, breakHidden: 0, since: null, asking: false, onBattery: false, pct: null, note: null, wakeLock: "none", customising: false };
const subs = new Set<() => void>();
function set(p: Partial<SleepState>) { st = { ...st, ...p }; subs.forEach((f) => f()); }
export function useSleepMode(): SleepState {
  return useSyncExternalStore((f) => { subs.add(f); return () => { subs.delete(f); }; }, () => st);
}
export const sleepState = () => st;

/** A short status line in this device's own log (ps.log on a Mac, the phone's log, the console): the step, never data.
 *  V1.41: Wake up "did nothing" on 7 Nov 2026 and no device had a line to say why. */
export function sleepLog(text: string) {
  const t = `sleep: ${text}`.slice(0, 180);
  try {
    if (WHERE === "mac") masterPost({ type: "log", text: t });
    else if (WHERE === "phone") gosPost({ type: "log", text: t });
    else console.info(`Master ${t}`);
  } catch { /* no log here */ }
}

/** This device's zone: alarms ring on the clock in front of you (the Sleep log keeps its own zone). */
const localTz = () => { try { return Intl.DateTimeFormat().resolvedOptions().timeZone || homeTz(); } catch { return homeTz(); } };

/** The open sleep (any device), if it is still a real one: no wake yet and under 20 hours old. */
export function openSleep(): OpenSleep | null {
  const o = fitnessNow().prefs.sleepOpen;
  if (!o || typeof o.at !== "string") return null;
  return o;
}
const live = (o: ReturnType<typeof openSleep>, now = Date.now()) => !!o && !o.woke && now - Date.parse(o.at) < 20 * 3600_000;

/** The plan for the shells (and the web screen): counts only unless "Show full details" is on. */
export function currentPlan(since: number): SleepPlan {
  const s = vaultStore.get();
  const prefs = sleepModeOf(settingsData(s));
  const list = s.status === "unlocked" ? todos(s).map((d) => d.data) : [];
  let usualWake: string | null = null;
  try { const u = usual(sleepNow().days); usualWake = u.known ? u.wake : null; } catch { /* no Sleep log yet */ }
  const o = openSleep();
  const timer = live(o) ? o!.timer ?? null : pendingTimer;
  // V1.52: on a Mac the plan carries the AI Sentry mode button's settings and the same restart check as the AI button.
  const sentry = WHERE === "mac" ? { prefs: sentryOf(settingsData(s)), reboot: masterSettingsNow()?.reboot } : null;
  return buildPlan({ since, tz: localTz(), prefs, usualWake, tasks: todayTasks(list, todayISO()), squad: sleepSquadNow(), masterBase: sleepMasterBase(), timer, now: Date.now(), sentry, onceOn: onceOn() });
}

// ---------- "Wake me up in" (V1.43) ----------
/** Set before the sleep is saved (Sleep pressed with a timer, the Mac or phone not up yet): it goes in with it. */
let pendingTimer: SleepTimer | null = null;
/** Gate 2 r9 (coordinator: the phone gets 1.87's order back): a Night light chosen on the phone is not written before the
 *  phone answers. Its Lull waits here for that one ask (its start) in the unlock that chose it, and goes into the open sleep
 *  only when the phone says its screen is really up (recordAsleep), so a refusal has nothing to take back. Dropped by the
 *  next ask, a lock or another account. Gate 2 r10 (Astra 1, 2): only the Lull; its timer waits as 1.87's pendingTimer. */
let pendingLull: { lull: NonNullable<OpenSleep["lull"]>; since: number; g: Origin } | null = null;
/** "Wake me up in `mins`" (null: no timer). On the open sleep, so every device rings it; the shells get a new plan. */
export async function setWakeIn(mins: number | null, now = Date.now()) {
  const m = mins == null ? null : okWakeIn(mins);
  const style = sleepModeOf(settingsData(vaultStore.get())).wake.timer;
  const o = openSleep();
  sleepLog(m == null ? "Wake me up in: no timer" : `Wake me up in ${m} min`);
  if (live(o, now)) {
    await savePrefs({ sleepOpen: timerOpen(o!, m, now, style) }).catch((e) => sleepLog(`timer not saved (${errText(e)})`));
  } else {
    pendingTimer = m == null ? null : { at: new Date(wakeInAt(now, m)).toISOString(), mins: m, style };
    if (timerAcked && !timerAcked.current()) timerAcked = null;   // Gate 2 r11 (Astra 2): this unlock's own choice
  }
  if (WHERE === "web") bumpWeb(); else { lastPlan = ""; refreshPlan(); }
}
/** The timer for this sleep, if any (the open sleep's, else one waiting to go in with it). Gate 2 r11 (Astra 2): a timer
 *  the phone or Mac already acknowledged stays for the screen's plan while its record is written, but only the unlock it
 *  was acknowledged in sees it here (the picker's first value); an ask with no answer yet is 1.87's. */
export function wakeInNow(): SleepTimer | null {
  const o = openSleep();
  if (live(o)) return o!.timer ?? null;
  return timerAcked && !timerAcked.current() ? null : pendingTimer;
}
/** Gate 2 r11 (Astra 2): the unlock in which the shell acknowledged the start pendingTimer waits to be saved with. */
let timerAcked: Origin | null = null;
let webBumps = 0;
const webSubs = new Set<() => void>();
function bumpWeb() { webBumps++; webSubs.forEach((f) => f()); }
/** For the web screen: redraws when the timer changes (the plan is rebuilt from it). */
export function useWakeInBump(): number { return useSyncExternalStore((f) => { webSubs.add(f); return () => { webSubs.delete(f); }; }, () => webBumps); }

/** The Master look's background colour (the "Master background" choice), as #rrggbb, or null when there is none. */
export function sleepMasterBase(): string | null {
  try {
    const v = getComputedStyle(document.documentElement).getPropertyValue("--k-base").trim();
    if (/^#[0-9a-f]{6}$/i.test(v)) return v;
    const m = v.match(/^rgba?\(\s*(\d+)[ ,]+(\d+)[ ,]+(\d+)/i);
    return m ? `#${[m[1], m[2], m[3]].map((n) => Number(n).toString(16).padStart(2, "0")).join("")}` : null;
  } catch { return null; }
}

// ---------- Customise (V1.42) ----------
/** Opens Customise (the settings button, the web screen's own button). */
export function openCustomise() { if (!st.customising) { sleepLog("Customise opened"); set({ customising: true }); } }
let custClosedAt = 0;
export function closeCustomise() { if (st.customising) { custClosedAt = Date.now(); set({ customising: false }); } }
/** True for a moment after Customise closed, so the same Esc never also leaves the screen under it. */
export const customiseJustClosed = () => Date.now() - custClosedAt < 300;
/** Esc on the web screen: the screen goes, nothing is logged (the "Asleep since" row then offers Wake up). Never a trap. */
export function leaveScreen() {
  if (!st.here || WHERE !== "web") return;
  sleepLog("Esc, the screen goes (no wake time)");
  set({ here: false, since: null, customising: false });
  releaseWakeLock();
}

// ---------- going to sleep ----------
/** The Sleep button. Keeps a sleep another device already started (both then say the same "Asleep for"). */
export async function goToSleep(opt?: { wakeIn?: number | null; night?: { lull: NonNullable<OpenSleep["lull"]>; timer: SleepTimer | null } }) {
  if (st.here || st.asking || phoneStartBusy()) return;
  timerAcked = null;   // Gate 2 r11 (Astra 2): a new ask, not yet answered
  const now = Date.now();
  if (opt && opt.wakeIn !== undefined) {   // V1.43: Sleep with "Wake me up in" (Sleep mode's settings, the row)
    const m = opt.wakeIn == null ? null : okWakeIn(opt.wakeIn);
    const o0 = openSleep();
    const style = sleepModeOf(settingsData(vaultStore.get())).wake.timer;
    if (live(o0, now)) await savePrefs({ sleepOpen: timerOpen(o0!, m, now, style) }).catch(() => {});
    else pendingTimer = m == null ? null : { at: new Date(wakeInAt(now, m)).toISOString(), mins: m, style };
  }
  const o = openSleep();
  const since = live(o, now) ? Date.parse(o!.at) : now;
  // V1.43: Sleep again while a Wake up waits for its answer, or during a break: the time up is kept as a break.
  if (live(o, now) && (o!.paused || o!.brk)) { void savePrefs({ sleepOpen: resumeOpen(o!, now) }).catch(() => {}); set({ choose: null, breakAsk: 0 }); }
  // Gate 2 r9: every phone ask replaces the waiting Night light; only the chooser's own new sleep gets one (a sleep already
  // open is joined as a plain Sleep press joins it). Gate 2 r10 (Astra 1, 2): its timer is set as Sleep with "Wake me up in"
  // sets one (pendingTimer, above), so plans, timer edits and No timer before the record is saved are 1.87's.
  if (WHERE === "phone") {
    const g = originNow(), night = opt?.night && g && !live(o, now) ? opt.night : null;
    if (night) pendingTimer = night.timer;
    pendingLull = night ? { lull: night.lull, since, g: g! } : null;
    phoneAsk = { since, night: !!night };   // Gate 2 r11 (Astra 1)
    const d = deadAsks.indexOf(since); if (d >= 0) deadAsks.splice(d, 1);
  }
  const plan = currentPlan(since);
  sleepLog(`Sleep pressed (${WHERE}${live(o, now) ? ", keeps a sleep from another device" : ""})`);
  if (WHERE === "web") { set({ here: true, woke: null, since, note: null, customising: false }); void holdWakeLock(); }
  else {
    set({ asking: true, woke: null, note: null, customising: false });
    if (WHERE === "mac") masterPost({ type: "sleep:start", plan }); else gosPost({ type: "sleep:start", plan });
    // An older Master without Sleep mode never answers.
    // Gate 2 r11 (Astra 1): a Night light ask with no answer is over: its late success changes nothing (lateStart, below).
    window.setTimeout(() => { if (st.asking) { sleepLog("no answer from the shell"); if (WHERE === "phone" && phoneAsk?.night) askOver("its Night light ask had no answer"); set({ asking: false, note: "Update Master to use Sleep mode on this device." }); } }, 2500);
  }
  lastPlan = JSON.stringify(plan);
  // The website records "went to sleep" now; the Mac and the phone only once their screen is really up (a refusal
  // on battery or over 1Password or Signal must not leave a sleep open).
  if (WHERE === "web") await recordAsleep(since);
}
/** Gate 2 r11 (Astra 1): on the phone, Sleep and the chooser do nothing until this record is written. */
async function recordAsleep(since: number) {
  phoneRecording++;
  try { await recordAsleepNow(since); } finally { phoneRecording--; }
}
async function recordAsleepNow(since: number) {
  if (live(openSleep())) return;
  const g = originNow();
  if (!g) { sleepLog("went to sleep not saved: no unlocked owner"); return; }
  if (pendingTimer) timerAcked = g;   // Gate 2 r11 (Astra 2): acknowledged in this unlock
  await logUnsaved(true, g);   // Master 1.68: last night, still waiting for its Save, goes into the Sleep log before this one starts
  // Gate 2 round 3 (Astra 2): that save waited; "went to sleep" goes in only while the same unlock is open.
  if (!g.current()) { sleepLog("went to sleep not saved: the vault locked or changed owner"); return; }
  // Gate 2 r9: the phone's Night light for this start, chosen in the unlock open now. Gate 2 r10 (Astra 1, 2): read after last
  // night's save, like the timer, and let go of only once this write has finished (a newer timer or ask stays).
  const waiting = pendingLull, held = pendingTimer;
  const night = waiting && waiting.since === since && waiting.g.current() ? waiting : null;
  const timer = held && Date.parse(held.at) > since ? held : null;
  if (night) sleepLog("Lullaby night from phone (new sleep, the phone's screen is up)");
  await savePrefs({ sleepOpen: { at: new Date(since).toISOString(), tz: homeTz(), ...(timer ? { timer } : {}), ...(night ? { lull: night.lull } : {}) } }, undefined, g.current).catch((e) => sleepLog(`went to sleep not saved (${errText(e)})`));
  if (pendingTimer === held) pendingTimer = null;
  if (!pendingTimer) timerAcked = null;
  if (night && pendingLull === waiting) pendingLull = null;
}

// ---------- Gate 2 r11 (Astra 1): one phone sleep start at a time ----------
/** The phone's screen ask out now (its start, and whether it is a Night light), until the phone answers it. */
let phoneAsk: { since: number; night: boolean } | null = null;
/** Starts whose late "screen is up" changes nothing: a Night light ask with no answer in 2.5 s, and any ask still
 *  unanswered when quiet Sleep began. Only the last few are kept (a new ask for the same start takes its own back). */
const deadAsks: number[] = [];
let phoneRecording = 0, phoneQuiet = 0;
/** On the phone, from the moment a quiet Sleep, a Night light or a classic Sleep is accepted until its record is written
 *  (or its ask had no answer), Sleep and the chooser do nothing: two starts never overlap. */
export function phoneStartBusy(): boolean { return WHERE === "phone" && (st.asking || phoneRecording > 0 || phoneQuiet > 0); }
function askOver(why: string) {
  if (!phoneAsk) return;
  sleepLog(`a late screen for this start changes nothing (${why})`);
  deadAsks.push(phoneAsk.since); if (deadAsks.length > 8) deadAsks.shift();
  if (pendingLull?.since === phoneAsk.since) pendingLull = null;
  phoneAsk = null;
}
/** The phone's sleep:state, before 1.87's handler (fromPhone): true when it is the late success of a start that is over,
 *  which then records nothing and changes no plan, and its screen goes (unless a newer ask is out, whose start replaces it). */
function lateStart(m: Record<string, unknown>): boolean {
  if (m.type !== "sleep:state" || m.alarmOnly === true) return false;
  const since = Number(m.since);
  if (m.running !== true) { if (st.asking) phoneAsk = null; return false; }   // not up: that ask is answered
  if (phoneAsk && phoneAsk.since === since) phoneAsk = null;
  if (st.here || !deadAsks.includes(since)) return false;
  sleepLog("a late screen for a start that is over: nothing recorded, it goes");
  if (!st.asking) gosPost({ type: "sleep:stop" });
  return true;
}
const errText = (e: unknown) => (e instanceof Error ? e.message : String(e)).slice(0, 80);

// ---------- Gate 2 round 3 (Astra 2): sleep work belongs to the unlock it started in ----------
/** The unlock a piece of sleep work starts in (sleepmode/lullaby.ts lullUnlockSid: the Tab list the main page's session in
 *  its mirror, every other page its own owner session) and the vault account open then. Work that waits (the Mac's idle
 *  answer, last night's save) checks it again after the wait, and every write after it carries `current`, so nothing of
 *  owner A's lands in B's vault or on B's screen when the vault locks or opens for someone else (or opens again) meanwhile. */
type Origin = { sid: string; current: () => boolean };
function originNow(): Origin | null {
  const s = vaultStore.get(), sid = lullUnlockSid();
  if (!sid || s.status !== "unlocked" || !s.userId) return null;
  const account = s.userId;
  return { sid, current: () => { const n = vaultStore.get(); return n.status === "unlocked" && n.userId === account && lullUnlockSid() === sid; } };
}
/** saveSleep for an origin: checked here, and saveSleep reaches put's own account check with no wait in between
 *  (fitPush.write runs the save at once), so the check and the write see the same vault. */
function saveSleepIn(g: Origin, log: SleepLog) {
  if (!g.current()) return Promise.reject(new Error("Vault changed."));
  return saveSleep(log);
}

// ---------- waking up ----------
/** Wake up (on any device): the screen goes and, V1.43, the sleep waits for "Up for the day, or just checking
 *  something?" (the chooser shows at once from this device's own copy, and any device can answer it).
 *  V1.41 (the developer, 7 Nov 2026: "The wake up button doesn't work"): the press always does something on screen at once,
 *  whether or not the vault write lands, and every step goes into the log. */
export async function wokeUp(at = Date.now(), sinceHint: number | null = null, persist = true) {
  const was = st.here;
  const since = st.since ?? sinceHint;
  const o = openSleep();
  const live = !!o && !o.woke;
  const g = originNow();   // Gate 2 round 3 (Astra 2): the wake time goes only into the unlock it was pressed in
  sleepLog(`Wake up (${WHERE}, screen ${was ? "up here" : "elsewhere"}, ${o ? (o.woke ? "already woke" : "open sleep") : "no open sleep"})`);
  set({ here: false, asking: false, since: null, choose: live || since != null ? { at, since } : null, breakAsk: 0,
    woke: !live && since == null ? wakeCard(o, at, null, homeTz()) : null });
  releaseWakeLock();
  if (was && WHERE !== "web") (WHERE === "mac" ? masterPost : gosPost)({ type: "sleep:stop" });
  if (!live || !persist) return;
  if (!g) { sleepLog("wake time not saved: no unlocked owner"); return; }   // the chooser still shows (st.choose)
  try { await savePrefs({ sleepOpen: pauseOpen(o!, at) }, undefined, g.current); sleepLog("wake time kept, asking: up or a break"); }
  catch (e) { sleepLog(`wake time not saved (${errText(e)})`); }   // the chooser still shows (st.choose)
}
/** "I'm up": the sleep ends when you got up, then the Sleep log card (or straight into the log with "Log straight
 *  away"). A hand typed sleep for that date is never replaced silently. */
export async function chooseUp() {
  const c = st.choose, o = openSleep();
  set({ choose: null, breakAsk: 0 });
  sleepLog("I'm up");
  if (o && !o.woke) { await finishSleep(upOpen(o, c?.at ?? Date.now())); return; }
  set({ woke: wakeCard(null, c?.at ?? Date.now(), c?.since ?? null, homeTz()) });
}
/** "Back to sleep in N minutes": the sleep stays open as a break; the screen comes back when you say so. */
export async function chooseBreak(mins: number) {
  const c = st.choose, now = Date.now();
  let o = openSleep();
  if (!o || o.woke) {
    if (c?.since == null) { await chooseUp(); return; }
    o = { at: new Date(c.since).toISOString(), tz: homeTz() };
  }
  const o2 = breakOpen(o.paused ? o : pauseOpen(o, c?.at ?? now), mins, now, WHERE);
  const g = originNow();   // Gate 2 round 3 (Astra 2)
  set({ choose: null, breakAsk: 0, breakHidden: 0 });
  if (!g) { sleepLog("break not saved: no unlocked owner"); return; }
  sleepLog(`a break of ${mins} min`);
  if (WHERE === "phone") gosPost({ type: "sleep:break", until: Date.parse(o2.brk!.until), plan: currentPlan(Date.parse(o2.at)) });
  await savePrefs({ sleepOpen: o2 }, undefined, g.current).catch((e) => sleepLog(`break not saved (${errText(e)})`));
}
/** "Back to sleep" (the break is over and kept): the sleep screen comes back, the same sleep goes on. */
export async function breakBack() {
  const o = openSleep();
  set({ breakAsk: 0, breakHidden: 0, choose: null });
  if (!o || o.woke) return;
  const g = originNow();   // Gate 2 round 3 (Astra 2)
  if (!g) { sleepLog("back to sleep not saved: no unlocked owner"); return; }
  sleepLog("back to sleep");
  await savePrefs({ sleepOpen: resumeOpen(o, Date.now()) }, undefined, g.current).catch((e) => sleepLog(`back to sleep not saved (${errText(e)})`));
  if (!g.current()) { sleepLog("back to sleep stopped: the vault locked or changed owner"); return; }
  await goToSleep();
}
/** "5 more minutes". */
export async function breakMore() {
  const o = openSleep();
  set({ breakAsk: 0, breakHidden: 0 });
  if (!o?.brk) return;
  const o2 = moreOpen(o, Date.now());
  const g = originNow();   // Gate 2 round 3 (Astra 2)
  if (!g) { sleepLog("5 more minutes not saved: no unlocked owner"); return; }
  sleepLog("5 more minutes");
  if (WHERE === "phone") gosPost({ type: "sleep:break", until: Date.parse(o2.brk!.until), plan: currentPlan(Date.parse(o2.at)) });
  await savePrefs({ sleepOpen: o2 }, undefined, g.current).catch((e) => sleepLog(`5 more minutes not saved (${errText(e)})`));
}
/** "I'm up now" on a break: the sleep ended when the break began. */
export async function breakUp() {
  const o = openSleep();
  set({ breakAsk: 0, breakHidden: 0 });
  if (!o || o.woke) return;
  sleepLog("I'm up now");
  if (WHERE === "phone") gosPost({ type: "sleep:breakEnd" });
  await finishSleep(upOpen(o, Date.now()));
}
/** Esc on "Go back to sleep?": put away until the next ask. Never a trap. */
export function hideBreakAsk() { set({ breakHidden: st.breakAsk }); }
/** Master 1.88 Lullaby (sleepmode/lullaby.ts): told whenever a Lullaby sleep ends here (Wake up, I'm up, the wake time),
 *  so it can show "You slept for X". */
let lullWokeHook: ((o: OpenSleep, sid: string) => void) | null = null;
export function onLullWoke(f: (o: OpenSleep, sid: string) => void) { lullWokeHook = f; }
/** `g`: the unlock the sleep ended in (Gate 2 round 3, Astra 2), read by the caller before any wait; by default the one
 *  open now (every caller but breakTimeout reads the sleep and calls this with no wait in between). */
async function finishSleep(o2: OpenSleep, g: Origin | null = originNow()) {
  if (!g?.current()) { sleepLog("sleep not ended here: the vault locked or changed owner"); return; }
  if (o2.lull) try { lullWokeHook?.(o2, g.sid); } catch { /* the card must never stop the sleep being saved */ }
  const woke = Date.parse(o2.woke ?? "");
  set({ woke: { at: o2.at, tz: o2.tz, woke: o2.woke!, ...(o2.breaks?.length ? { breaks: o2.breaks } : {}) } });
  try {
    if (!sleepModeOf(settingsData(vaultStore.get())).ask) {
      const p = propose(o2, woke);
      const had = p?.log ? sleepNow().days.get(p.log.day) : undefined;
      if (p?.log && (!had || had.src === "sleepmode")) {
        await saveSleepIn(g, p.log); await savePrefs({ sleepOpen: null }, undefined, g.current);
        if (g.current()) set({ woke: null });
        sleepLog("logged straight away"); return;
      }
    }
    await savePrefs({ sleepOpen: o2 }, undefined, g.current);
    sleepLog("wake time saved");
  } catch (e) {
    sleepLog(`wake time not saved (${errText(e)})`);   // the card still shows (st.woke); its Save writes the sleep
  }
}
/** No answer after the asks: the sleep ends at the last moment of activity (Mac: its idle time; a browser: the last
 *  touch or key in this page; the phone does this itself). */
let ending = false;
async function breakTimeout() {
  const o = openSleep();
  if (ending || !o?.brk) return;
  // Gate 2 round 3 (Astra 2): the unlock and the sleep this end belongs to, read before the Mac's idle answer (up to 2.5 s).
  const g = originNow();
  if (!g) return;
  ending = true;
  try {
    const now = Date.now();
    let last = now;
    if (WHERE === "mac") { const idle = await macIdle(); if (idle != null) last = now - idle; }
    else if (WHERE === "web") last = pageActive;
    // After the wait: the same unlock, and the same sleep on the same break (not answered or ended elsewhere meanwhile).
    const o2 = openSleep();
    if (!g.current() || !o2?.brk || o2.woke || o2.at !== o.at || JSON.stringify(o2.brk) !== JSON.stringify(o.brk)) {
      sleepLog("break end dropped: the vault or the sleep changed while waiting"); return;
    }
    sleepLog(`no answer to "Go back to sleep?", ending at the last activity (${Math.round((now - last) / 60000)} min ago)`);
    set({ breakAsk: 0, breakHidden: 0 });
    await finishSleep(timeoutOpen(o2, last, now), g);
  } finally { ending = false; }
}
let pageActive = Date.now();
let idleWait: ((ms: number | null) => void) | null = null;
function macIdle(): Promise<number | null> {
  return new Promise((res) => {
    idleWait = res;
    masterPost({ type: "sleep:idle" });
    window.setTimeout(() => { if (idleWait === res) { idleWait = null; res(null); } }, 2500);
  });
}
/** Every few seconds while a break runs on this device: ask when it is up (raising the Tab list on a Mac), again
 *  every 5 minutes, then end it. A break taken on another device is only shown, never asked here. */
function breakTick() {
  const o = openSleep();
  if (!o?.brk || o.woke) { if (st.breakAsk) set({ breakAsk: 0 }); return; }
  if (o.brk.dev !== WHERE) return;
  const b = breakStage(o.brk, Date.now());
  if (b.stage === "running") { if (st.breakAsk) set({ breakAsk: 0 }); return; }
  if (b.stage === "ask" && b.ask !== st.breakAsk) {
    sleepLog(`break over, asking (${b.ask})`);
    set({ breakAsk: b.ask });
    if (WHERE === "mac") masterPost({ type: "sleep:show" });
  }
  if (b.stage === "end" && WHERE !== "phone") void breakTimeout();
}
/** The card's Save: the sleep (as shown or as changed) goes into the Sleep log, and the open sleep is closed. */
export async function confirmSleep(log: SleepLog) {
  // Gate 2 round 4 (Astra 2): the unlock and the sleep this Save belongs to, read at the press, before any wait. Both writes
  // go only into that unlock, and only that sleep is closed (never one another owner, or another device, has open since).
  const g = originNow(), at = st.woke?.at ?? openSleep()?.at ?? null;
  if (!g || !at) { sleepLog("sleep not saved: no unlocked owner"); return; }
  await saveSleepIn(g, log);
  await savePrefs((cur) => (cur.sleepOpen?.at === at ? { sleepOpen: null } : null), undefined, g.current, g.sid);
  if (g.current()) set({ woke: null });
  sleepLog("sleep saved to the Sleep log");
}
/** The card's "Don't log": closes the open sleep without saving anything. */
export async function discardSleep() {
  set({ woke: null, choose: null });
  sleepLog("sleep not logged");
  await savePrefs({ sleepOpen: null });
}

// ---------- Master 1.88 Lullaby (rules core/lullaby.ts, the flow sleepmode/lullaby.ts) ----------
/** Sleep confirmed in the chooser: the open sleep gets its Lull (a sleep another device already started keeps its start;
 *  a Wake up waiting or a break is kept as a break), plus the Night light timer (D6). Last night's unanswered sleep is
 *  logged first, as a Sleep press does. */
export async function lullBegin(lull: NonNullable<OpenSleep["lull"]>, timer: SleepTimer | null, now = Date.now()): Promise<boolean> {
  // Gate 2 round 3 (Astra 2): the unlock the chooser was confirmed in. Last night's save waits; the new sleep goes in (and
  // the caller goes on to the Night light screen) only while that same unlock is open. False: nothing was started.
  const g = originNow();
  if (!g) { sleepLog("Lullaby not saved: no unlocked owner"); return false; }
  if (WHERE !== "phone") return lullBeginIn(g, lull, timer, now);
  // Gate 2 r11 (Astra 1): on the phone, nothing else starts until this is written, and an ask still unanswered is over.
  askOver("quiet Sleep began");
  phoneQuiet++;
  try { return await lullBeginIn(g, lull, timer, now); } finally { phoneQuiet--; }
}
async function lullBeginIn(g: Origin, lull: NonNullable<OpenSleep["lull"]>, timer: SleepTimer | null, now: number): Promise<boolean> {
  let o = openSleep();
  if (!live(o, now)) {
    await logUnsaved(true, g);
    if (!g.current()) { sleepLog("Lullaby not saved: the vault locked or changed owner"); return false; }
    o = null;
  }
  else if (o!.paused || o!.brk) o = resumeOpen(o!, now);
  const base: OpenSleep = o ?? { at: new Date(now).toISOString(), tz: homeTz() };
  // Gate 2 round 5 (Astra 6): a refusal names no start. While an earlier start's refusal could still arrive, a refusal could
  // be either's, so this start's rollback is marked unsure and a refusal then changes nothing (never another start's sleep).
  const unsure = !!lullAdded && now - lullAdded.at <= 120_000;
  lullAdded = lull.mode === "night" ? { at: now, created: !o, timer: o?.timer ?? null, sleep: base.at, g, unsure } : null;
  if (lull.mode === "night") hearRefusalHere();
  const next: OpenSleep = { ...base, lull, timer: timer ?? (lull.mode === "night" ? base.timer ?? null : null) };
  sleepLog(`Lullaby ${lull.mode} from ${lull.from} (${o ? "keeps the open sleep" : "new sleep"})`);
  await savePrefs({ sleepOpen: next }, undefined, g.current).catch((e) => sleepLog(`Lullaby not saved (${errText(e)})`));
  return g.current();
}
/** A Lullaby sleep ends here now (Wake up, or a quiet sleep's wake time, D5): no "Up or a break" question, straight to
 *  the Sleep log path. The Night light screen, if it is up here, goes too. */
export async function lullEnd(at = Date.now()) {
  const o = openSleep();
  if (!o || o.woke || !o.lull) return;
  sleepLog(`Lullaby ends (${WHERE})`);
  if (st.here) {
    set({ here: false, asking: false, since: null });
    releaseWakeLock();
    if (WHERE !== "web") (WHERE === "mac" ? masterPost : gosPost)({ type: "sleep:stop" });
  }
  set({ choose: null, breakAsk: 0 });
  await finishSleep(upOpen(o, at));
}

/** Master 1.88 integration: the Mac or the phone refused the Night light screen (battery, a protected app in front, a locked
 *  vault, alarms not allowed). The chooser already wrote the Lullaby sleep, so it is taken back: a sleep the chooser
 *  started just now goes (as 1.87 never records a refused sleep), a sleep another device had already started only loses
 *  its Lull and the timer the chooser put on it. The note says why, and Sleep can be pressed again. */
export async function lullRefused(since?: number, now = Date.now()) {
  const o = openSleep();
  if (!o || o.woke || !o.lull || o.lull.mode !== "night") return;
  const a = lullAdded;
  if (a == null || now - a.at > 120_000) return;
  if (a.unsure) { sleepLog("Night light refusal dropped: it may answer an earlier start"); return; }
  // Gate 2 round 6 (Astra 4): the phone's refusal names the start it answers (its plan's since, the sleep's start). One
  // naming another start, or none, changes nothing (an older refusal never takes a newer sleep back). The Mac's names none:
  // it answers at once, in the same unlock (its own guard), and stays with the start this page made just now.
  if (since !== undefined && since !== Date.parse(a.sleep)) { sleepLog("Night light refusal dropped: it names another start"); return; }
  const fresh = a.created;
  const prevTimer = a.timer;
  lullAdded = null;
  // Gate 2 round 4 (Astra 2): only in the unlock the chooser started it in, and only that sleep; a refusal arriving after a
  // lock, another owner or another sleep changes nothing.
  if (!a.g.current() || o.at !== a.sleep) { sleepLog("Night light refusal dropped: the vault or the sleep changed"); return; }
  sleepLog(`Night light refused: ${fresh ? "the new sleep is taken back" : "the open sleep loses its Lull"}`);
  await savePrefs((cur) => { const c = cur.sleepOpen; return c && c.at === a.sleep && !c.woke && c.lull?.mode === "night" ? { sleepOpen: fresh ? null : { ...c, lull: null, timer: prevTimer } } : null; },
    undefined, a.g.current, a.g.sid).catch((e) => sleepLog(`refusal not saved (${errText(e)})`));
}
/** The two minute rollback state: when, what the chooser changed, the sleep it named (its start) and the unlock (Gate 2 round 4). */
let lullAdded: { at: number; created: boolean; timer: SleepTimer | null; sleep: string; g: Origin; unsure: boolean } | null = null;
/** Gate 2 round 6 (Astra 1): on a Mac the island's Go starts Night light in the main page, so the rollback above lives
 *  there, but only the Tab list runs the engine and its window.__psSleep. The main page hears the Mac's refusal too, and
 *  nothing else: the screen's other states stay the Tab list's. Its own rollback state is empty, so it never takes a
 *  sleep back a second time. */
function hearRefusalHere() {
  if (WHERE !== "mac" || started || typeof window === "undefined") return;
  const w = window as Window & { __psSleep?: (m: MacState) => void };
  if (w.__psSleep) return;
  w.__psSleep = (m) => { if (m && typeof m === "object" && m.refused) void lullRefused(); };
}

// ---------- the shells' answers ----------
type MacState = { account?: unknown; wakeRetryFailed?: unknown; wakeId?: unknown; wakeDurable?: unknown; resumeUntil?: unknown; onceResultId?: unknown; onceNote?: unknown; onceExpected?: unknown; authId?: unknown; authOk?: unknown; authNone?: unknown; once?: unknown; resumeAfterOnce?: unknown; resumeSince?: unknown; wakeSince?: unknown; idleMs?: unknown; wakeIn?: unknown; wakeFrom?: unknown; alarmOnly?: unknown; running?: unknown; since?: unknown; onBattery?: unknown; pct?: unknown; stopped?: unknown; woke?: unknown; refused?: unknown };
let deferredOnceResult: MacState | null = null;
let lastMirrorAccount: string | null = null;
function resetOtherAccount() {
  if (WHERE !== "mac") return;
  const current = masterSleepAccountNow();
  if (current && lastMirrorAccount && current !== lastMirrorAccount) {
    set({ here: false, asking: false, since: null, choose: null, woke: null, note: null, breakAsk: 0, breakHidden: 0 });
    pendingMacWake = null; pendingResume = null; deferredOnceResult = null; displayedWakeId = null; cancelMacOnceEdits();
  }
  if (current) lastMirrorAccount = current;
}
function fromMac(m: MacState) {
  // Master 1.65 Just tomorrow: the Mac's answer to a Touch ID ask from Settings, or a choice made on its clock (Touch ID already passed).
  if (typeof m.authId === "string") { onceAuthAnswer(m.authId, m.authOk, m.authNone); return; }
  if (typeof m.onceResultId === "string") {
    if (!masterSleepAccountNow()) { deferredOnceResult = m; return; }
    if (!sameSleepAccount(m.account, masterSleepAccountNow())) return;
    const id = m.onceResultId, note = typeof m.onceNote === "string" ? m.onceNote : null;
    macOnceResult(id, note);
    if (!note && typeof m.resumeSince === "number" && typeof m.onceExpected === "string") {
      if (pendingResume?.id !== id) pendingResume = { id, account: sleepAccount(m.account)!, since: m.resumeSince, expected: m.onceExpected, requested: false, until: Math.min(Date.now() + 20_000, typeof m.resumeUntil === "number" ? m.resumeUntil : Date.now()) };
      flushOnce();
    } else {
      if (note) set({ note });
      masterPost({ type: "sleep:onceSeen", id });
    }
    return;
  }
  if (typeof m.wakeId === "string") {
    const wake = macWakeEvent(m, st.since);
    if (wake) { pendingMacWake = { ...wake, id: m.wakeId, account: sleepAccount(m.account), durable: m.wakeDurable === true, failed: m.wakeRetryFailed === true }; flushMacWake(); }
    return;
  }
  // Older app's unacknowledged clock edits cannot be saved safely from the mirrored page.
  if (m.once && typeof m.once === "object") { set({ note: "Update Master to save alarm changes." }); return; }
  if (typeof m.idleMs === "number") { const f = idleWait; idleWait = null; f?.(m.idleMs); return; }   // V1.43: the Mac's idle time
  // V1.43: "Wake me up in" set on the Mac's clock (from the Mac's own moment, so both ring at the same minute).
  // V1.47: the Mac rang an alarm with Sleep mode off (its own screen, Stop closes it): no sleep to record or end.
  if (m.alarmOnly === true) { sleepLog(`alarm with Sleep mode off: ${m.running === true ? "ringing" : "over"}`); return; }
  if (typeof m.wakeIn === "number") { const f = Number(m.wakeFrom); void setWakeIn(m.wakeIn > 0 ? m.wakeIn : null, Number.isFinite(f) && Math.abs(f - Date.now()) < 60_000 ? f : Date.now()); return; }
  const running = m.running === true;
  const since = typeof m.since === "number" ? m.since : NaN;
  const pct = Number.isFinite(Number(m.pct)) && m.pct !== null ? Math.round(Number(m.pct)) : null;
  sleepLog(`shell says ${running ? "up" : "down"}${m.refused ? `, refused ${String(m.refused).slice(0, 20)}` : ""}${m.stopped ? `, stopped ${String(m.stopped).slice(0, 20)}` : ""}`);
  const patch: Partial<SleepState> = { here: running, asking: false, since: running && Number.isFinite(since) ? since : null, onBattery: m.onBattery === true, pct };
  if (m.refused) void lullRefused();
  if (m.refused === "battery") patch.note = "Plug in your Mac first. Sleep mode needs mains power below 20% battery.";
  else if (m.refused === "vault") patch.note = "Unlock Master before starting Sleep mode.";
  else if (m.refused === "protected") patch.note = "Sleep mode did not open: a protected app is in front.";
  else if (m.stopped === "battery") patch.note = "Sleep mode stopped at 20% battery so your Mac could sleep.";
  // V1.52: Sentry mode under Sleep mode reached its own battery stop: both ended and the Mac locked.
  else if (m.stopped === "sentryBattery") patch.note = "Sleep mode and Sentry mode stopped at your battery level, and your Mac locked.";
  // V1.52: "Set up the helper" on the sleep screen's restart warning: the sleep stays open, Security opens (views/Sentry.tsx).
  if (m.stopped === "security") window.setTimeout(() => window.dispatchEvent(new Event("ps-sentry-security")), 250);
  // Customise pressed on the Mac's clock (after Touch ID): the sleep stays open, Customise opens in the Tab list.
  if (m.stopped === "customise") patch.customising = true;
  // V1.47: the gear on the Mac's clock (after Touch ID): the sleep stays open, Sleep settings open in the Tab list.
  if (m.stopped === "settings") window.setTimeout(() => window.dispatchEvent(new Event("master-sleep-settings")), 250);
  const previousSince = st.since;
  const started = running && !st.here && patch.since != null;
  set(patch);
  if (started) void recordAsleep(patch.since!);
  // Wake up passed Touch ID (or the Mac password): the wake time comes with it.
  const wake = macWakeEvent(m, previousSince);
  if (wake) { pendingMacWake = { ...wake, id: null, account: null, durable: false, failed: false }; flushMacWake(); }
  if (pendingResume?.requested && (running || m.refused)) { masterPost({ type: "sleep:onceSeen", id: pendingResume.id }); pendingResume = null; }
}
function fromPhone(m: Record<string, unknown>) {
  if (m.type === "sleep:auth") { onceAuthAnswer(m.id, m.ok, m.none); return; }   // Master 1.65 Just tomorrow: the phone's unlock answer
  if (m.type === "sleep:once") { sleepLog("Just tomorrow set on the clock"); onceFromShell(m); return; }   // chosen on the phone's clock, unlock passed
  if (m.type === "sleep:state" && m.alarmOnly === true) {
    sleepLog(`alarm with Sleep mode off: ${m.running === true ? "ringing" : "over"}`);   // V1.47: nothing to record or end
  } else if (m.type === "sleep:settings") {
    // V1.47: the gear on the phone's clock (after its unlock): the sleep stays open, Sleep settings open here.
    sleepLog("shell Sleep settings");
    gosPost({ type: "sleep:settingsSeen" });
    set({ here: false, asking: false, since: null });
    window.setTimeout(() => window.dispatchEvent(new Event("master-sleep-settings")), 250);
  } else if (m.type === "sleep:state") {
    const running = m.running === true, since = Number(m.since);
    if (running !== st.here || m.refused) sleepLog(`shell says ${running ? "up" : "down"}${m.refused ? `, refused ${String(m.refused).slice(0, 20)}` : ""}`);
    const started = running && !st.here && Number.isFinite(since);
    set({ here: running, asking: false, since: running && Number.isFinite(since) ? since : null });
    if (started) void recordAsleep(since);
    if (m.refused === "exactAlarm") set({ note: "Allow Alarms and reminders for Master so alarms ring on time." });
  } else if (m.type === "sleep:breakAnswer" && typeof m.answer === "string" && Number.isFinite(Number(m.at))) {
    // The break's notification on the phone (it may come before the vault is open): kept until it is.
    sleepLog(`shell break answer: ${String(m.answer).slice(0, 10)}`);
    pendingBreak = { answer: String(m.answer), at: Number(m.at) };
    flushBreak();
  } else if (m.type === "sleep:wakeIn" && Number.isFinite(Number(m.mins))) {
    // V1.43: "Wake me up in" set on the phone's clock (the phone already armed it): kept until the vault is open.
    sleepLog("shell Wake me up in");
    pendingWakeIn = { mins: Number(m.mins), at: Number.isFinite(Number(m.at)) ? Number(m.at) : Date.now() };
    flushWakeIn();
  } else if (m.type === "sleep:customise") {
    // Customise pressed on the phone's clock (after its unlock): the sleep stays open, Customise opens here.
    sleepLog("shell Customise");
    gosPost({ type: "sleep:customiseSeen" });
    set({ here: false, asking: false, since: null, customising: true });
  } else if (m.type === "sleep:woke" && Number.isFinite(Number(m.at))) {
    sleepLog(`shell Wake up${vaultStore.get().status === "unlocked" ? "" : ", waits for the vault"}`);
    pendingWoke = Number(m.at);
    flushWoke();
  }
}
let pendingBreak: { answer: string; at: number } | null = null;
function flushBreak() {
  if (pendingBreak == null || vaultStore.get().status !== "unlocked") return;
  const { answer, at } = pendingBreak;
  pendingBreak = null;
  gosPost({ type: "sleep:breakSeen" });
  const o = openSleep();
  if (!o?.brk || o.woke) return;
  set({ breakAsk: 0, breakHidden: 0 });
  // "back": the phone already put the clock up again; the break is over and kept.
  if (answer === "back") void savePrefs({ sleepOpen: resumeOpen(o, at) }).catch(() => {});
  else if (answer === "more") void savePrefs({ sleepOpen: moreOpen(o, at) }).catch(() => {});
  else if (answer === "up") void finishSleep(upOpen(o, at));
  else if (answer === "timeout") void finishSleep(timeoutOpen(o, at, Date.now()));
}
let pendingWakeIn: { mins: number; at: number } | null = null;
function flushWakeIn() {
  if (pendingWakeIn == null || vaultStore.get().status !== "unlocked") return;
  const { mins, at } = pendingWakeIn;
  pendingWakeIn = null;
  gosPost({ type: "sleep:wakeInSeen" });
  void setWakeIn(mins > 0 ? mins : null, at);
}
// The phone's Wake up may arrive before the vault is open (the fingerprint comes first): kept until it is.
let pendingWoke: number | null = null;
let pendingMacWake: { at: number; since: number | null; id: string | null; account: string | null; durable: boolean; failed: boolean } | null = null;
let displayedWakeId: string | null = null;
function flushMacWake() {
  if (!pendingMacWake || vaultStore.get().status !== "unlocked") return;
  const { at, since, id, account, durable, failed } = pendingMacWake;
  if (id && !masterSleepAccountNow()) return;
  pendingMacWake = null;
  if (id && !sameSleepAccount(account, masterSleepAccountNow())) return;
  const o = openSleep();
  // Native keeps the wake in memory across WebKit reconstruction until the MAIN writer has durably saved it.
  const answered = o && ((since != null && Date.parse(o.at) !== since) || !!o.woke || !!o.brk);
  if (failed && !answered) set({ note: "Wake time is not saved yet. Master kept it to retry on the next refresh." });
  if (!st.here && !answered && (!id || displayedWakeId !== id)) { displayedWakeId = id; void wokeUp(at, since, !id); }
  if (id && durable) masterPost({ type: "sleep:wakeSeen", id });
}
let pendingResume: { id: string; account: string; since: number; expected: string; requested: boolean; until: number } | null = null;
function flushOnce() {
  const r = pendingResume;
  if (!r || vaultStore.get().status !== "unlocked") return;
  if (!sameSleepAccount(r.account, masterSleepAccountNow())) { pendingResume = null; return; }
  const seen = () => { masterPost({ type: "sleep:onceSeen", id: r.id }); if (pendingResume === r) pendingResume = null; };
  if (Date.now() >= r.until && !r.requested) { set({ note: "Alarm changed. Open Sleep again when ready." }); seen(); return; }
  if (st.here && st.since === r.since) { seen(); return; }
  const o = openSleep();
  if (!live(o) || Date.parse(o!.at) !== r.since || o!.paused || o!.brk) { seen(); return; }
  // Main's actual save acknowledgement may beat the debounced snapshot by a few milliseconds.
  if (JSON.stringify(sleepModeOf(settingsData(vaultStore.get())).once) !== r.expected) {
    if (Date.now() >= r.until) { set({ note: "Alarm changed, but the clock could not confirm the new settings. Open Sleep again." }); seen(); masterPost({ type: "sleep:show" }); }
    else window.setTimeout(flushOnce, 250);
    return;
  }
  if (!r.requested) { r.requested = true; void goToSleep(); }
  else if (Date.now() >= r.until) { seen(); masterPost({ type: "sleep:show" }); }
  window.setTimeout(flushOnce, 500);
}
function flushWoke() {
  if (pendingWoke == null || vaultStore.get().status !== "unlocked") return;
  const at = pendingWoke;
  pendingWoke = null;
  gosPost({ type: "sleep:wokeSaved" });
  void wokeUp(at);
}

function endIfWokeElsewhere() {
  if (!wokeElsewhere(openSleep(), st.here, st.since)) return;
  sleepLog("woke on another device, closing here");
  set({ here: false, asking: false, since: null });
  releaseWakeLock();
  if (WHERE !== "web") (WHERE === "mac" ? masterPost : gosPost)({ type: "sleep:stop" });
}

// ---------- keeping the shell's plan fresh (tasks, squad, settings) while it is up ----------
let lastPlan = "";
let planTimer = 0;
function refreshPlan() {
  if (!st.here || st.since == null || WHERE === "web") return;
  window.clearTimeout(planTimer);
  planTimer = window.setTimeout(() => {
    if (!st.here || st.since == null) return;
    const plan = currentPlan(st.since);
    const json = JSON.stringify(plan);
    if (json === lastPlan) return;
    lastPlan = json;
    (WHERE === "mac" ? masterPost : gosPost)({ type: "sleep:plan", plan });
  }, 1500);
}

// ---------- web: the screen wake lock ----------
type Sentinel = { released: boolean; release(): Promise<void>; addEventListener(t: "release", f: () => void): void };
let lock: Sentinel | null = null;
async function holdWakeLock() {
  const wl = (navigator as Navigator & { wakeLock?: { request(t: "screen"): Promise<Sentinel> } }).wakeLock;
  if (!wl) { set({ wakeLock: "none" }); return; }
  try {
    lock = await wl.request("screen");
    set({ wakeLock: "on" });
    lock.addEventListener("release", () => { if (st.here) set({ wakeLock: "off" }); });
  } catch { set({ wakeLock: "off" }); }
}
function releaseWakeLock() { const l = lock; lock = null; if (l && !l.released) void l.release().catch(() => {}); if (st.wakeLock !== "none") set({ wakeLock: "off" }); }

let started = false;
/** Master 1.68 (core/sleepmode.ts unsavedLog): a woken sleep nobody saved or discarded is logged by itself. */
let logging = false;
/** `origin` (Gate 2 round 3, Astra 2): the unlock the caller started in; by default the one open now. */
async function logUnsaved(force = false, origin?: Origin) {
  if (logging) return;
  const o = openSleep();
  if (!o?.woke) return;
  const day = propose(o, Date.parse(o.woke))?.log?.day;
  const log = unsavedLog(o, Date.now(), day ? sleepNow().days.get(day) : null, force);
  if (!log && !(force && o.woke)) return;
  const g = origin ?? originNow();
  if (!g?.current()) return;
  logging = true;
  try {
    if (log) await saveSleepIn(g, log);
    await savePrefs({ sleepOpen: null }, undefined, g.current);
    if (st.woke && g.current()) set({ woke: null });
    sleepLog(log ? "an unanswered sleep was logged by itself" : "an unanswered sleep could not be logged (a hand typed one stays)");
  } catch (e) { sleepLog(`unanswered sleep not logged (${errText(e)})`); }
  finally { logging = false; }
}
export function startSleepEngine() {
  if (started) return;
  if (WHERE === "mac" && !masterInOverlay()) return;   // Master: only the Tab list page runs it (the main page never draws the button)
  started = true;
  if (WHERE === "mac") {
    (window as Window & { __psSleep?: (m: MacState) => void }).__psSleep = (m) => { if (m && typeof m === "object") fromMac(m); };
    masterPost({ type: "sleep:get" });
  }
  if (WHERE === "phone") { onShell((m) => { if (!lateStart(m)) fromPhone(m); }); gosPost({ type: "sleep:get" }); }
  if (WHERE === "web") {
    // The browser drops the wake lock when the page is hidden; it is asked for again when it comes back.
    document.addEventListener("visibilitychange", () => { if (st.here && document.visibilityState === "visible" && (!lock || lock.released)) void holdWakeLock(); });
  }
  vaultStore.subscribe(() => { if (pendingLull && !pendingLull.g.current()) pendingLull = null; resetOtherAccount(); if (deferredOnceResult && masterSleepAccountNow()) { const m = deferredOnceResult; deferredOnceResult = null; fromMac(m); } refreshPlan(); flushWoke(); flushMacWake(); flushOnce(); flushBreak(); flushWakeIn(); endIfWokeElsewhere(); sendAlarms(); void logUnsaved(); });
  lpInterval("alarms", sendAlarms, 30_000);   // Master 1.65: Sleep mode alarms ring in Low power mode while Keep reminders ringing is on
  sendAlarms();
  // V1.43 breaks: checked every 10 seconds; a browser also notes the last touch or key (the last moment of activity).
  lpInterval("alarms", breakTick, 10_000);
  if (WHERE === "web") for (const t of ["pointerdown", "keydown", "mousemove", "touchstart"]) window.addEventListener(t, () => { pageActive = Date.now(); }, { passive: true, capture: true });
  onSleepSquad(refreshPlan);
  if (WHERE === "mac") onMasterSettings(refreshPlan);   // V1.52: the restart helper's state feeds the AI Sentry mode button's check
}
// ---------- V1.47 alarms ring even when Sleep mode is off (the developer's friend: "Have the alarm play even if I don't turn on
// Sleep mode ... ringing no matter what should be the default") ----------
// The Mac and the phone get the next alarms (a plan made from now, alarmOnly) and ring them with their own screen and
// sound whenever Sleep mode is not up; a new plan goes whenever the alarms, their sounds or the day's file change.
// Off ("Alarms ring even when Sleep mode is off" switched off, the Sleep button hidden, or no alarm on): plan null.
let lastAlarms = "";
function sendAlarms() {
  if (WHERE === "web" || !started) return;
  const s = vaultStore.get();
  if (s.status !== "unlocked") return;
  const prefs = sleepModeOf(settingsData(s));
  const now = Date.now();
  const on = prefs.show && prefs.ringAlways && prefs.alarms.some((a) => a.on);
  const plan = on ? buildPlan({ since: now, tz: localTz(), prefs, tasks: [], squad: null, masterBase: sleepMasterBase(), now, alarmOnly: true, onceOn: onceOn() }) : null;
  if (WHERE !== "mac" && prefs.once) clearSpentOnce(now);   // Master 1.65: a Just tomorrow whose morning is over clears itself
  const key = plan ? JSON.stringify({ rings: plan.rings, list: plan.list, styles: plan.styles, look: plan.look, lock: plan.lock }) : "off";
  if (key === lastAlarms) return;
  lastAlarms = key;
  (WHERE === "mac" ? masterPost : gosPost)({ type: "sleep:alarms", plan });
  sleepLog(plan ? `alarms ring with Sleep mode off (${plan.rings.length})` : "alarms ring only in Sleep mode");
}
/** For the screens: clear the one time note. */
export function clearSleepNote() { if (st.note) set({ note: null }); }
