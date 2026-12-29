// Master 1.88 Lullaby, the page's flow (rules, words and shapes: core/lullaby.ts; contract: ps-handover-notes/v188/contract.md).
// - Sleep pressed (SleepRow, the Mac top menu, the phone and iOS hamburger): the chooser. On a Mac the island draws it
//   ({type:"lull:open", card}); the website, the iOS web app and the phone's web layer draw their own centred card
//   (views/Lullaby.tsx) from the same card.
// - Confirmed (the island's islandAction "lull" go|<json>, or this page's card): the open sleep gets its Lull
//   (sleepmode/engine.ts lullBegin). Night light also starts the existing full screen with the wake time as its timer (D6).
// - While it is open: {type:"lull:apply"} to the Mac and the phone, on every change, on page start (only once the open
//   sleep is really known) and each minute; the page's own alerts go quiet (core/lullhush.ts, sleepmode/hush.ts).
// - It ends with Wake up (any of the buttons) or, quiet, at the wake time by itself (D5): the Sleep log path as before,
//   then "You slept for X" (Mac: {type:"lull:woke", card} to the island; elsewhere views/Lullaby.tsx).
// Nothing here starts by itself (D12): the chooser only opens on a press; the wake time only ends a sleep someone started.
import { useSyncExternalStore } from "react";
import { vaultStore } from "../core/vault";
import { remindRec, settingsData } from "../core/select";
import { saveSettings } from "../core/actions";
import { homeTz } from "../core/tz";
import { sentryOf } from "../core/sentry";
import { sleepModeOf } from "../core/sleepmode";
import { actionInSession, applyKnown, applyMsg, cardId, lastFromSettings, lastOf, lastPatch, lullAlertsUntil, lullCard, lullOpen, lullOpenMsg, lullOriginSid, lullSessionMsg, lullWokeMsg, makeLull, quietDue, readAction, timerMins, wokeCard,
  type LullCard, type LullFrom, type LullGo, type LullLast, type LullPick, type WakeCard } from "../core/lullaby";
import { bedSessionFor, type BedSession } from "../core/bedcheck";
import { propose } from "../core/sleepmode";
import { WAKE_IN_MAX, WAKE_IN_MIN, type SleepTimer } from "../core/sleepwake";
import { fitnessNow } from "../fitness/store";
import { fitLane } from "../fitness/lane";
import { sleepNow } from "../fitness/sleep-store";
import type { OpenSleep } from "../core/fitness";
import { WHERE, currentPlan, goToSleep, lullBegin, lullEnd, onLullWoke, openSleep, phoneStartBusy, sleepLog, sleepMasterBase, wokeUp } from "./engine";
import { masterLullSidNow, masterPost } from "../master";
import { meetingEventsFor } from "../meetingreminders";
import { lpInterval } from "../core/lowpower.ts";
import "./hush";
import { heldDone, pushFollow } from "./pushhold";
import { supabasePushDb } from "./pushhold-db";
import { DEVICE_TZ } from "../core/tz";

const localTz = () => { try { return Intl.DateTimeFormat().resolvedOptions().timeZone || homeTz(); } catch { return homeTz(); } };
// Never read an imported binding at load: master.ts, island.ts and engine.ts import each other and this file, so WHERE may
// not be set yet while this module loads (found by the frame captures: a ReferenceError that left the page blank).

// ---------- the page's own cards (website, iOS web app, phone web layer) ----------
export interface LullUi {
  card: LullCard | null;          // the chooser is open
  origin: { x: number; y: number; w: number; h: number } | null;   // where it grows out of (the button, or the phone's island)
  woke: WakeCard | null;          // "You slept for X"
  wokeOrigin: { x: number; y: number; w: number; h: number } | null;
}
let ui: LullUi = { card: null, origin: null, woke: null, wokeOrigin: null };
const subs = new Set<() => void>();
function set(p: Partial<LullUi>) { ui = { ...ui, ...p }; subs.forEach((f) => f()); }
export function useLullaby(): LullUi { return useSyncExternalStore((f) => { subs.add(f); return () => { subs.delete(f); }; }, () => ui); }
export const lullUi = () => ui;
type Rect = { x: number; y: number; w: number; h: number };

// ---------- Gate 2 (Astra 4): the cards belong to one unlock of one owner (core/lullaby.ts lullSessionMsg) ----------
let ses: BedSession | null = null;
/** The session this page's own chooser was opened in (website, iOS, phone). */
let cardSid: string | null = null;
let sesSent = "";
const mint = () => { const b = new Uint8Array(9); crypto.getRandomValues(b); return Array.from(b, (x) => x.toString(16).padStart(2, "0")).join(""); };
/** At every vault change: a lock, a client, a sign out or another owner ends the session; this page's own cards go at once,
 *  and the Mac's main page tells the island (which drops its chooser and wake card, shown or waiting). Never lull:apply. */
function sessionTick() {
  const was = ses?.sid ?? null;
  ses = bedSessionFor(ses, ownerNow(), mint);
  if ((ses?.sid ?? null) !== was) {
    cardSid = null;
    if (ui.card || ui.woke) { sleepLog("cards closed: the vault locked or changed owner"); set({ card: null, woke: null }); }
  }
  if (WHERE !== "mac" || !applyPost) return;
  const m = lullSessionMsg(ses ? { who: ses.who, sid: ses.sid } : null), j = JSON.stringify(m);
  if (j !== sesSent) { sesSent = j; applyPost(m); }
}
/** Gate 2 round 2 (Astra 5): the unlock a Mac card's contents come from, read in the same moment as the card is built.
 *  The main page (it holds the vault): its own session. The Tab list (a mirror, maybe a moment behind): the main page's
 *  session named in the same mirror state its meetings, settings and nights came from (master.ts lullSid). Null: no card. */
function originSid(): string | null {
  if (applyPost) { sessionTick(); return ses?.sid ?? null; }
  return masterLullSidNow();
}
/** Gate 2 round 3 (Astra 2): the unlock this page works in now, for sleep work that waits (sleepmode/engine.ts originNow).
 *  The Mac's Tab list: the main page's session named in its mirror. Every page that holds the vault (the Mac's main page,
 *  the phone, the website, iOS): its own owner session. Null: no unlocked owner. */
export function lullUnlockSid(): string | null {
  if (WHERE === "mac" && !applyPost) return masterLullSidNow();
  sessionTick(); return ses?.sid ?? null;
}
/** Gate 2 round 3 (Astra 2): a Fitness write the Tab list sent the main page (master.ts fitOp) names the unlock it was made in
 *  (the session in the Tab list's mirror); the main page saves it only while that is still its own session. No session on
 *  either side (no unlocked owner) matches only no session. */
export function fitOpInUnlock(sid: unknown): boolean {
  return (lullOriginSid(sid) ?? null) === (lullSidNow() ?? null);
}
// Gate 2 round 3 (Astra 2): the Fitness write lane (fitness/store.ts) drops a write whose unlock ended before its turn.
// Only the functions are handed over here; they read WHERE and the vault when a write is queued, never at load.
fitLane.session = () => lullUnlockSid();
fitLane.log = (text) => sleepLog(text);
/** The main page's session for its mirror state (master.ts), so the Tab list can name it on the cards it builds. */
export function lullSidNow(): string | null { sessionTick(); return ses?.sid ?? null; }
/** lull:close for the island, naming this session. */
const closeMsg = () => (ses ? { type: "lull:close", sid: ses.sid } : { type: "lull:close", drop: true });
const rectOf = (el?: Element | null): Rect | null => { if (!el) return null; const r = el.getBoundingClientRect(); return { x: r.left, y: r.top, w: r.width, h: r.height }; };

// ---------- the last pick: in the owner's settings record (core/lullaby.ts LAST_FIELD, kept by a 1.87 save) ----------
// Gate 2 (Astra 10): no copy on this device any more. The old one ("ps.lull.last") was one key for every account on the
// browser; it is removed, never read.
const OLD_LAST_KEY = "ps.lull.last";
const ownerNow = () => { const s = vaultStore.get(); return s.status === "unlocked" && s.role === "owner" && s.userId ? s.userId : null; };
function lastNow(): LullLast | undefined {
  return lastFromSettings(settingsData(vaultStore.get()));
}
function keepLast(p: LullPick) {
  const last = lastOf(p);
  try { localStorage.removeItem(OLD_LAST_KEY); } catch { /* private window */ }
  const who = ownerNow();
  if (!who) return;
  // Only lullLast changes (and an old sleepMode.last moves out of the Sleep mode record); the rest stays as stored.
  void saveSettings((cur) => lastPatch(cur, last) as never, who).catch(() => {});
}

// ---------- open: the chooser ----------
/** Is a Lullaby sleep open now (any device)? The buttons then say Wake up. */
export const lullNow = (now = Date.now()) => lullOpen(openSleep(), now);
/** The card for the chooser, from this device's settings, look and calendar. */
export function buildCard(now = Date.now()): LullCard {
  const s = vaultStore.get(), st = settingsData(s);
  const prefs = sleepModeOf(st);
  return lullCard({ id: cardId(now, Math.random()), look: prefs.look, masterBase: sleepMasterBase(), last: lastNow(), events: meetingEventsFor(s, WHERE), st, now, tz: localTz() });
}
/** Sleep (or Wake up) pressed on any of the buttons. `el`: the button, so the card grows out of it. */
export function sleepPressed(el?: Element | null) {
  // Gate 2 r10 (Astra 3): while the phone is asked for its screen, Sleep does nothing, as 1.87's goToSleep returns then.
  // Gate 2 r11 (Astra 1): nor until any start accepted on the phone (quiet, Night light, classic) has been written.
  if (phoneStartBusy()) { sleepLog("Sleep pressed while a start on the phone is not saved yet: nothing changes"); return; }
  const now = Date.now();
  if (lullNow(now)) { void lullWake(el); return; }
  const o = openSleep();
  // A classic Sleep mode sleep already open (another device, a break): as in 1.87, Sleep joins it (its clock comes up here).
  if (o && !o.woke && now - Date.parse(o.at) < 20 * 3600_000) { sleepLog("Sleep pressed during a classic sleep: joins it"); void goToSleep(); return; }
  const card = buildCard(now);
  sleepLog(`chooser opens (${WHERE}, ${card.meetings.length} meetings ahead)`);
  if (WHERE === "mac") {
    const sid = originSid();
    if (!sid) { sleepLog("chooser not opened: no unlocked owner"); return; }
    masterPost(lullOpenMsg(card, sid)); return;
  }
  sessionTick();
  if (!ses) return;   // no owner in the vault: no chooser
  cardSid = ses.sid;
  set({ card, origin: WHERE === "phone" ? phoneIslandRect() ?? rectOf(el) : rectOf(el) });
}
/** The phone's island, where there is one (the card grows out of it). */
function phoneIslandRect(): Rect | null {
  if (WHERE !== "phone") return null;
  return rectOf(document.querySelector(".gos-isl:not(.out)"));   // gos/PhoneIsland.tsx
}
/** This page's card: Escape or Cancel (it bounces back where it came from; views/Lullaby.tsx animates it). */
export function closeChooser() { cardSid = null; if (ui.card) { sleepLog("chooser cancelled"); set({ card: null }); } }

// ---------- go ----------
/** Sleep confirmed (the island or this page's card). */
export async function lullGo(go: LullGo, pick: LullPick | null, by: LullFrom = WHERE) {
  const now = Date.now();
  // This page's own chooser: only while it is still the one opened in this unlock of this owner (Gate 2, Astra 4).
  const mine = by === "mac" || (!!ui.card && !!cardSid && cardSid === ses?.sid && ses?.who === ownerNow());
  cardSid = null;
  if (ui.card) set({ card: null });
  if (!mine) { sleepLog("chooser answer from before a lock or another account: nothing changes"); return; }
  // Gate 2 r10 (Astra 3), r11 (Astra 1): nor a confirmation while another start on the phone is not saved yet.
  if (phoneStartBusy()) { sleepLog("chooser answer while a start on the phone is not saved yet: nothing changes"); return; }
  if (pick) keepLast(pick);
  const lull = makeLull(go, by);
  const style = sleepModeOf(settingsData(vaultStore.get())).wake.timer;
  // D6: Night light's wake time is the sleep's "Wake me up in" timer, rung by the full screen with its wake style.
  const timer: SleepTimer | null = lull.mode === "night"
    ? { at: new Date(go.until).toISOString(), mins: Math.max(WAKE_IN_MIN, Math.min(WAKE_IN_MAX, timerMins(go.until, now))), style } : null;
  // Gate 2 r9 (coordinator): Night light on the phone keeps 1.87's order. Nothing is written before the phone answers: the
  // Lull and timer wait for that ask (engine.ts pendingLull) and go in with "went to sleep" once its screen is really up.
  if (WHERE === "phone" && lull.mode === "night") { await goToSleep({ night: { lull, timer } }); return; }
  // Gate 2 round 3 (Astra 2): false when the vault locked or opened for someone else while last night was being saved.
  if (!(await lullBegin(lull, timer, now))) return;
  sendApply(true);
  if (WHERE === "mac") masterPost(closeMsg());
  if (lull.mode !== "night") return;
  // The existing full screen with the timer. The island's answer lands in the Mac's main page, which has no sleep screen
  // state of its own (the Tab list's engine hears the screen come up and keeps the sleep): it asks the Mac directly.
  const o = openSleep();
  if (WHERE === "mac") { if (o) masterPost({ type: "sleep:start", plan: currentPlan(Date.parse(o.at)) }); }
  else await goToSleep();
}
/** The island's answer ({type:"islandAction", action:"lull", id}). */
export function lullIslandAction(id: unknown) {
  const a = readAction(id, Date.now());
  if (!a) { sleepLog("chooser: an answer it could not read"); return; }
  if (a.act === "cancel") { sleepLog("chooser cancelled on the island"); return; }
  // Gate 2 (Astra 4): Set up and Sleep now count only from a chooser opened in this unlock of this owner.
  sessionTick();
  const sid = a.act === "setup" ? a.sid : a.go.sid;
  if (!actionInSession(sid, ses ? { who: ses.who, sid: ses.sid } : null) || ses?.who !== ownerNow()) { sleepLog(`chooser: ${a.act} from another session, nothing changes`); return; }
  if (a.act === "setup") { sleepLog("chooser: Set up the helper"); window.setTimeout(() => window.dispatchEvent(new Event("ps-sentry-security")), 250); return; }
  const g = a.go;
  void lullGo(g, { mode: g.mode, how: g.how ?? "until", mins: g.mins ?? 480, at: hhmm(g.until), ai: g.ai }, "mac");
}
const hhmm = (ms: number) => { const d = new Date(ms); return `${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}`; };
/** The island's wake card said it showed or closed. */
export function lullWokeAction(id: unknown) {
  const v = typeof id === "string" ? id.slice(0, 80) : "";
  if (/^(shown|closed)\|/.test(v)) sleepLog(`wake card ${v.split("|")[0]}`);
}
/** The Mac's status line (for the log only; the page never needs it to work). */
export function lullStatusMessage(m: Record<string, unknown>): boolean {
  if (m.type !== "lullStatus") return false;
  const r = typeof m.restart === "string" ? m.restart.slice(0, 12) : "?";
  sleepLog(`Mac: ${m.muted === true ? "muted" : "not muted"}, restart ${r}${m.sentry === true ? ", Sentry ready" : ""}`);
  return true;
}

// ---------- waking ----------
/** Wake up on any of the buttons while a Lullaby sleep is open. Quiet: it ends now. Night light: as the Night light
 *  screen's own Wake up (Touch ID on the Mac when its screen is up there; "Up or a break" after). */
export async function lullWake(el?: Element | null) {
  const o = openSleep();
  const l = lullOpen(o, Date.now());
  if (!l) return;
  wokeOrigin = rectOf(el);
  if (l.mode === "night") { await wokeUp(); return; }
  await lullEnd(Date.now());
}
let wokeOrigin: Rect | null = null;
const shownKey = "ps.lull.woke";
/** D11: "You slept for X" for a Lullaby sleep that just ended here. `origin`: the unlock the sleep ended in (engine.ts
 *  finishSleep, read before any wait); the card names that unlock and shows only while it is still the open one. */
function onWoke(o: OpenSleep, origin?: string) {
  const woke = Date.parse(o.woke ?? "");
  if (!Number.isFinite(woke)) return;
  sessionTick();
  if (!ses) return;   // Gate 2 (Astra 4): no owner in the vault, no card with the sleep log on it
  // Gate 2 round 3 (Astra 2): never the session open now in place of the one the sleep ended in.
  const sid = origin ?? (WHERE === "mac" ? originSid() : ses.sid);
  if (!sid || lullUnlockSid() !== sid) { sleepLog("wake card dropped: the vault locked or changed owner"); return; }
  try { if (localStorage.getItem(shownKey) === o.at) return; localStorage.setItem(shownKey, o.at); } catch { /* shown anyway */ }
  const p = propose(o, woke);
  const mins = p?.mins ?? Math.round((woke - Date.parse(o.at)) / 60_000);
  const logs = [...sleepNow().days.values()];
  if (p?.log && !sleepNow().days.has(p.log.day)) logs.push(p.log);   // the card counts this sleep even before its Save
  const card = wokeCard({ id: `w${woke.toString(36)}`, mins, woke, tz: o.tz || localTz(), logs, target: fitnessNow().prefs.sleepTarget ?? 420 });
  sleepLog("wake card");
  if (WHERE === "mac") masterPost(lullWokeMsg(card, sid));
  else set({ woke: card, wokeOrigin });
  wokeOrigin = null;
}
export function closeWoke() { if (ui.woke) set({ woke: null }); }
/** Dev server only (src/dev/lullaby-fake.ts): the cards with fictional data, for the frame captures. */
export function devShow(p: Partial<LullUi>) { if (import.meta.env.DEV) set(p); }

// ---------- lull:apply (Mac main page and the phone) ----------
let lastApply = "";
let lastSent = 0;
let applyPost: ((m: object) => void) | null = null;
/** Send lull:apply when it changed, or each minute while a sleep is open. Never before the open sleep is known. */
export function sendApply(force = false) {
  if (!applyPost) return;
  const s = vaultStore.get();
  if (!applyKnown(s)) return;
  const now = Date.now();
  const msg = applyMsg(fitnessNow().prefs.sleepOpen, now, WHERE === "mac" ? sentryOf(settingsData(s)) : null);
  const json = JSON.stringify(msg);
  if (!force && json === lastApply && !(msg.lull && now - lastSent >= 59_000)) return;
  const opened = !!msg.lull && !JSON.parse(lastApply || "{}").lull;
  lastApply = json; lastSent = now;
  applyPost(msg);
  if (opened && WHERE === "mac") applyPost(closeMsg());   // the sleep started elsewhere: the island's chooser closes
}
/** D5: a quiet sleep's wake time has come: it ends by itself (on the Mac at once; a phone or browser when it is looked at,
 *  so the card shows on the screen in front of the person). */
function tickQuiet() {
  const s = vaultStore.get();
  if (!applyKnown(s) || (WHERE === "mac" && !applyPost)) return;   // on a Mac only the main page ends it (the Tab list mirrors)
  const o = openSleep();
  if (!quietDue(o, Date.now())) return;
  if (WHERE !== "mac" && typeof document !== "undefined" && document.visibilityState !== "visible") return;
  const until = Date.parse(o!.lull!.until);
  void lullEnd(Math.min(Date.now(), until));
}

let started = false;
/** Once per page that may talk to a shell or end a sleep: the Mac's main page (post: masterPost), the phone (gosPost), the
 *  website and iOS (post: null, only the wake time and the card). */
export function startLullaby(post: ((m: object) => void) | null) {
  if (post) applyPost = post;
  if (started) { sesSent = ""; sessionTick(); sendApply(true); return; }
  started = true;
  onLullWoke(onWoke);
  let quietWas = false;
  // Gate 2 r2 (Astra 8): the pushes follow until the server has confirmed it, for the owner open now (sleepmode/pushhold.ts
  // pushFollow): a failed hold or put back is tried again (each half minute, on reconnect), a page opening after a sleep
  // puts back what it held, and a held push for a reminder answered Done since is dropped, never put back.
  const pushes = pushFollow(supabasePushDb, { done: (r) => heldDone(remindRec(vaultStore.get()), r, DEVICE_TZ), live: (who) => ownerNow() === who });
  const quietCheck = () => {   // the iPhone's reminder pushes follow a sleep's start and end (src/remweb.ts, sleepmode/pushhold.ts)
    const s = vaultStore.get();
    if (!applyKnown(s)) return;   // never on an open sleep not yet read
    const now = Date.now(), until = lullAlertsUntil(openSleep(), now);
    const q = until > 0;
    if (q !== quietWas) {
      quietWas = q;
      if (WHERE === "web") void import("../remweb").then((m) => m.resyncPush()).catch(() => {});
    }
    // Gate 2 (Astra 8): every registered iPhone's queued pushes, also with its web app closed. On a Mac only the main page.
    if (!s.local && (WHERE !== "mac" || applyPost)) {
      void pushes.step(ownerNow(), until, now)
        .then((r) => { if (r && (r.held || r.released || r.dropped)) sleepLog(`reminder pushes: ${r.held} held, ${r.released} back, ${r.dropped} dropped`); }).catch(() => {});
    }
  };
  vaultStore.subscribe(() => { sessionTick(); sendApply(); tickQuiet(); quietCheck(); });
  sessionTick();
  lpInterval("alarms", () => { sendApply(); tickQuiet(); quietCheck(); }, 30_000);
  if (typeof document !== "undefined") document.addEventListener("visibilitychange", () => { if (document.visibilityState === "visible") tickQuiet(); });
  if (typeof window !== "undefined") window.addEventListener("online", quietCheck);   // a hold or put back that did not get through goes now
  sendApply(true);
}
/** For the phone: the shell restarted and asks again. */
export function resendApply() { lastApply = ""; sendApply(true); }
