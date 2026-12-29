// The day countdown at work (Master 1.70; the rules are core/daycount.ts). Two halves:
//  - dayView(): what any page draws (the Tab list countdown, the Priority 1 timers, the island part, the in-page card). Worked
//    out from the vault and the clock, never saved.
//  - startDayCount(): runs once in the page that holds the vault, and only there:
//      Mac Master: the card that comes out of the island ({type:"dayCard"}, ps-mac DayCountdown.swift): "End day now?" or
//              "You have 4h 12m left". Its answers come back as islandAction dayEnd and dayRem (src/island.ts).
//      Phone:  the plan ({type:"dayPlan"}: times and keys only) for the shell, which notifies by itself while Master is closed
//              (ps-gos DayEnd.kt). Its answers come back as {type:"dayAct"} (gos/bridge.ts).
//      Website and the phone's page: the card is drawn inside the page (views/DayCountdown.tsx DayCardHost).
//    Every answer is saved in the vault (settings.cdAns), so the card goes on every device.
// Nothing here reads or sends anything about 1Password or Signal.
import { vaultStore, type Snapshot } from "./core/vault";
import { settingsData } from "./core/select";
import { saveSettings, saveSettingsTap } from "./core/actions";
import type { TapResult } from "./core/phonetaps";
import { countdownYes, dropGate, eodBusy, eodGate, EOD_WORDS, type EodResult } from "./endday";
import { needsCheck } from "./core/rules";
import { myRules } from "./rulegate";
import { feature } from "./core/features";
import { isRedAccount } from "./core/account";
import { DEVICE_TZ } from "./core/tz";
import { overdueZone } from "./core/overdue";
import { nextResetAt, resetAtOf, resetMinOf } from "./core/resetday";
import { dndMutes } from "./core/dnd";
import { sleepState } from "./sleepmode/engine";
import { bedSessionFor, bedSnooze } from "./core/bedcheck";
import { bedResend, bedTick, mint } from "./bedcheck";
import type { Doc, Todo } from "./core/model";
import {
  CD_FEATURE, SNOOZE_PICK, WORDS, answer, answeredYes, cdEffective, cdNow, cdZone, cleanAns, cleanCd, dayCardDone, dayCardLive, dayCardUsed, dayEndAction, macDayCard, nextRemind,
  p1Deadline, remAck, remindDue, snoozeMinsOk, type CdAns, type CdNow, type CdPrefs, type DaySession,
} from "./core/daycount";

type Post = (m: object) => void;
type Where = "mac" | "phone" | "web";
const SINCE_STORE = "ps-cd-since";

let memSince = 0;
/** When this device first ran the countdown (ms). An end of day before that never asks. */
function since(now: number): number {
  try {
    const v = Number(localStorage.getItem(SINCE_STORE));
    if (Number.isFinite(v) && v > 0) return v;
    localStorage.setItem(SINCE_STORE, String(now));
  } catch { /* storage blocked: this run's memory */ }
  if (!memSince) memSince = now;
  return memSince;
}

export interface DayView {
  /** The feature and the switch are on, and the vault is open for its owner. */
  on: boolean;
  /** The prefs the clock runs on: when the day end follows the reset time, "every day at" the reset time (cdEffective). */
  prefs: CdPrefs;
  /** Master 1.72: the day end follows Settings "Reset automatically at" (Day ends: Same as reset time). */
  followsReset: boolean;
  tz: string;
  st: CdNow;
  ans: CdAns;
  /** The reminder due now (its time, ms), or null. Held under Do Not Disturb and Sleep mode. */
  rem: number | null;
  /** "12:00": the end of day the countdown runs to, in its zone. */
  endHm: string;
}

/** Is the countdown on for this vault? */
export function dayOn(s: Snapshot): boolean {
  return s.status === "unlocked" && s.role === "owner" && feature(CD_FEATURE) && cleanCd(settingsData(s).countdown).on;
}
export function dayPrefs(s: Snapshot): CdPrefs { return cleanCd(settingsData(s).countdown, isRedAccount(s)); }
/** The zone the day ends in for this vault: the countdown's own pick, else the reset's zone when following the reset time
 *  (Settings, Your time zone, the same zone the automatic Reset uses), else the 1.70 rule (the developer Dubai, else this device). */
export function dayZone(s: Snapshot, p: CdPrefs = dayPrefs(s)): string {
  return cdZone(p, isRedAccount(s), DEVICE_TZ, overdueZone(settingsData(s).tmHomeTz));
}

const hmFmt = new Map<string, Intl.DateTimeFormat>();
function hmIn(ts: number, tz: string): string {
  let f = hmFmt.get(tz);
  if (!f) { try { f = new Intl.DateTimeFormat("en-GB", { timeZone: tz, hour: "2-digit", minute: "2-digit", hourCycle: "h23" }); } catch { f = new Intl.DateTimeFormat("en-GB", { hour: "2-digit", minute: "2-digit", hourCycle: "h23" }); } hmFmt.set(tz, f); }
  return f.format(ts);
}

export function dayView(s: Snapshot, now: number, where: Where = "web"): DayView {
  const saved = dayPrefs(s);
  const st0 = settingsData(s);
  const tz = dayZone(s, saved);
  const followsReset = saved.mode === "reset";
  const prefs = cdEffective(saved, resetAtOf(st0));
  // Reset automatically on (and no rule book, which ends the day itself, views/RuleBook.tsx): the automatic Reset ends the day, so
  // a day end at the Reset never asks, and an unanswered zero lets go at the next Reset (core/daycount.ts cdNow).
  const rTz = overdueZone(st0.tmHomeTz), rMin = resetMinOf(st0);
  const firstReset = st0.autoReset === "midnight" && !st0.rules?.length ? (t: number) => nextResetAt(t - 1, rTz, rMin) : null;
  const ans = cleanAns(st0.cdAns);
  const on = dayOn(s);
  const sn = since(now);
  const st = on ? cdNow(prefs, ans, tz, now, sn, firstReset) : { target: null, asking: false, endKey: null, snoozed: false };
  const held = dndMutes(st0.dnd, "island", now, where) || sleepState().here;
  const rem = on && !held ? remindDue(prefs, st, ans, tz, now, sn) : null;
  return { on, prefs, followsReset, tz, st, ans, rem, endHm: st.target ? hmIn(st.endKey ? Date.parse(st.endKey) : st.target, tz) : prefs.at };
}

// ---------- answers (from any device, any page) ----------
let saving: Promise<void> = Promise.resolve();
let closeFeedback: { account: string; key: string; run?: Promise<EodResult>; error?: string } | null = null;
/** "Yes" or "15 more mins" (Esc too) for the end of day `key` (ISO). Only the end being asked about now is answered.
 *  Master 1.80: Yes ends the day for real (src/endday.ts closeDay: the Reset, then this answer), once per end of day, through the rule
 *  check when the rule book has one (`checked`: it was just passed). The snooze only saves its answer, as before.
 *  Master 1.91: `mins`, the snooze length (the Mac's card, checked by dayEndAction); anything off the steps or out of range is refused. */
export function dayAnswer(act: "yes" | "snooze", key?: string | null, checked = false, mins: number = SNOOZE_PICK.start, still?: () => boolean): Promise<unknown> | null {
  if (act === "snooze" && !snoozeMinsOk(mins)) return null;
  const s = vaultStore.get();
  if (!dayOn(s)) { wake(); return null; }
  const now = Date.now();
  const v = dayView(s, now);
  const end = v.st.endKey;
  if (!end || (key && key !== end)) { wake(); return null; }
  const account = s.userId;
  if (!account) return null;
  const current = closeFeedback?.account === account && closeFeedback.key === end ? closeFeedback : null;
  if (current?.run) return current.run;
  if (act === "snooze" && !v.st.asking) return null;   // a snooze only from the card that is up
  if (act === "yes") {
    const run = countdownYes(end, checked);
    const attempt = { account, key: end, ...(run ? { run } : {}) };
    closeFeedback = attempt;
    if (run) void run.then((result) => {
      if (closeFeedback !== attempt || vaultStore.get().userId !== account) return;
      closeFeedback = result.ok ? null : { account, key: end, error: result.msg ?? EOD_WORDS.failed };
      wake();
    });
    wake();
    return run;
  }
  closeFeedback = null;
  dropGate(end);
  saving = saving.then(() => saveSettings((cur) => {
    if (still && !still()) return null;   // Master 1.91: the Mac card's own session, card and end of day, checked again at the save
    const ans = cleanAns(cur?.cdAns);
    if ((ans.end && ans.end > end) || answeredYes(ans, end)) return null;
    // Master 1.87: the snooze is counted for this evening's bedtime check-in (core/bedcheck.ts), in this same save.
    return { cdAns: { ...cur?.cdAns, ...answer(ans, end, act, now, mins), yes: undefined }, bedLog: bedSnooze(cur?.bedLog, end) };
  }, account)).catch(() => {});
  wake();
  return saving;
}
/** "Acknowledged" on a reminder: `slot` (ISO) or the one due now. */
export function dayRemAck(slot?: string | null) {
  const s = vaultStore.get();
  if (!dayOn(s)) return;
  const v = dayView(s, Date.now());
  const at = slot ? Date.parse(slot) : v.rem ?? NaN;
  if (!Number.isFinite(at)) return;
  if (v.ans.rem && Date.parse(v.ans.rem) >= at) return;
  const account = s.userId;
  if (!account) return;
  saving = saving.then(() => saveSettings((cur) => {
    const ans = cleanAns(cur?.cdAns);
    return ans.rem && Date.parse(ans.rem) >= at ? null : { cdAns: remAck({ ...cur?.cdAns, ...ans }, at) };
  }, account)).catch(() => {});
  wake();
}
/** From the Mac's island: {type:"islandAction", action:"dayEnd"|"dayRem", id}. id: "yes|<iso>", "snooze|<iso>" or the reminder's ISO.
 *  Master 1.91: "snooze|<iso>|<minutes>|<session>" from a 1.91 Mac, checked by dayEndAction (core/daycount.ts) against this session. */
export function dayIslandAction(action: string, id: unknown) {
  const v = typeof id === "string" ? id.slice(0, 80) : "";
  if (action === "dayEnd") {
    const ses = daySessionNow();
    const a = dayEndAction(id, ses);
    if (!a) return;
    if (!a.card || !a.key || !ses) { dayAnswer(a.act, a.key, false, a.mins); return; }   // Yes, and an older Mac's 15: as before
    if (!dayCardUsed(ses, a.key, a.card)) return;   // answers once
    const key = a.key, card = a.card;
    // The save waits its turn; by then the vault may have locked and opened again (a new session), changed owner, moved on
    // to another end of day, or the card may have gone down and been shown again (a new card). Any of those: nothing is saved.
    const p = dayAnswer("snooze", key, false, a.mins, () => {
      const s = vaultStore.get(), v = dayView(s, Date.now(), "mac");
      return daySession === ses && dayCardLive(ses, key, card) && s.status === "unlocked" && s.role === "owner" && s.userId === ses.who && v.st.asking && v.st.endKey === key;
    });
    // Round 1 review: the card keeps its id until this save settles, then a card still asking is a new showing.
    const done = () => { dayCardDone(ses, key, card); wake(); };
    if (p) void Promise.resolve(p).then(done, done); else done();
  } else if (action === "dayRem") dayRemAck(v || null);
}
/** Master 1.91: the End day card's session on the Mac (one unlock of one owner), made the same way as the bedtime card's. Any
 *  lock, sign out or other owner ends it at once (watchDaySession), so opening the vault again always starts a new one. */
let daySession: DaySession | null = null;
function daySessionNow(s: Snapshot = vaultStore.get()): DaySession | null {
  const who = s.status === "unlocked" && s.role === "owner" && s.userId ? s.userId : null;
  daySession = bedSessionFor(daySession, who, mint);
  return daySession;
}
let sessionWatched = false;
function watchDaySession() {
  if (sessionWatched) return;
  sessionWatched = true;
  vaultStore.subscribe(() => {
    const s = vaultStore.get();
    if (daySession && !(s.status === "unlocked" && s.role === "owner" && s.userId === daySession.who)) daySession = null;
  });
}
/** Master 1.89 taps189: a phone notification's answer, kept on its disk until this says "saved" (src/phonetaps.ts). Only in
 *  `account`'s open vault; each answer is a change made when it was tapped (`tapAt`). An end of day that is no longer
 *  asked about has nothing left to answer; a Yes waiting for the rule check stays kept (tried again; once the day is
 *  closed it has nothing left). Already saved (a replay): the settings shown are made sure of instead. */
export async function dayTap(m: Record<string, unknown>, account: string, tapAt: number): Promise<TapResult> {
  const s = vaultStore.get();
  if (s.status !== "unlocked" || s.userId !== account) return "retry";
  if (!dayOn(s)) return "saved";
  const key = typeof m.key === "string" ? m.key.slice(0, 40) : null;
  try {
    if (m.act === "ack") {
      const at = key ? Date.parse(key) : dayView(s, Date.now()).rem ?? NaN;
      if (!Number.isFinite(at)) return "saved";
      await saveSettingsTap((cur) => { const ans = cleanAns(cur?.cdAns); return ans.rem && Date.parse(ans.rem) >= at ? null : { cdAns: remAck({ ...cur?.cdAns, ...ans }, at) }; }, account);
      wake();
      return "saved";
    }
    if (m.act !== "yes" && m.act !== "snooze") return "saved";
    const st = dayView(s, Date.now()).st, end = st.endKey;
    if (!end || (key && key !== end)) return "saved";
    if (m.act === "snooze") {
      closeFeedback = null;
      dropGate(end);
      await saveSettingsTap((cur) => {
        const ans = cleanAns(cur?.cdAns);
        const mine = answer(ans, end, "snooze", tapAt);
        // Already saved (a replay), or a later snooze for the same end is: nothing more to write.
        if ((ans.end && ans.end > end) || answeredYes(ans, end) || (ans.end === end && !!ans.snooze && !!mine.snooze && ans.snooze >= mine.snooze)) return null;
        return { cdAns: { ...cur?.cdAns, ...mine, yes: undefined }, bedLog: bedSnooze(cur?.bedLog, end) };
      }, account);
      wake();
      return "saved";
    }
    const r = dayAnswer("yes", key);
    if (!r) return "retry";   // the rule check is due first (eodGate): the Yes waits, kept
    const res = await r as EodResult;
    return res && res.ok === true ? "saved" : "retry";
  } catch { return "retry"; }
}
/** Answers from the phone's notifications that came while the vault was still locked: saved once it opens (like the gym's Yes). */
let waitingActs: { act?: unknown; key?: unknown }[] = [];
/** From the phone's shell: {type:"dayAct", act:"yes"|"snooze"|"ack", key}. */
export function dayShellMessage(m: { act?: unknown; key?: unknown }) {
  const s = vaultStore.get();
  if (s.status !== "unlocked") { if (waitingActs.length < 10) waitingActs.push({ act: m.act, key: m.key }); return; }
  const key = typeof m.key === "string" ? m.key.slice(0, 40) : null;
  if (m.act === "yes" || m.act === "snooze") dayAnswer(m.act, key);
  else if (m.act === "ack") dayRemAck(key);
}

// ---------- the island's part (src/island.ts adds it to the island state) ----------
/** The countdown inside the island's task area: its end (ms), at zero, and the shown task's own Priority 1 timer. */
export function dayIsland(s: Snapshot, taskId: string | null | undefined, now: number): { end: number | null; zero: boolean; p1: number | null; lively: boolean; color: string } | null {
  if (s.status !== "unlocked" || s.role !== "owner" || !feature(CD_FEATURE)) return null;
  const v = dayView(s, now, "mac");
  if (!(v.on && v.prefs.island) && !v.prefs.p1) return null;
  let p1: number | null = null;
  if (v.prefs.p1 && taskId) {
    const d = s.docs.get(taskId) as Doc<Todo> | undefined;
    if (d?.kind === "todo" && d.data) p1 = p1Deadline(d.data, now, overdueZone(settingsData(s).tmHomeTz));   // Master 1.83: repeating P1 tasks too
  }
  const end = v.on && v.prefs.island ? v.st.target : null;
  if (end === null && p1 === null) return null;
  return { end, zero: end !== null && v.st.asking, p1, lively: v.prefs.lively, color: /^#[0-9a-f]{6}$/.test(v.prefs.color) ? v.prefs.color : "" };
}

// ---------- the engine ----------
type Card = { kind: "end"; key: string; title: string; yes: string; snooze: string; confirmsClose?: true; closing?: boolean; note?: string; check?: true } | { kind: "rem"; key: string; end: number; title: string; ack: string } | null;
const listeners = new Set<() => void>();
let cardNow: Card = null;
/** The card to draw inside the page (website, phone): null when none, or on the Mac (the island draws it). */
export const dayCardStore = {
  subscribe(f: () => void) { listeners.add(f); return () => { listeners.delete(f); }; },
  get: () => cardNow,
};
let wakeFn: () => void = () => {};
function wake() { window.setTimeout(() => wakeFn(), 0); }

export function cardOf(v: DayView, now: number): Card {
  if (!v.on) return null;
  if (v.st.asking && v.st.endKey) return { kind: "end", key: v.st.endKey, title: WORDS.endAsk, yes: WORDS.yes, snooze: WORDS.snooze };
  if (v.rem !== null && v.st.target !== null) return { kind: "rem", key: new Date(v.rem).toISOString(), end: v.st.target, title: WORDS.remind(v.st.target - now), ack: WORDS.ack };
  return null;
}

export function currentCard(s: Snapshot, v: DayView, now: number): Card {
  const card = cardOf(v, now);
  if (closeFeedback && (s.status !== "unlocked" || s.userId !== closeFeedback.account || v.st.endKey !== closeFeedback.key)) closeFeedback = null;
  if (card?.kind !== "end") return card;
  // Master: also while the rule page's own End my day saves, so the card never says "finish your rules" when they are done.
  const closing = !!closeFeedback?.run || eodBusy.get() === card.key;
  const note = closing ? EOD_WORDS.ending : closeFeedback?.error ??
    (eodGate.get() === card.key ? "Finish your rule check in Master." : undefined);
  // `check`: Yes opens the rule page first, so the Mac brings the list up and does not say the day is ending (DayCountdown.swift).
  return { ...card, confirmsClose: true, closing, note, ...(!closing && needsCheck(myRules()) ? { check: true as const } : {}) };
}
/** The phone shell's plan: times and keys only, never a task. */
export function planOf(v: DayView, now: number) {
  if (!v.on) return { on: false };
  const st = v.st;
  const ask = st.asking && st.endKey ? { at: Date.parse(st.endKey), key: st.endKey }
    : st.snoozed && st.endKey && st.target ? { at: st.target, key: st.endKey }
    : st.target ? { at: st.target, key: new Date(st.target).toISOString() } : null;
  const remAt = v.rem ?? nextRemind(v.prefs, st, now);
  const rem = remAt !== null && st.target !== null && !st.asking && !st.snoozed ? { at: remAt, end: st.target, key: new Date(remAt).toISOString() } : null;
  return { on: true, ask, rem, yes: v.ans.yes ? v.ans.end ?? null : null, remDone: v.ans.rem ?? null, words: { ask: WORDS.endAsk, yes: WORDS.yes, snooze: WORDS.snooze, ack: WORDS.ack } };
}

/** The page that holds the vault, once. where: "mac" posts cards to the Mac, "phone" posts the plan to the shell, "web" draws them. */
let engineOn = false;
/** The website (not Master, not the phone app): the card is drawn inside the page; started by the Tab list the first time it shows. */
export function ensureDayEngine() {
  if (import.meta.env.MODE === "ps" || import.meta.env.MODE === "gos") return;
  startDayCount(null, "web");
}
export function startDayCount(post: Post | null, where: Where) {
  if (engineOn) return;
  engineOn = true;
  let timer = 0, last = "", lastPlan = "";
  const run = () => {
    window.clearTimeout(timer);
    const s = vaultStore.get();
    if (s.status === "unlocked" && waitingActs.length) { const w = waitingActs; waitingActs = []; w.forEach(dayShellMessage); }
    const now = Date.now();
    const v = dayView(s, now, where);
    const card = currentCard(s, v, now);
    const out = where === "mac" ? macDayCard(card, daySessionNow(s)) : card;   // Master 1.91: the snooze range and session for the Mac
    const json = JSON.stringify(out && out.kind === "rem" ? { ...out, title: "" } : out);   // the reminder's words move each minute; only a new one counts
    if (json !== last) {
      last = json;
      if (where === "mac" && post) post({ type: "dayCard", card: out });
      if (where !== "mac") { cardNow = card; listeners.forEach((f) => f()); }
    }
    if (where === "mac" && post) bedTick(s, v, post);   // Master 1.87 the bedtime check-in (src/bedcheck.ts)
    if (where === "phone" && post) {
      // Master 1.89 taps189: the account whose vault made the plan (none while locked); an answer is kept for it only (ps-gos DayEnd.kt).
      const plan = { ...planOf(v, now), account: s.status === "unlocked" && s.role === "owner" ? s.userId : null };
      const pj = JSON.stringify(plan);
      if (pj !== lastPlan) { lastPlan = pj; post({ type: "dayPlan", plan }); }
    }
    // Next look: the next moment anything can change (zero, a snooze ending, the next reminder), and at least each minute.
    const nexts = [v.st.target, nextRemind(v.prefs, v.st, now)].filter((x): x is number => typeof x === "number" && x > now).map((x) => x - now + 50);
    timer = window.setTimeout(run, Math.max(500, Math.min(60_000, ...nexts)));
  };
  wakeFn = run;
  if (where === "mac") watchDaySession();   // Master 1.91
  let t = 0;
  vaultStore.subscribe(() => { window.clearTimeout(t); t = window.setTimeout(run, 250); });
  eodGate.subscribe(wake);
  eodBusy.subscribe(wake);
  document.addEventListener("visibilitychange", () => { if (document.visibilityState === "visible") run(); });
  window.addEventListener("focus", run);
  // The Mac's native side restarted: it hears the card again within a minute.
  if (where === "mac" && post) window.setInterval(() => { const s = vaultStore.get(); const now = Date.now(); const v = dayView(s, now, where); post({ type: "dayCard", card: macDayCard(currentCard(s, v, now), daySessionNow(s)) }); bedResend(s, v, post); }, 60_000);
  run();
}
