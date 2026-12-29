// Master 1.88 Lullaby. The developer: one Sleep button, two modes. "Sleep" (quiet: the screen stays as it is, Master goes quiet, no
// alarm unless your own alarms ring) and "Sleep mode + Night light" (the existing full screen Sleep mode, V1.40). Both
// ask how long or what time you wake, check the meetings inside that window (okay to miss it, or wake before it),
// silence Master everywhere and, on a Mac, mute it, stretch the restart timer and (AI answer Yes) keep it awake on a power
// cut. Wake up (or the wake time) ends it and shows "You slept for X".
// This file holds the pure rules every device copies (the Mac's Swift copies the numbers with a test that they
// match), the synced shapes (OpenSleep.lull in the Fitness record, SleepModePrefs.last in the settings), the cards the
// page hands the Mac island (LullCard, WakeCard) and every word (LULL_WORDS). No vault, no clock, no DOM.
// The contract: ~/Projects/ps-handover-notes/v188/contract.md (D1 to D12).
import { meetKey } from "./meethide.ts";
import { occurrenceId, reminderEvents } from "./meetingreminder.ts";
import { nextAt, planLook, type PlanLook, type SleepLook } from "./sleepmode.ts";
import { addDay, byDay, dayIn, fmtMins, sleepMins, weekStats, type SleepLog } from "./sleep.ts";
import { planOf, type SentryPlan, type SentryPrefs } from "./sentry.ts";
import type { CalEvent, Settings } from "./model";

export { meetKey };

// ---------- the numbers (Swift copies these) ----------
export const BUFFER_H = 4;            // the restart timer covers the sleep plus this many hours after the wake time
export const MAX_RESTART_H = 72;      // never stretch the restart timer past this
export const ADJUST_LEAD_MIN = 30;    // No to a meeting: wake this long before it
export const ADJUST_STEP_MIN = 5;     // rounded down to this
export const TOO_SOON_MIN = 15;       // an adjusted wake time closer than this is too soon
export const SKIP_MAX = 20;           // meetings answered Yes, at most
export const MEET_AHEAD_H = 24;       // the card carries the meetings of the next 24 hours
export const DURATIONS: readonly number[] = [20, 30, 45, 60, 90, ...Array.from({ length: 11 }, (_, i) => (i + 2) * 60)];   // minutes
export const PICK_DEF: LullPick = { mode: "quiet", how: "for", mins: 480, at: "07:00", ai: false };   // D12: first time Sleep, 8 h
const MIN = 60_000, HOUR = 3_600_000;

// ---------- the synced shapes ----------
export type LullMode = "quiet" | "night";
export type LullFrom = "mac" | "phone" | "web";
/** On the open sleep (OpenSleep.lull, the Fitness record, synced and encrypted). Absent: a classic Sleep mode sleep. */
export interface Lull {
  v: 1;
  mode: LullMode;        // "quiet": Sleep, "night": Sleep mode + Night light
  until: string;         // ISO: the planned wake time
  ai: boolean;           // the AI answer (false when not asked)
  skip: string[];        // meeting keys answered Yes (meetKey), at most SKIP_MAX
  from: LullFrom;        // where it was started
}
/** The chooser's pre selection (SleepModePrefs.last). */
export interface LullLast { mode?: LullMode; how?: "for" | "until"; mins?: number; at?: string; ai?: boolean }
export interface LullPick { mode: LullMode; how: "for" | "until"; mins: number; at: string; ai: boolean }
export interface LullMeeting { key: string; title: string; start: number }

const okClock = (s: unknown): s is string => typeof s === "string" && /^([01]\d|2[0-3]):[0-5]\d$/.test(s);
const okMode = (v: unknown): v is LullMode => v === "quiet" || v === "night";
const okFrom = (v: unknown): v is LullFrom => v === "mac" || v === "phone" || v === "web";
const okKey = (v: unknown): v is string => typeof v === "string" && v.length > 0 && v.length <= 400;
const okIso = (v: unknown): v is string => typeof v === "string" && v.length <= 40 && Number.isFinite(Date.parse(v));

/** The skip list as stored: keys only, no repeats, at most SKIP_MAX. */
export function cleanSkip(v: unknown): string[] {
  if (!Array.isArray(v)) return [];
  const out: string[] = [];
  for (const k of v) if (okKey(k) && !out.includes(k)) { out.push(k); if (out.length === SKIP_MAX) break; }
  return out;
}
/** A Lull from any device, checked. Null when it is not one (then the sleep is a classic one). */
export function cleanLull(v: unknown): Lull | null {
  if (!v || typeof v !== "object") return null;
  const o = v as Record<string, unknown>;
  if (o.v !== 1 || !okMode(o.mode) || !okIso(o.until)) return null;
  return { v: 1, mode: o.mode, until: new Date(Date.parse(o.until)).toISOString(), ai: o.ai === true, skip: cleanSkip(o.skip), from: okFrom(o.from) ? o.from : "web" };
}
/** SleepModePrefs.last, checked (cleanSleepMode keeps it). Undefined when there is nothing worth keeping. */
export function cleanLast(v: unknown): LullLast | undefined {
  if (!v || typeof v !== "object") return undefined;
  const o = v as Record<string, unknown>, out: LullLast = {};
  if (okMode(o.mode)) out.mode = o.mode;
  if (o.how === "for" || o.how === "until") out.how = o.how;
  if (typeof o.mins === "number" && DURATIONS.includes(o.mins)) out.mins = o.mins;
  if (okClock(o.at)) out.at = o.at;
  if (typeof o.ai === "boolean") out.ai = o.ai;
  return Object.keys(out).length ? out : undefined;
}
/** The chooser's pre selection: the last one, the defaults for anything missing (D12). */
export function pickOf(last: LullLast | null | undefined): LullPick {
  const l = cleanLast(last) ?? {};
  return { mode: l.mode ?? PICK_DEF.mode, how: l.how ?? PICK_DEF.how, mins: l.mins ?? PICK_DEF.mins, at: l.at ?? PICK_DEF.at, ai: l.ai ?? PICK_DEF.ai };
}
/** What to remember after a confirmed sleep. */
export const lastOf = (p: LullPick): LullLast => ({ mode: p.mode, how: p.how, mins: p.mins, at: p.at, ai: p.ai });
/** Gate 2 (Astra 10, Fable 5): the last pick lives in its own top level field of the account's settings record (sealed
 *  in the owner's vault like every setting). A 1.87 save writes only the keys it changes over the stored record, so it
 *  keeps a field it does not know; inside sleepMode it was lost, because 1.87 writes that whole record without it. */
export const LAST_FIELD = "lullLast";
const asObj = (v: unknown): Record<string, unknown> | null => (v && typeof v === "object" && !Array.isArray(v) ? v as Record<string, unknown> : null);
/** The last pick in these settings: lullLast, else where 1.88 test builds kept it (sleepMode.last, moved on the next save). */
export function lastFromSettings(st: unknown): LullLast | undefined {
  const o = asObj(st) ?? {};
  return cleanLast(o[LAST_FIELD]) ?? cleanLast(asObj(o.sleepMode)?.last);
}
/** The settings patch that keeps `last` in lullLast, taking an old sleepMode.last out in the same write (every other
 *  sleepMode field goes back as stored). Null: nothing to write. */
export function lastPatch(cur: unknown, last: LullLast): Record<string, unknown> | null {
  const o = asObj(cur) ?? {}, sm = asObj(o.sleepMode);
  const next = cleanLast(last);
  if (!next) return null;
  const moved = !!sm && "last" in sm;
  if (!moved && JSON.stringify(cleanLast(o[LAST_FIELD])) === JSON.stringify(next)) return null;
  const out: Record<string, unknown> = { [LAST_FIELD]: next };
  if (moved) { const rest = { ...sm }; delete rest.last; out.sleepMode = rest; }
  return out;
}

// ---------- times ----------
/** The planned wake time of a pick: now plus the duration, or the next HH:MM after now on this device's clock. */
export function untilOf(p: Pick<LullPick, "how" | "mins" | "at">, now: number, tz: string): number {
  if (p.how === "until") { const t = nextAt(p.at, now, tz); if (t != null) return t; }
  return now + (DURATIONS.includes(p.mins) ? p.mins : PICK_DEF.mins) * MIN;
}
/** D1: a meeting is inside when it starts at or after the moment Sleep is confirmed and before the wake time. */
export const inWindow = (m: { start: number }, now: number, until: number): boolean => m.start >= now && m.start < until;
/** D2: the wake time offered for meetings answered No: ADJUST_LEAD_MIN before the earliest, rounded down to
 *  ADJUST_STEP_MIN. "soon" when that is under TOO_SOON_MIN from now (the pop up then offers only Cancel or Yes).
 *  Null when no meeting was answered No. */
export function adjustedWake(no: readonly { start: number }[], now: number): number | "soon" | null {
  if (!no.length) return null;
  const first = Math.min(...no.map((m) => m.start));
  const step = ADJUST_STEP_MIN * MIN;
  const at = Math.floor((first - ADJUST_LEAD_MIN * MIN) / step) * step;
  return at - now < TOO_SOON_MIN * MIN ? "soon" : at;
}
/** D9: the restart timer for this sleep, in minutes, from the current one T (0: Off). Off stays Off; a timer that
 *  already covers the sleep plus BUFFER_H stays; else it grows to cover it, never past MAX_RESTART_H. */
export function restartMinutes(t: number, now: number, until: number): number {
  if (!(t > 0)) return 0;
  const needed = Math.ceil((until + BUFFER_H * HOUR - now) / MIN);
  return needed > t ? Math.min(needed, MAX_RESTART_H * 60) : t;
}

// ---------- is a Lullaby sleep open ----------
type OpenLike = { at?: unknown; woke?: unknown; lull?: unknown } | null | undefined;
/** The open sleep's Lull while it counts (D4: every device drops Master alerts while it does): not woken, and not past its
 *  wake time (quiet: D5 ends it there) or past the wake time plus BUFFER_H (Night light: nobody pressed Wake up; the
 *  alerts come back rather than stay quiet forever). Null: no Lullaby sleep. */
export function lullOpen(o: OpenLike, now: number): Lull | null {
  if (!o || o.woke) return null;
  const l = cleanLull(o.lull);
  if (!l) return null;
  const until = Date.parse(l.until);
  return now < until + (l.mode === "night" ? BUFFER_H * HOUR : 0) ? l : null;
}
// ---------- the deadlines (coordinator ruling, Gate 2 Astra 9 and Fable 4; every device keeps the same ones) ----------
// A quiet Sleep ends at its wake time for everything. A Night light sleep nobody woke from (Gate 1 decision 5):
// - meeting reminders for meetings NOT on the skip list come back at the wake time (the person may have moved the wake
//   time for one of them: it must ring);
// - meetings on the skip list stay silent until the sleep ends or the wake time plus BUFFER_H (skipNow);
// - every other Master alert (Master notifications and cards that sound, the 15 minute reminders and their pushes, the gym ring
//   and its reminders, timed plays) comes back at the wake time plus BUFFER_H;
// - the Mac's own sound comes back at the wake time (the Mac's LullCore hush).
/** Until when (ms) Master alerts other than meeting reminders stay quiet, or 0 when they do not now. */
export function lullAlertsUntil(o: OpenLike, now: number): number {
  const l = lullOpen(o, now);
  if (!l) return 0;
  const u = Date.parse(l.until) + (l.mode === "night" ? BUFFER_H * HOUR : 0);
  return now < u ? u : 0;
}
/** Until when (ms) meeting reminders for meetings not on the skip list stay quiet (the wake time), or 0. */
export function lullMeetUntil(o: OpenLike, now: number): number {
  const l = lullOpen(o, now);
  if (!l) return 0;
  const u = Date.parse(l.until);
  return now < u ? u : 0;
}
/** D4 for meeting reminders: quiet from Sleep until the wake time in both modes. After it only the silenced meetings
 *  stay dropped (skipNow), so a Night light sleep nobody woke from never swallows the meeting the wake time moved for. */
export function lullQuiet(o: OpenLike, now: number): boolean {
  return lullMeetUntil(o, now) > 0;
}
/** D4 for every other Master alert: quiet until lullAlertsUntil (Night light: the wake time plus BUFFER_H). */
export function lullAlertQuiet(o: OpenLike, now: number): boolean {
  return lullAlertsUntil(o, now) > 0;
}
/** Which deadline the page's own meeting cards follow (src/meetwatch.ts): "meetings" when every card is a "10 minutes
 *  before" reminder, "alerts" as soon as one is another kind (booked, can't make it, a message). */
export function meetCardHush(cards: readonly { sound?: unknown }[]): "alerts" | "meetings" {
  return cards.length > 0 && cards.every((c) => c.sound === "soon") ? "meetings" : "alerts";
}
/** D3: the meeting keys every device's reminder plan drops right now. */
export function skipNow(o: OpenLike, now: number): ReadonlySet<string> {
  const l = lullOpen(o, now);
  return new Set(l ? l.skip : []);
}
/** D5: a quiet sleep whose wake time has come ends by itself. */
export function quietDue(o: OpenLike, now: number): boolean {
  if (!o || o.woke) return false;
  const l = cleanLull(o.lull);
  return !!l && l.mode === "quiet" && now >= Date.parse(l.until);
}

// ---------- the Mac's answers ----------
/** `how` and `mins` are optional extras (the island may send them so the next pre selection remembers "For 8 h"). */
export interface LullGo { mode: LullMode; until: number; ai: boolean; skip: string[]; how?: "for" | "until"; mins?: number; sid?: string }
/** The island's `go|<json>` (or the page's own chooser): checked. The wake time must be ahead and within a day. */
export function readGo(v: unknown, now: number): LullGo | null {
  let o: unknown = v;
  if (typeof v === "string") { try { o = JSON.parse(v); } catch { return null; } }
  if (!o || typeof o !== "object") return null;
  const x = o as Record<string, unknown>;
  const until = typeof x.until === "number" ? x.until : typeof x.until === "string" ? Date.parse(x.until) : NaN;
  if (!okMode(x.mode) || !Number.isFinite(until) || until <= now || until > now + (MEET_AHEAD_H * 60 + 5) * MIN) return null;
  return { mode: x.mode, until, ai: x.ai === true, skip: cleanSkip(x.skip),
    ...(x.how === "for" || x.how === "until" ? { how: x.how } : {}), ...(typeof x.mins === "number" && DURATIONS.includes(x.mins) ? { mins: x.mins } : {}),
    ...(okSid(x.sid) ? { sid: x.sid } : {}) };
}
const okSid = (v: unknown): v is string => typeof v === "string" && v.length > 0 && v.length <= 64 && /^[A-Za-z0-9_-]+$/.test(v);
/** One `lull` island action id: go (with its json), cancel, or setup (Gate 2: "setup|<session>"). */
export function readAction(id: unknown, now: number): { act: "go"; go: LullGo } | { act: "cancel" } | { act: "setup"; sid?: string } | null {
  if (typeof id !== "string" || id.length > 20_000) return null;
  if (id === "cancel") return { act: "cancel" };
  if (id === "setup") return { act: "setup" };
  if (id.startsWith("setup|")) { const sid = id.slice(6); return okSid(sid) ? { act: "setup", sid } : null; }
  if (id.startsWith("go|")) { const go = readGo(id.slice(3), now); return go ? { act: "go", go } : null; }
  return null;
}

// ---------- Gate 2 (Astra 4): the island's chooser and wake card belong to one unlock of one owner ----------
// The Mac's main page keeps a session exactly like the bedtime card's (core/bedcheck.ts bedSessionFor: who is in the vault,
// and a random id minted at each unlock). It tells the island with {type:"lull:close", sid} whenever the session changes,
// and {type:"lull:close", drop: true} on a lock, a client or a sign out. The island stamps each card with the session it
// was opened in, drops a chooser or a wake card (on screen, waiting or queued) the moment the session changes or drops, opens
// none without a session, and names the session in "go" and "setup". The page acts only on an answer from this session.
// This is about the cards only: it never sends lull:apply, so an unknown sleep state still never unmutes anything.
export type LullSession = { who: string; sid: string } | null;
/** What the island hears when the session changes (never a lull:apply). */
export function lullSessionMsg(ses: LullSession): { type: "lull:close"; sid?: string; drop?: true } {
  return ses ? { type: "lull:close", sid: ses.sid } : { type: "lull:close", drop: true };
}
/** An island answer counts only for the session it names, and only while that session is the current one. */
export function actionInSession(sid: string | undefined, ses: LullSession): boolean {
  return !!ses && !!sid && sid === ses.sid;
}
// Gate 2 round 2 (Astra 5): a card names the unlock its CONTENTS came from, so a card the Tab list built from the mirror
// of one owner can never open as another's. The main page names its own session; the Tab list the session the main page
// named in the same mirror state its meetings, settings and nights came from (master.ts lullSid). The island shows a card only
// while that is its current session (ps-mac LullIslandCore.fromSession) and names it in go and setup.
/** A session id from a message or the mirror state, checked (null: none). */
export const lullOriginSid = (v: unknown): string | null => (okSid(v) ? v : null);
export const lullOpenMsg = (card: LullCard, sid: string) => ({ type: "lull:open" as const, card, sid });
export const lullWokeMsg = (card: WakeCard, sid: string) => ({ type: "lull:woke" as const, card, sid });
/** The island's rule: a card counts only for the session it names, and only while that is the current session. */
export function cardFromSession(sid: unknown, now: string | null): boolean {
  const s = lullOriginSid(sid);
  return !!s && !!now && s === now;
}
/** The Lull saved on the open sleep. Started on the phone or web the AI answer is never asked (D7): false. */
export const makeLull = (g: LullGo, from: LullFrom): Lull =>
  ({ v: 1, mode: g.mode, until: new Date(g.until).toISOString(), ai: from === "mac" ? g.ai : false, skip: cleanSkip(g.skip), from });
/** D6: Night light's wake time becomes the sleep's "Wake me up in" timer, in whole minutes from now (at least 1). */
export const timerMins = (until: number, now: number): number => Math.max(1, Math.round((until - now) / MIN));

// ---------- the meetings ----------
type MeetSettings = Pick<Settings, "meetHidden" | "calChoices" | "meetingTitleKeywords" | "privateMode">;
/** The meetings of the next MEET_AHEAD_H hours that would ring a reminder (the same rules as the reminders: hidden,
 *  all day, cancelled, declined and non meeting calendars never count), soonest first, title masked in Private mode. */
export function lullMeetings(events: readonly CalEvent[], st: MeetSettings, now: number): LullMeeting[] {
  const ring = new Map(reminderEvents(events, st, now).map((r) => [r.id, r]));
  const out: LullMeeting[] = [];
  const seen = new Set<string>();
  for (const e of events) {
    if (!e.id || !e.start || e.allDay) continue;
    const start = Date.parse(e.start);
    if (!(start >= now && start < now + MEET_AHEAD_H * HOUR)) continue;
    const key = meetKey(e), r = ring.get(occurrenceId(e, start));
    if (!r || seen.has(key) || !okKey(key)) continue;
    seen.add(key);
    out.push({ key, title: st.privateMode ? "Meeting" : r.title, start });
  }
  return out.sort((a, b) => a.start - b.start).slice(0, 40);
}

// ---------- words (drafts for the developer's yes; no dashes) ----------
export const LULL_WORDS = {
  // The button (SleepRow, the Mac top menu, the hamburger)
  button: "Sleep",
  wakeButton: "Wake up",
  tipLine: "Sleep, or Sleep mode with Night light. Right click for its settings.",
  navLine: "Sleep, or Sleep mode with Night light.",
  navWakeLine: "Ends your sleep and shows how long you slept.",
  // The chooser
  title: "Time to sleep",
  sleepTitle: "Sleep",
  sleepBullets: ["Your screen stays as it is", "Master goes quiet on every device", "No alarm unless your own alarms ring"],
  nightTitle: "Sleep mode + Night light",
  nightBullets: ["Full screen clock in your own look", "Your alarm rings at the wake time", "Master goes quiet on every device"],
  pick: "Choose",
  next: "Next",
  back: "Back",
  cancel: "Cancel",
  go: "Sleep now",
  howLong: "How long?",
  wakeAt: "Wake at",
  forTab: "For",
  untilTab: "Until",
  wakeLine: "Wake at {time}",
  meetTitle: "{n} meetings while you sleep",
  meetTitleOne: "1 meeting while you sleep",
  meetAsk: "Okay to miss it?",
  meetYes: "Yes, silence it",
  meetNo: "No",
  meetMoved: "Wake at {time} instead",
  meetSoon: "{title} is too soon to wake for",
  aiTitle: "Is AI working in the background?",
  aiYes: "Yes",
  aiNo: "No",
  aiLine: "Yes keeps your Mac awake if the charger goes.",
  helperTitle: "Your restart timer cannot be moved",
  helperLine: "The Master helper is not working, so your Mac may restart while you sleep.",
  helperSetup: "Set up",
  helperAnyway: "Sleep anyway",
  hours: "{n} h",
  mins: "{n} min",
  // Website and iOS web app only
  webMute: "This page cannot mute your Mac.",
  webSentry: "This page cannot turn on Sentry mode.",
  // While asleep (the row)
  asleepUntil: "Asleep until {time}",
  // The wake card
  slept: "You slept for {dur}",
  lastNight: "Last night {dur}",
  average: "Average {dur}",
  close: "Close",
} as const;
export type LullWords = typeof LULL_WORDS;
export const fill = (s: string, v: Record<string, string | number>): string => s.replace(/\{(\w+)\}/g, (m, k: string) => (k in v ? String(v[k]) : m));

// ---------- the cards ----------
/** The chooser card (Mac: lull:open; elsewhere the page draws it from the same data). */
export interface LullCard { id: string; words: LullWords; look: PlanLook; pick: LullPick; meetings: LullMeeting[]; now: number; tz: string; durations: number[] }
export function lullCard(o: { id: string; look: SleepLook; masterBase?: string | null; last?: LullLast | null; events: readonly CalEvent[]; st: MeetSettings; now: number; tz: string }): LullCard {
  return { id: o.id, words: LULL_WORDS, look: planLook(o.look, o.masterBase), pick: pickOf(o.last), meetings: lullMeetings(o.events, o.st, o.now),
    now: o.now, tz: o.tz, durations: [...DURATIONS] };
}
/** "1 h 30", "8 h", "45 min" from the words (so every device writes a duration the same way). */
export function durText(m: number): string {
  const r = Math.max(0, Math.round(m)), h = Math.floor(r / 60), mi = r % 60;
  if (!h) return fill(LULL_WORDS.mins, { n: mi });
  return mi ? `${fill(LULL_WORDS.hours, { n: h })} ${String(mi).padStart(2, "0")}` : fill(LULL_WORDS.hours, { n: h });
}
export const cardId = (now: number, rnd: number): string => `l${now.toString(36)}${Math.floor(rnd * 1e6).toString(36)}`;

/** D11: "You slept for X", then last night (when it is not this sleep), the average of 7 nights and the recent nights
 *  (the last 7 days, oldest first, 0 for a night with nothing logged). `logs`: the Sleep log, this sleep included
 *  when it was logged. */
export interface WakeCard { id: string; words: { title: string; lines: string[]; close: string }; nights: { day: string; mins: number }[] }
export function wokeCard(o: { id: string; mins: number; woke: number; tz: string; logs: Iterable<SleepLog> | Map<string, SleepLog>; target: number }): WakeCard {
  const days = o.logs instanceof Map ? o.logs : byDay(o.logs);
  const today = dayIn(o.woke, o.tz);
  const lines: string[] = [];
  const last = days.get(today);
  if (last && Math.abs(sleepMins(last) - o.mins) > 1) lines.push(fill(LULL_WORDS.lastNight, { dur: fmtMins(sleepMins(last)) }));
  const avg = weekStats(days, today, o.target).avg;
  if (avg != null) lines.push(fill(LULL_WORDS.average, { dur: fmtMins(avg) }));
  const nights = Array.from({ length: 7 }, (_, i) => addDay(today, i - 6)).map((day) => { const l = days.get(day); return { day, mins: l ? sleepMins(l) : 0 }; });
  return { id: o.id, words: { title: fill(LULL_WORDS.slept, { dur: fmtMins(o.mins) }), lines, close: LULL_WORDS.close }, nights };
}

// ---------- the bridge (exact shapes, contract "Bridge messages") ----------
/** The contract's rule (11 Dec, from the phone stream): no lull:apply at all until this page has really read the open
 *  sleep: the vault unlocked, signed in, and synced at least once (or a local first vault). A locked vault, a signed out
 *  page or a first load says nothing, so a restart in the night never brings alerts or the volume back early. */
export function applyKnown(s: { status?: unknown; userId?: unknown; lastSync?: unknown; local?: unknown } | null | undefined): boolean {
  return !!s && s.status === "unlocked" && typeof s.userId === "string" && !!s.userId && s.userId !== "dev"
    && (typeof s.lastSync === "string" || (!!s.local && typeof s.local === "object"));
}
/** lull:apply for the Mac and the phone: idempotent; null lull restores everything. `alarms`: the person's own wake
 *  alarms still ring (always true: D4 keeps them; carried so a shell never guesses). `sentry` (Mac, only with an AI
 *  Yes): the person's Sentry mode settings, the restart time being the sleep's own (restartSleepH); the Mac ignores
 *  lowStop here and stretches the restart itself (D8, D9). */
export type LullApply = { type: "lull:apply"; lull: Lull | null; wakeAt: number | null; alarms: boolean; sentry?: SentryPlan };
export function applyMsg(o: OpenLike, now: number, sentry?: SentryPrefs | null): LullApply {
  const l = lullOpen(o, now);
  return { type: "lull:apply", lull: l, wakeAt: l ? Date.parse(l.until) : null, alarms: true,
    ...(l?.ai && sentry ? { sentry: { ...planOf(sentry), restartH: sentry.restartSleepH } } : {}) };
}
