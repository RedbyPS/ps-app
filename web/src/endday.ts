// End day, one day close for every way in (Master 1.80, the developer 1 Dec 2026: "When I click the end my day button, I expect it to
// literally go to the next day, and add the everyday tasks back to my priority one task list or whatever priority they are. I
// have to manually untick tasks and put them back on priority one. Fix that.").
//
// Before 1.80 there were two controls that sounded the same and did different things:
//  - the sunset button (views/TaskMap.tsx, the docked to-do page's Reset) ran the Reset (core/actions.ts resetTodos), and on the
//    Mac the main page ran it with `.catch(() => {})`, so a failure said nothing;
//  - the countdown's "End day now?" card (src/daycount.ts dayAnswer, from the page, the Mac's island and the phone's shell) only
//    saved its answer and started the next countdown. Every task the developer ticked stayed ticked.
// Now both are closeDay: the Reset (every day tasks untick at the priority they had, with their client, schedule and edits;
// longer repeats move on; finished one-offs clear; history and streaks as before), then the countdown's end of day is answered
// Yes, so the card goes on every device and, ended early, the next day starts now (core/daycount.ts endedEarly). One close per
// end of day: a second Yes for the same one (the island and the phone both answered, a double click) changes nothing.
// A manual close also covers the scheduled automatic Reset for that day.
// Snooze, Esc, a reminder's Acknowledged and the clock passing zero never come here.
//
// Only the page that holds the vault runs it (the website, the phone's page, the Mac's main page). The Mac's Tab list sends
// {type:"reset", id} and reads the result back from the mirror state (src/master.ts, eodStore).
// Nothing here reads or sends anything about 1Password or Signal.
import { vaultStore } from "./core/vault";
import { resetTodos } from "./core/actions";
import { endKeyFor } from "./core/daycount";
import { DAY_ENDS_DEFAULT, workDayOf } from "./core/daylog";
import { settingsData } from "./core/select";
import { needsCheck } from "./core/rules";
import { endDayGate, myRules, type RuleOwner } from "./rulegate";
import { dayOn, dayView } from "./daycount";

export type EodVia = "button" | "countdown";
/** The last day close on this page (or, in the Mac's Tab list, the main page's, from the mirror). */
/** `skipped`: this day already had its close. */
export interface EodResult { id: string; ok: boolean; msg: string | null; at: number; via: EodVia; skipped?: boolean }

export const EOD_WORDS = {
  locked: "Your list is locked. Unlock it, then end your day again.",
  failed: "Your day did not end. Try again.",
  noAnswer: "Master did not answer. Your day may not have ended. Try again.",
  retry: "Try again",
  ending: "Ending your day…",
};

// ---------- small stores (no React here) ----------
function store<T>(first: T) {
  let v = first;
  const subs = new Set<() => void>();
  return {
    get: () => v,
    set(next: T) { if (next === v || JSON.stringify(next) === JSON.stringify(v)) return; v = next; subs.forEach((f) => f()); },
    subscribe(f: () => void) { subs.add(f); return () => { subs.delete(f); }; },
  };
}
/** The newest day close: its id (the Undo entry's), whether it worked, and the words when it did not. */
export const eodStore = store<EodResult | null>(null);
/** Master 1.80: a Yes from the Mac's island or the phone's notification while the rule book needs its check: the end of day (ISO) that
 *  waits for the check. The Tab list opens the rule check for it (views/TaskMap.tsx), and passing it ends the day. */
export const eodGate = store<string | null>(null);

/** Master: the end of day whose waiting rule check was put away by hand. The note itself stays (the card still says to finish it), but
 *  a list that is made again does not open the rules for it by itself. Asked for again, or the note gone: forgotten. */
let cancelledGate: string | null = null;
export const cancelGate = (key: string | null) => { cancelledGate = key; };
export const gateCancelled = (key: string | null) => !!key && cancelledGate === key;
/** Which day a press is about, to tell later that it is over: its end of day, or with no countdown the work day and the last close. */
export function dayMark(): string {
  const st = settingsData(vaultStore.get());
  return endKeyNow() ?? JSON.stringify([workDayOf(Date.now(), st.dayEndsHour ?? DAY_ENDS_DEFAULT), st.lastResetAt ?? ""]);
}

/** Master: the end of day being closed right now ("" when there is no countdown), null when none is. Only for what the screen says. */
export const eodBusy = store<string | null>(null);

// ---------- Master: a day close as the page that asked for it follows it ----------
/** What a press of End day hands back to the screen that asked. Nothing here saves anything. */
export interface EndRun {
  /** The real result, once the save has settled. Never rejects. */
  done: Promise<{ ok: boolean; msg: string | null }>;
  /** This screen shows the progress and the result itself (otherwise the list's own card does). */
  hold: () => void;
  /** This screen went away before the result: the list's own card says the rest. */
  letGo: () => void;
}
/** For the ways in whose result is only a promise (the docked page, the countdown's Yes). */
export function endRun(run: Promise<unknown>, unheld?: (r: { ok: boolean; msg: string | null }) => void): EndRun {
  let held = false;
  const done = run.then((r) => {
    const x = r as Partial<EodResult> | null | undefined;
    return { ok: x?.ok === true, msg: x?.ok === true ? null : typeof x?.msg === "string" ? x.msg : EOD_WORDS.failed };
  }, () => ({ ok: false, msg: EOD_WORDS.failed as string }));
  void done.then((r) => { if (!held) unheld?.(r); });
  return { done, hold: () => { held = true; }, letGo: () => { held = false; } };
}

// ---------- Master: how long each step took, in the Mac's log. Times only: never a task, a rule or an answer. ----------
let sayTime: ((text: string) => void) | null = null;
export function setEodLog(f: ((text: string) => void) | null) { sayTime = f; }
const clockNow = () => (typeof performance === "object" ? performance.now() : Date.now());
export function eodTime(text: string) { try { sayTime?.(`end day: ${text}`); } catch { /* a log line never stops a day close */ } }
export const eodSince = (from: number) => `${Math.max(0, Math.round(clockNow() - from))} ms`;
export const eodClock = clockNow;

/** Mirror state from the Mac's main page (src/master.ts): only well formed results. */
export function cleanEod(v: unknown): EodResult | null {
  if (!v || typeof v !== "object") return null;
  const o = v as Record<string, unknown>;
  if (typeof o.id !== "string" || o.id.length > 64 || typeof o.ok !== "boolean" || !Number.isFinite(o.at)) return null;
  return { id: o.id, ok: o.ok, msg: typeof o.msg === "string" ? o.msg.slice(0, 200) : null, at: o.at as number, via: o.via === "countdown" ? "countdown" : "button", ...(o.skipped === true ? { skipped: true } : {}) };
}
export const cleanGateKey = (v: unknown) => (typeof v === "string" && v.length <= 40 && Number.isFinite(Date.parse(v)) ? new Date(v).toISOString() : null);

// ---------- the day close ----------
type Close = { who: string | null; key: string | null; at: number; ids: Set<string>; buttonJoined: boolean; open: boolean; run: Promise<EodResult> };
/** One Undo per Reset. Every button that joined it can take it back under its own ID. */
const undos = new Map<Close, () => Promise<void>>();

// One day close or Undo at a time, in the order they were asked for, each deciding from the vault as it stands when its turn
// comes (which end of day, already ended or not, whose it is). End day, Undo and the countdown's Yes can be pressed faster
// than a Reset saves; decided at the press and run side by side they could hand back a close that was being undone, reset
// one day twice, miss an Undo, or pick tomorrow's end of day while today was being reopened. In a line none of that can
// happen: an Undo always finds its finished close, and a close after an Undo starts from the reopened day.
let lane: Promise<unknown> = Promise.resolve();
function inLane<T>(f: () => Promise<T>): Promise<T> {
  const p = lane.then(f, f);
  lane = p.catch(() => {});
  return p;
}

/** The end of day an End day pressed NOW is for: the one being asked about or snoozed, else the next one ahead; null with
 *  no countdown. Read when the button is pressed, so a rule check passed later, or a Try again, still closes that end of
 *  day and never the one after it (the day may have been ended on another device meanwhile). */
export function endKeyNow(now = Date.now()): string | null {
  const s = vaultStore.get();
  return s.status === "unlocked" && dayOn(s) ? endKeyFor(dayView(s, now).st) : null;
}

const publish = (r: EodResult) => { eodStore.set(r); return r; };
/** A close that ran no Reset: a button's is published (the Tab list waits for its id), a countdown Yes's is only handed back.
 *  Nobody waits for a Yes by id, and published it would take the place of a button's result that had not reached the Tab
 *  list yet (the mirror sends the newest one only), which then looked like "Master did not answer" and spent its Undo. */
const told = (r: EodResult) => (r.via === "button" ? publish(r) : r);
function words(e: unknown): string {
  const m = e instanceof Error ? e.message.trim() : "";
  return m && m.length <= 160 ? `${EOD_WORDS.failed} ${m}` : EOD_WORDS.failed;
}

/**
 * End the day: the Reset, then the countdown's end of day answered Yes. Never throws: the result says what happened (and is
 * published on eodStore). `key`: the end of day the press or the countdown card was for; left out, the one being asked about
 * or the next one ahead (End day before zero ends it early).
 * Runs in the lane above: after every close and Undo asked for before it.
 */
export function closeDay(o: { id?: string; key?: string | null; via: EodVia }): Promise<EodResult> {
  const id = (o.id || crypto.randomUUID()).slice(0, 64);
  const who = vaultStore.get().userId;
  const at = Date.now();
  const key = o.key === undefined ? endKeyNow(at) : cleanGateKey(o.key);
  // Asked again while the very same close is still on its way and nothing else was asked in between (a second confirm, the
  // island's Yes beside the button): it is that close, never a second Reset behind it. The Reset lane always shared a
  // second Reset of the same kind (core/resetsave.ts); with no countdown there is no end of day to tell the two apart by.
  // A button gets the result under its own id as well (the Tab list waits for that id); a Yes publishes nothing more.
  const same = last;
  if (same && same.open && same.who === who && same.key === key) {
    same.ids.add(id);
    if (o.via === "button") same.buttonJoined = true;
    return o.via === "button" ? same.run.then((r) => {
      const joined = { ...r, id, via: o.via };
      return vaultStore.get().userId === who ? told(joined) : joined;
    }) : same.run;
  }
  const mine: Close = { who, key, at, ids: new Set([id]), buttonJoined: false, open: true, run: inLane(() => closeNow(mine, id, o.via)) };
  const busy = key ?? "";
  eodBusy.set(busy);
  mine.run = mine.run.finally(() => { mine.open = false; if (eodBusy.get() === busy && !(last && last !== mine && last.open)) eodBusy.set(null); });
  last = mine;
  return mine.run;
}
/** The newest thing asked for, while it is a day close (an Undo asked after it ends that: the next close is a new one). */
let last: Close | null = null;
async function closeNow(close: Close, id: string, via: EodVia): Promise<EodResult> {
  const result = (ok: boolean, msg: string | null, skipped?: true): EodResult => ({ id, ok, msg, at: Date.now(), via, ...(skipped ? { skipped } : {}) });
  const s = vaultStore.get();
  const began = clockNow();
  let checked = began;
  eodTime(`started ${Math.max(0, Date.now() - close.at)} ms after it was asked for`);
  // Asked for on another account (someone else signed in on this page while it waited its turn): never run on this vault.
  if (s.userId !== close.who) return result(false, EOD_WORDS.locked);
  if (s.status !== "unlocked") return publish(result(false, EOD_WORDS.locked));
  const cur = endKeyNow();
  // The press's own end of day, but never one later than the vault would pick now: a press made while an Undo was still
  // reopening today saw today as ended and named tomorrow. An earlier one stays (ended meanwhile elsewhere: nothing to do).
  let key = close.key;
  if (key && cur && Date.parse(key) > Date.parse(cur)) key = cur;
  try {
    const undo = await resetTodos({ endKey: dayOn(s) ? key : null, closeAt: close.at, retryFresh: via === "countdown", onChecked: () => { checked = clockNow(); } });
    eodTime(`server check ${Math.round(checked - began)} ms, saves ${eodSince(checked)}`);
    if (vaultStore.get().userId !== close.who) return result(false, EOD_WORDS.locked);
    if (key && eodGate.get() === key) eodGate.set(null);
    if (!undo) return told(result(true, null, true));
    undos.set(close, undo);
    if (undos.size > 10) undos.delete(undos.keys().next().value!);
    const r = result(true, null);
    return via === "countdown" && close.buttonJoined ? r : publish(r);
  } catch (e) {
    return vaultStore.get().userId === close.who ? publish(result(false, words(e))) : result(false, EOD_WORDS.locked);
  }
}

/** Undo of a day close (the Undo entry, Cmd+Z): the Reset taken back, and the countdown's answer too while it is still the one
 *  this close saved (so the day is today again and the card can ask again). In the lane: after the close it undoes has
 *  finished, and before any End day pressed after it. */
export function undoEndDay(id?: string): Promise<void> {
  last = null;   // an End day asked after this Undo is a close of its own
  const who = vaultStore.get().userId;
  return inLane(async () => {
    if (!id || !who || vaultStore.get().userId !== who) return;
    for (const [close, undo] of undos) {
      if (close.who !== who || !close.ids.has(id)) continue;
      await undo();
      undos.delete(close);
      return;
    }
  });
}

/** The Mac's Tab list asked for End day ({type:"reset", id, key?}): the same close, its result into the mirror, and a log line
 *  (never a task title). `key`: the end of day a rule check was waiting for (eodGate). The close is then for THAT end of day:
 *  answered meanwhile on another device (the phone finished the day while the Mac's rule book was open), it does nothing,
 *  where a close without it would pick the next end of day and end tomorrow as well. */
export function bridgeEndDay(id: string | undefined, log: (text: string) => void, key?: string | null): Promise<EodResult> {
  return closeDay({ id, via: "button", ...(key ? { key } : {}) }).then((r) => { log(r.ok ? "end day: ok" : `end day failed: ${r.msg ?? ""}`); return r; });
}

/** A button's End day (the sunset button, the docked Reset): through the rule book's check when there is one (the developer's account
 *  only, src/rulegate.ts), else `end` runs straight away. The "else" lives HERE on purpose: the public source replaces
 *  rulegate.ts and core/rules.ts with placeholders that do nothing (scripts/open-source.mjs WEB_CUT), and a placeholder
 *  endDayGate never called `end`, so in every public build up to 1.79 these buttons did nothing at all. With the
 *  placeholders needsCheck answers false, so `end` runs here. */
export function endDayAsk(owner: RuleOwner, end: () => void) {
  if (!needsCheck(myRules())) { end(); return; }
  endDayGate(owner, end);
}

/** "Yes" on End day now? (any device). With the rule book's check due and not done yet, the day waits for it (eodGate). */
export function countdownYes(key: string, checked = false): Promise<EodResult> | null {
  if (!checked && needsCheck(myRules())) { eodGate.set(key); return null; }
  return closeDay({ key, via: "countdown" });
}
/** Snooze or a newer end of day: a check that was waiting is not wanted any more. */
export function dropGate(key?: string | null) { if (!key || eodGate.get() === key) eodGate.set(null); }

/** Tests only. */
export function _resetEndDayForTests() { eodBusy.set(null); cancelledGate = null; lane = Promise.resolve(); last = null; undos.clear(); eodStore.set(null); eodGate.set(null); }
