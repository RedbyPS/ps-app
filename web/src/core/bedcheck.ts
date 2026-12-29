// Master 1.87 bedtime check-in (the developer, 9 Dec 2026): when the end of day reminder ("End day now?", core/daycount.ts) is snoozed for the
// third time in one evening AND the person has gone to bed late 3 or more evenings in a row, a check-in comes out of the island:
// "You've been going to bed late", by how much on average over that streak, with "I know what I'm doing" (then type yes) and
// "I will go to bed right now". Neither button ends the day or changes anything else. Pure rules only (tests/bedcheck.test.ts).
//
// What "went to bed late" means here:
//  - Bedtime is the end of day the countdown runs to (Settings, Countdown text, Day ends: the reset time by default, or a time
//    every day, or a time for each day), in its own zone. With the countdown off there is no bedtime and nothing shows.
//  - Going to bed is the moment that end of day was really ended: End day (the sunset button, the docked Reset) or Yes on
//    "End day now?" (src/endday.ts closeDay). An automatic Reset is not going to bed.
//  - An evening is late when it was ended more than 5 minutes after its bedtime. Ended earlier, on time or within 5 minutes: not
//    late. The streak counts evenings back from last night, one bedtime after another; the first evening that was not late, or
//    that has no record of being ended, stops it ("only when the data is solid": a gap is never guessed). Tonight is not counted.
//  - The average is the mean lateness of the evenings in the streak.
//
// Where the history comes from (Rewind, src/core/rewind.ts, was looked at first: it keeps no end of day or bedtime times, only the
// first and last active minute of each calendar day per device, which cannot see past midnight; it is also never read back before
// 1 January, and an older build's merge drops fields it does not know):
//  1. settings.bedLog (new in 1.87): per end of day, when it was ended, how many times it was snoozed, and whether this check-in
//     showed. Written inside the settings saves the close and the snooze already make, so it adds no record and no extra upload.
//  2. Before 1.87 left anything there, the day log's Reset stamp (kind "daylog", missedAt, written by every Reset while Fuller task
//     history is on) and settings.lastResetAt, already on the device. Only while the automatic Reset is off (its stamps cannot be
//     told apart from a person's End day), and only near the bedtime (2 hours before to 8 hours after).
import { prevEnd, type CdPrefs } from "./daycount.ts";

export const BED = {
  /** Snoozes in one evening before the check-in may show. */
  snoozes: 3,
  /** Late evenings in a row needed. */
  need: 3,
  /** Ended within this long after the bedtime is on time. */
  graceMs: 5 * 60_000,
  /** How many evenings back the streak looks at most. */
  lookBack: 14,
  /** Nights kept in settings.bedLog (the newest). */
  keep: 21,
  /** A night's record belongs to the bedtime within this long of it (a bedtime moved meanwhile still matches its night). */
  matchMs: 12 * 3_600_000,
  /** The older stamps (the day log's Reset stamp, lastResetAt) count for a bedtime from this long before it to this long after. */
  fromMs: 2 * 3_600_000,
  toMs: 8 * 3_600_000,
} as const;

/** One evening: c, when its end of day was ended (ms); n, how many times it was snoozed; s, the check-in showed; u (Master 1.88), the
 *  closes an Undo of End day took back, so no copy of the log brings one back (review finding 10). */
export interface BedNight { c?: number; n?: number; s?: 1; u?: number[] }
/** How many undone closes a night remembers. */
const UNDONE_KEEP = 4;
/** Keyed by the end of day (ISO), the same key as settings.cdAns.end. */
export type BedLog = Record<string, BedNight>;

const ISO = /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(\.\d{3})?Z$/;
const okKey = (k: string) => k.length <= 40 && ISO.test(k) && Number.isFinite(Date.parse(k));
const okTs = (v: unknown): v is number => typeof v === "number" && Number.isFinite(v) && v > 0;

/** A stored log read safely: bad keys and values are dropped, at most `keep` nights (the newest). Unknown fields on a night are
 *  kept (a newer build's). */
export function cleanBedLog(v: unknown): BedLog {
  const out: BedLog = {};
  if (!v || typeof v !== "object" || Array.isArray(v)) return out;
  for (const [k, x] of Object.entries(v as Record<string, unknown>)) {
    if (!okKey(k) || !x || typeof x !== "object" || Array.isArray(x)) continue;
    const o = x as Record<string, unknown>;
    const night: BedNight & Record<string, unknown> = { ...o };
    delete night.c; delete night.n; delete night.s; delete night.u;
    const u = Array.isArray(o.u) ? [...new Set(o.u.filter(okTs).map(Math.round))].slice(-UNDONE_KEEP) : [];
    if (u.length) night.u = u;
    if (okTs(o.c) && !u.includes(Math.round(o.c))) night.c = Math.round(o.c);   // a close an Undo took back stays gone
    if (typeof o.n === "number" && Number.isFinite(o.n) && o.n > 0) night.n = Math.min(99, Math.round(o.n));
    if (o.s === 1 || o.s === true) night.s = 1;
    out[new Date(Date.parse(k)).toISOString()] = night;
  }
  return prune(out);
}
function prune(l: BedLog): BedLog {
  const keys = Object.keys(l).sort();
  if (keys.length <= BED.keep) return l;
  return Object.fromEntries(keys.slice(-BED.keep).map((k) => [k, l[k]]));
}
/** Two copies into one, whichever came first (two devices, a save that crossed a download): the first close wins, the most snoozes
 *  win, a check-in shown on either stays shown. Merging a copy with itself changes nothing. */
export function mergeBedLog(a: unknown, b: unknown): BedLog {
  const x = cleanBedLog(a), y = cleanBedLog(b);
  const out: BedLog = { ...x };
  for (const [k, q] of Object.entries(y)) {
    const p = out[k];
    if (!p) { out[k] = q; continue; }
    const m: BedNight = { ...q, ...p };
    const u = [...new Set([...(q.u ?? []), ...(p.u ?? [])])].sort((i, j) => i - j).slice(-UNDONE_KEEP);
    if (u.length) m.u = u; else delete m.u;
    const cs = [p.c, q.c].filter((c): c is number => c !== undefined && !u.includes(c));
    if (cs.length) m.c = Math.min(...cs); else delete m.c;
    if (p.n !== undefined || q.n !== undefined) m.n = Math.max(p.n ?? 0, q.n ?? 0);
    if (p.s || q.s) m.s = 1;
    out[k] = m;
  }
  return prune(out);
}
const iso = (k: string) => (Number.isFinite(Date.parse(k)) ? new Date(Date.parse(k)).toISOString() : null);

/** One more snooze of the end of day `key` (ISO). */
export function bedSnooze(log: unknown, key: string): BedLog {
  const l = cleanBedLog(log), k = iso(key);
  if (!k) return l;
  return prune({ ...l, [k]: { ...l[k], n: Math.min(99, (l[k]?.n ?? 0) + 1) } });
}
/** The end of day `key` was ended at `at`. A night already ended keeps its first close. */
export function bedClose(log: unknown, key: string, at: number): BedLog {
  const l = cleanBedLog(log), k = iso(key);
  if (!k || !okTs(at) || l[k]?.c !== undefined) return l;
  return prune({ ...l, [k]: { ...l[k], c: Math.round(at) } });
}
/** Master 1.88 (review finding 10): Undo of End day takes back the close that End day wrote (`at`), and only that one: snoozes, the
 *  shown mark and a close made elsewhere stay. It is remembered as undone, so an older copy of the log never brings it back. */
export function bedUnclose(log: unknown, key: string, at: number): BedLog {
  const l = cleanBedLog(log), k = iso(key);
  if (!k || !okTs(at)) return l;
  const at0 = Math.round(at), night: BedNight = { ...l[k] };
  night.u = [...new Set([...(night.u ?? []), at0])].sort((i, j) => i - j).slice(-UNDONE_KEEP);
  if (night.c === at0) delete night.c;
  return prune({ ...l, [k]: night });
}
/** The check-in showed for the end of day `key`. */
export function bedSeen(log: unknown, key: string): BedLog {
  const l = cleanBedLog(log), k = iso(key);
  if (!k) return l;
  return prune({ ...l, [k]: { ...l[k], s: 1 } });
}
export const snoozesOf = (log: unknown, key: string) => { const k = iso(key); return k ? cleanBedLog(log)[k]?.n ?? 0 : 0; };
export const seenOf = (log: unknown, key: string) => { const k = iso(key); return !!k && cleanBedLog(log)[k]?.s === 1; };

// ---------- the late streak ----------
export interface StreakIn {
  log: unknown;
  /** The older stamps of a Reset (ms): the day log's missedAt and settings.lastResetAt. */
  stamps: number[];
  /** The automatic Reset is on: the older stamps are not used. */
  autoReset: boolean;
  /** The countdown's prefs as the clock reads them (core/daycount.ts cdEffective) and its zone. */
  prefs: Pick<CdPrefs, "mode" | "at" | "days">;
  tz: string;
  /** Tonight's end of day (ms): the one being snoozed. Only the evenings before it count. */
  tonight: number;
}
export interface Streak { nights: number; avgMin: number; lateMin: number[] }

/** The bedtimes before tonight, newest first, at most `lookBack`. */
export function bedtimesBefore(p: StreakIn["prefs"], tz: string, tonight: number, n: number = BED.lookBack): number[] {
  const out: number[] = [];
  let at = tonight;
  for (let i = 0; i < n; i++) {
    const e = prevEnd(p, tz, at - 1);
    if (e === null || e >= at) break;
    out.push(e);
    at = e;
  }
  return out;
}

/** How late each evening before tonight was, newest first, until the first one that was not late or has no record. */
export function lateStreak(i: StreakIn): Streak {
  const log = cleanBedLog(i.log);
  const nights = Object.entries(log).map(([k, v]) => ({ at: Date.parse(k), c: v.c })).filter((x) => x.c !== undefined);
  const stamps = i.autoReset ? [] : i.stamps.filter(okTs).sort((a, b) => a - b);
  const late: number[] = [];
  const beds = bedtimesBefore(i.prefs, i.tz, i.tonight);
  // Each record and each stamp counts for one evening only (Gate 2, 9 Dec 2026: one late night must never fill two
  // evenings). A record keyed to one of these bedtimes belongs to that evening and no other.
  const own = new Set(beds), used = new Set<number>(), usedStamps = new Set<number>();
  for (const e of beds) {
    // Its own record first (keyed to this bedtime), else the nearest unused record within 12 hours that is not
    // another evening's own.
    let best: { at: number; c: number } | null = null;
    const exact = nights.find((x) => x.at === e);
    if (exact) best = { at: exact.at, c: exact.c! };
    else for (const x of nights) {
      if (used.has(x.at) || own.has(x.at) || Math.abs(x.at - e) >= BED.matchMs) continue;
      if (!best || Math.abs(x.at - e) < Math.abs(best.at - e)) best = { at: x.at, c: x.c! };
    }
    if (best) used.add(best.at);
    let lateMs: number | null = best ? best.c - best.at : null;
    if (lateMs === null) {
      // A stamp counts only for the bedtime nearest to it (tonight included), and never when it is the same close
      // as a record (within 10 minutes), which already counted for its own evening.
      const nearest = (t: number) => [i.tonight, ...beds].reduce((a, b) => (Math.abs(b - t) < Math.abs(a - t) ? b : a));
      const c = stamps.find((t) => !usedStamps.has(t) && t >= e - BED.fromMs && t < e + BED.toMs && nearest(t) === e &&
        !nights.some((x) => Math.abs(x.c! - t) < 10 * 60_000));
      if (c !== undefined) { usedStamps.add(c); lateMs = c - e; }
    }
    if (lateMs === null || lateMs <= BED.graceMs) break;
    late.push(Math.round(lateMs / 60_000));
  }
  const avgMin = late.length ? late.reduce((a, b) => a + b, 0) / late.length : 0;
  return { nights: late.length, avgMin, lateMin: late };
}

// ---------- the card ----------
/** Every word waits for the developer's approval (no em or en dashes). */
export const BED_WORDS = {
  title: "You've been going to bed late",
  line: (t: string, n: number) => `${t} past your bedtime on average, the last ${n} nights`,
  know: "I know what I'm doing",
  bed: "I will go to bed right now",
  type: "Type yes to carry on",
  hint: "yes",
} as const;
/** "13 minutes", "1 hour 20 minutes", "2 hours": whole minutes under an hour, to 5 minutes from an hour. */
export function lateWords(min: number): string {
  const r = min < 60 ? Math.max(1, Math.round(min)) : Math.round(min / 5) * 5;
  const h = Math.floor(r / 60), m = r % 60;
  const one = (x: number, w: string) => `${x} ${w}${x === 1 ? "" : "s"}`;
  if (h === 0) return one(m, "minute");
  return m === 0 ? one(h, "hour") : `${one(h, "hour")} ${one(m, "minute")}`;
}
/** The yes gate: "yes" in any case, spaces around it allowed. Anything else keeps the card. */
export const isYes = (s: unknown) => typeof s === "string" && s.trim().toLowerCase() === "yes";

export interface BedCard { key: string; title: string; line: string; know: string; bed: string; type: string; hint: string; nights: number; avgMin: number }
export interface BedIn extends StreakIn {
  /** The countdown is on and tonight's end of day is being asked about or snoozed (core/daycount.ts CdNow). */
  on: boolean;
  /** Tonight's end of day key (ISO), or null. */
  key: string | null;
}
/** The check-in to show now, or null: exactly the third snooze tonight, not shown yet tonight, and 3 or more late evenings in a row. */
export function bedCard(i: BedIn): BedCard | null {
  if (!i.on || !i.key) return null;
  const tonight = Date.parse(i.key);
  if (!Number.isFinite(tonight)) return null;
  // Only on the third snooze itself (Gate 2, 9 Dec 2026): never first on a later one.
  if (snoozesOf(i.log, i.key) !== BED.snoozes || seenOf(i.log, i.key)) return null;
  const s = lateStreak({ ...i, tonight });
  if (s.nights < BED.need) return null;
  const key = new Date(tonight).toISOString();
  return { key, title: BED_WORDS.title, line: BED_WORDS.line(lateWords(s.avgMin), s.nights), know: BED_WORDS.know, bed: BED_WORDS.bed,
    type: BED_WORDS.type, hint: BED_WORDS.hint, nights: s.nights, avgMin: Math.round(s.avgMin) };
}

// ---------- Master 1.88 (review finding 3): the card belongs to one unlock of one owner ----------
/** One unlock of one owner account: a random id the Mac gets with every bedtime message, and the cards sent in it. A lock,
 *  a client account or another account ends it; the next unlock starts a new one. */
export interface BedSession { who: string; sid: string; keys: string[] }
/** The session for who is in the vault now (`who`: the owner's account while unlocked, else null). */
export function bedSessionFor(cur: BedSession | null, who: string | null, mint: () => string): BedSession | null {
  if (!who) return null;
  return cur && cur.who === who ? cur : { who, sid: mint(), keys: [] };
}
/** What the Mac hears. No session (locked, a client, signed out): drop, so it takes away any card at once, on screen,
 *  waiting or held for 1Password or Signal. A session: the card (or none) with its session id; a new id means a new owner or
 *  a new unlock, and the Mac drops whatever it had from before. */
export function bedMessage(ses: BedSession | null, card: BedCard | null): { type: "bedCheck"; card: (BedCard & { sid: string }) | null; sid?: string; drop?: true } {
  if (!ses) return { type: "bedCheck", card: null, drop: true };
  if (card && !ses.keys.includes(card.key)) ses.keys = [...ses.keys, card.key].slice(-8);
  return { type: "bedCheck", card: card ? { ...card, sid: ses.sid } : null, sid: ses.sid };
}
/** The Mac's "shown|<end of day>|<session>": the end of day to mark shown, only for a card sent in this session (an older
 *  Mac sends no session id: the card must still have been sent in this one). Anything else: null, nothing saved. */
export function bedShownKey(id: unknown, ses: BedSession | null): string | null {
  const v = typeof id === "string" ? id.slice(0, 120) : "";
  const [act, key, sid] = v.split("|");
  if (act !== "shown" || !key || !Number.isFinite(Date.parse(key)) || !ses) return null;
  if (sid !== undefined && sid !== ses.sid) return null;
  return ses.keys.includes(key) ? key : null;
}
