// End day, one day close for every way in (PS 1.80, the developer 1 Dec 2026: "When I click the end my day button, I expect it to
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
// Where "Reset automatically" ends the day (on, no rule book) the countdown's Yes only answers the card, as on 1.79: the
// automatic Reset is that day's one close.
// Snooze, Esc, a reminder's Acknowledged and the clock passing zero never come here.
//
// Only the page that holds the vault runs it (the website, the phone's page, the Mac's main page). The Mac's Tab list sends
// {type:"reset", id} and reads the result back from the mirror state (src/ps.ts, eodStore).
// Nothing here reads or sends anything about 1Password or Signal.
import { vaultStore } from "./core/vault";
import { settingsData } from "./core/select";
import { resetTodos, saveSettings } from "./core/actions";
import { resetUndoSlot } from "./core/resetsave";
import { answer, answeredYes, cleanAns, endKeyFor, type CdAns } from "./core/daycount";
import { needsCheck } from "./core/rules";
import { endDayGate, myRules, type RuleOwner } from "./rulegate";
import { dayOn, dayView } from "./daycount";

export type EodVia = "button" | "countdown";
/** The last day close on this page (or, in the Mac's Tab list, the main page's, from the mirror). */
/** `skipped`: no Reset ran for this answer (the end of day already had its close, or the automatic Reset ends this day). */
export interface EodResult { id: string; ok: boolean; msg: string | null; at: number; via: EodVia; skipped?: boolean }

export const EOD_WORDS = {
  locked: "Your list is locked. Unlock it, then end your day again.",
  failed: "Your day did not end. Try again.",
  noAnswer: "PS did not answer. Your day may not have ended. Try again.",
  retry: "Try again",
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
/** PS 1.80: a Yes from the Mac's island or the phone's notification while the rule book needs its check: the end of day (ISO) that
 *  waits for the check. The Tab list opens the rule check for it (views/TaskMap.tsx), and passing it ends the day. */
export const eodGate = store<string | null>(null);

/** Mirror state from the Mac's main page (src/ps.ts): only well formed results. */
export function cleanEod(v: unknown): EodResult | null {
  if (!v || typeof v !== "object") return null;
  const o = v as Record<string, unknown>;
  if (typeof o.id !== "string" || o.id.length > 64 || typeof o.ok !== "boolean" || !Number.isFinite(o.at)) return null;
  return { id: o.id, ok: o.ok, msg: typeof o.msg === "string" ? o.msg.slice(0, 200) : null, at: o.at as number, via: o.via === "countdown" ? "countdown" : "button", ...(o.skipped === true ? { skipped: true } : {}) };
}
export const cleanGateKey = (v: unknown) => (typeof v === "string" && v.length <= 40 && Number.isFinite(Date.parse(v)) ? v : null);

// ---------- the day close ----------
const slot = resetUndoSlot();
const doneKeys = new Set<string>();
/** What each close answered on the countdown, so its Undo can put the answer back too. */
const answered = new Map<string, { key: string; mark: string; prev: CdAns }>();
/** Whose each close was (its Undo is the same account's only). */
const closes = new Map<string, string>();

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
 *  list yet (the mirror sends the newest one only), which then looked like "PS did not answer" and spent its Undo. */
const told = (r: EodResult) => (r.via === "button" ? publish(r) : r);
function words(e: unknown): string {
  const m = e instanceof Error ? e.message.trim() : "";
  return m && m.length <= 160 ? `${EOD_WORDS.failed} ${m}` : EOD_WORDS.failed;
}

/**
 * End the day: the Reset, then the countdown's end of day answered Yes. Never throws: the result says what happened (and is
 * published on eodStore). `key`: the end of day the press or the countdown card was for; left out, the one being asked about
 * or the next one ahead (End day before zero ends it early). `reset`: the Reset to run (tests); resetTodos by default.
 * Runs in the lane above: after every close and Undo asked for before it.
 */
export function closeDay(o: { id?: string; key?: string | null; via: EodVia; reset?: () => Promise<() => Promise<void>>; now?: () => number }): Promise<EodResult> {
  const id = (o.id || crypto.randomUUID()).slice(0, 64);
  const who = vaultStore.get().userId ?? "";
  const key = o.key ?? null;
  // Asked again while the very same close is still on its way and nothing else was asked in between (a second confirm, the
  // island's Yes beside the button): it is that close, never a second Reset behind it. The Reset lane always shared a
  // second Reset of the same kind (core/resetsave.ts); with no countdown there is no end of day to tell the two apart by.
  // A button gets the result under its own id as well (the Tab list waits for that id); a Yes publishes nothing more.
  const same = last;
  if (same && same.open && same.who === who && same.key === key) {
    return o.via === "button" ? same.run.then((r) => publish({ ...r, id })) : same.run;
  }
  const mine = { who, key, open: true, run: null as unknown as Promise<EodResult> };
  mine.run = inLane(() => closeNow(o, id, who)).finally(() => { mine.open = false; });
  last = mine;
  return mine.run;
}
/** The newest thing asked for, while it is a day close (an Undo asked after it ends that: the next close is a new one). */
let last: { who: string; key: string | null; open: boolean; run: Promise<EodResult> } | null = null;
async function closeNow(o: { key?: string | null; via: EodVia; reset?: () => Promise<() => Promise<void>>; now?: () => number }, id: string, who: string): Promise<EodResult> {
  const now = o.now ?? Date.now;
  const s = vaultStore.get();
  if (s.status !== "unlocked") return publish({ id, ok: false, msg: EOD_WORDS.locked, at: now(), via: o.via });
  // Asked for on another account (someone else signed in on this page while it waited its turn): never run on this vault.
  if ((s.userId ?? "") !== who) return { id, ok: false, msg: EOD_WORDS.locked, at: now(), via: o.via };
  const on = dayOn(s);
  const v = on ? dayView(s, now()) : null;
  const cur = v ? endKeyFor(v.st) : null;
  // The press's own end of day, but never one later than the vault would pick now: a press made while an Undo was still
  // reopening today saw today as ended and named tomorrow. An earlier one stays (ended meanwhile elsewhere: nothing to do).
  let key = o.key !== undefined ? o.key : cur;
  if (key && cur && Date.parse(key) > Date.parse(cur)) key = cur;
  // One close per end of day and per account: someone else signed in on this page later never inherits this answer.
  const mark = key ? `${s.userId ?? ""}|${key}` : null;
  // The same end of day answered twice (island and phone, a double click, a Yes that comes back after the card went): once.
  if (key && mark && (doneKeys.has(mark) || (v && answeredYes(v.ans, key)))) {
    if (eodGate.get() === key) eodGate.set(null);   // a rule check still waiting for this end of day is not wanted any more
    return told({ id, ok: true, msg: null, at: now(), via: o.via, skipped: true });
  }
  // The countdown's Yes where "Reset automatically" ends the day (on, and no rule book: core/actions.ts maybeAutoReset,
  // src/daycount.ts dayView): the automatic Reset closes that day at its own time, so the Yes only answers the card, as on
  // 1.79. Running the Reset here too closed one day twice, and an every day task not ticked between the two lost its streak
  // (core/repeat.ts resetPatch: not done at a Reset is missed). The End day buttons are a Reset by hand, as they always were.
  const st = settingsData(s);
  const autoEnds = o.via === "countdown" && st.autoReset === "midnight" && !st.rules?.length;
  closes.set(id, s.userId ?? "");
  if (closes.size > 10) closes.delete(closes.keys().next().value!);
  try {
    if (!autoEnds) await slot.reset(o.reset ?? (() => resetTodos()), id);
    if (key && mark && on) {
      const k = key;
      let prev: CdAns = {};
      await saveSettings((cur2) => { prev = cleanAns(cur2?.cdAns); return { cdAns: answer(prev, k, "yes", now()) }; });
      answered.set(id, { key: k, mark, prev });
      if (answered.size > 10) answered.delete(answered.keys().next().value!);
      doneKeys.add(mark);
    }
    if (key && eodGate.get() === key) eodGate.set(null);
    return autoEnds ? told({ id, ok: true, msg: null, at: now(), via: o.via, skipped: true }) : publish({ id, ok: true, msg: null, at: now(), via: o.via });
  } catch (e) {
    return publish({ id, ok: false, msg: words(e), at: now(), via: o.via });
  }
}

/** Undo of a day close (the Undo entry, Cmd+Z): the Reset taken back, and the countdown's answer too while it is still the one
 *  this close saved (so the day is today again and the card can ask again). In the lane: after the close it undoes has
 *  finished, and before any End day pressed after it. */
export function undoEndDay(id?: string): Promise<void> {
  last = null;   // an End day asked after this Undo is a close of its own
  const who = vaultStore.get().userId ?? "";
  return inLane(() => undoNow(id, who));
}
async function undoNow(id: string | undefined, who: string): Promise<void> {
  // A close made on another account (someone else signed in on this page since): its Undo is not this vault's to run.
  const owner = vaultStore.get().userId ?? "";
  if (owner !== who) return;
  const whose = id ? closes.get(id) : undefined;
  if (whose !== undefined && whose !== owner) return;
  await slot.undo(id);
  const a = id ? answered.get(id) : undefined;
  if (!a || !a.mark.startsWith(`${owner}|`)) return;
  answered.delete(id!);
  doneKeys.delete(a.mark);
  await saveSettings((cur) => {
    const now = vaultStore.get();
    if (now.status !== "unlocked" || (now.userId ?? "") !== owner) return null;
    const ans = cleanAns(cur?.cdAns);
    return answeredYes(ans, a.key) ? { cdAns: { ...a.prev, ...(ans.rem ? { rem: ans.rem } : {}) } } : null;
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
export function _resetEndDayForTests() { lane = Promise.resolve(); last = null; doneKeys.clear(); answered.clear(); closes.clear(); eodStore.set(null); eodGate.set(null); }
