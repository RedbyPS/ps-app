// Run: node --experimental-strip-types tests/bedcheck.test.ts
// Master 1.87 bedtime check-in (src/core/bedcheck.ts): the late streak and the average lateness (no bedtime, midnight crossing, time
// zones, daylight saving, gaps, fewer than 3 evenings, an early close, a bedtime moved), the snoozes counted per evening and when
// they start again, the older stamps (the day log's Reset stamp) and the automatic Reset, merging two devices, the type yes gate,
// and where it is wired in (one save each, nothing changed by the buttons, the removed V1.28 prompt stays removed).
// Fictional times only. No vault, no clock of its own.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import * as B from "../src/core/bedcheck.ts";
import { cleanCd, cdEffective, cdNow, answer, cleanAns, type CdPrefs } from "../src/core/daycount.ts";
import { zonedToTs } from "../src/core/tz.ts";

let n = 0;
const ok = (name: string, fn: () => void) => { fn(); n++; console.log("ok - " + name); };
const read = (p: string) => readFileSync(new URL(p, import.meta.url), "utf8");
const M = 60_000, H = 3_600_000, D = 86_400_000;
const iso = (t: number) => new Date(t).toISOString();
const TZ = "Europe/London";
/** A bedtime every day at `hm` in `tz`. */
const daily = (hm: string): Pick<CdPrefs, "mode" | "at" | "days"> => ({ mode: "daily", at: hm, days: cleanCd({}).days });
/** The end of day at hm on 2026-12-<d> in tz. */
const at = (d: number, hm: string, tz = TZ) => { const [h, m] = hm.split(":").map(Number); return zonedToTs(2026, 12, d, h, m, tz); };
/** A log with one ended evening per [day, minutes late]. */
function logOf(nights: [number, number][], hm = "23:00", tz = TZ): B.BedLog {
  const l: B.BedLog = {};
  for (const [d, late] of nights) { const e = at(d, hm, tz); l[iso(e)] = { c: e + late * M }; }
  return l;
}
const streak = (o: Partial<B.StreakIn> & { tonight: number }) => B.lateStreak({ log: {}, stamps: [], autoReset: false, prefs: daily("23:00"), tz: TZ, ...o });

// ---------- the late streak ----------
ok("three late evenings in a row: streak 3, the average of the three", () => {
  const s = streak({ log: logOf([[6, 10], [7, 13], [8, 16]]), tonight: at(9, "23:00") });
  assert.deepEqual(s.lateMin, [16, 13, 10]); assert.equal(s.nights, 3); assert.equal(s.avgMin, 13);
});
ok("fewer than 3 late evenings: no card", () => {
  const log = { ...logOf([[7, 30], [8, 40]]), ...B.bedSnooze(B.bedSnooze(B.bedSnooze({}, iso(at(9, "23:00"))), iso(at(9, "23:00"))), iso(at(9, "23:00"))) };
  assert.equal(streak({ log, tonight: at(9, "23:00") }).nights, 2);
  assert.equal(B.bedCard({ on: true, key: iso(at(9, "23:00")), log, stamps: [], autoReset: false, prefs: daily("23:00"), tz: TZ, tonight: 0 }), null);
});
ok("a gap (an evening with no record of being ended) stops the streak: never guessed", () => {
  const s = streak({ log: logOf([[5, 30], [6, 30], [8, 30]]), tonight: at(9, "23:00") });
  assert.equal(s.nights, 1, "only last night, the 7th has no record");
});
ok("an evening ended on time, early or within 5 minutes stops the streak", () => {
  assert.equal(streak({ log: logOf([[6, 20], [7, 5], [8, 20]]), tonight: at(9, "23:00") }).nights, 1, "5 minutes late is on time");
  assert.equal(streak({ log: logOf([[6, 20], [7, -45], [8, 20]]), tonight: at(9, "23:00") }).nights, 1, "ended early");
  assert.equal(streak({ log: logOf([[6, 20], [7, 6], [8, 20]]), tonight: at(9, "23:00") }).nights, 3, "6 minutes is late");
});
ok("midnight crossing: a 23:30 bedtime ended at 01:10 is 100 minutes late; a 00:30 bedtime ended at 23:50 is early", () => {
  const l1 = logOf([[6, 100], [7, 100], [8, 100]], "23:30");
  const s1 = B.lateStreak({ log: l1, stamps: [], autoReset: false, prefs: daily("23:30"), tz: TZ, tonight: at(9, "23:30") });
  assert.equal(s1.nights, 3); assert.equal(s1.avgMin, 100);
  assert.equal(B.lateWords(s1.avgMin), "1 hour 40 minutes");
  const l2 = logOf([[6, -40], [7, 20], [8, 20]], "00:30");
  assert.equal(B.lateStreak({ log: l2, stamps: [], autoReset: false, prefs: daily("00:30"), tz: TZ, tonight: at(9, "00:30") }).nights, 2);
});
ok("time zone: the bedtimes are in the countdown's own zone (Dubai), lateness is real elapsed time", () => {
  const tz = "Asia/Dubai";
  const log = logOf([[6, 120], [7, 120], [8, 120]], "12:00", tz);
  const s = B.lateStreak({ log, stamps: [], autoReset: false, prefs: daily("12:00"), tz, tonight: at(9, "12:00", tz) });
  assert.equal(s.nights, 3); assert.equal(B.lateWords(s.avgMin), "2 hours");
  // The same log read with London bedtimes (4 hours apart): its records are still matched to their own nights.
  assert.equal(B.lateStreak({ log, stamps: [], autoReset: false, prefs: daily("12:00"), tz: TZ, tonight: at(9, "12:00", TZ) }).nights, 3);
});
ok("daylight saving: a bedtime across the change is still one a day, lateness in real minutes", () => {
  const prefs = daily("23:00");
  const ends = [25, 26, 27].map((d) => zonedToTs(2026, 10, d, 23, 0, TZ));   // clocks went back on 25 Oct 2026
  const log: B.BedLog = Object.fromEntries(ends.map((e) => [iso(e), { c: e + 30 * M }]));
  const s = B.lateStreak({ log, stamps: [], autoReset: false, prefs, tz: TZ, tonight: zonedToTs(2026, 10, 28, 23, 0, TZ) });
  assert.equal(s.nights, 3); assert.equal(s.avgMin, 30);
});
ok("a bedtime moved meanwhile: each night's own record (its own bedtime) is used", () => {
  const log = { ...logOf([[6, 30]], "22:00"), ...logOf([[7, 30], [8, 30]], "23:00") };
  const s = streak({ log, tonight: at(9, "23:00") });
  assert.equal(s.nights, 3); assert.equal(s.avgMin, 30);
});
ok("a time for each day: a day with no end is not an evening and does not break the streak", () => {
  // 2026-12-09 is a Wednesday. Ends Monday to Sunday; Tuesday has none.
  const prefs = { mode: "week" as const, at: "23:00", days: ["23:00", "", "23:00", "23:00", "23:00", "23:00", "23:00"] };
  const log = logOf([[5, 20], [6, 20], [7, 20]]);   // Saturday, Sunday, Monday
  const s = B.lateStreak({ log, stamps: [], autoReset: false, prefs, tz: TZ, tonight: at(9, "23:00") });
  assert.equal(s.nights, 3, "Tuesday the 8th is skipped, not a gap");
});
ok("no bedtime set: the countdown off gives no card at all", () => {
  const key = iso(at(9, "23:00"));
  let log = logOf([[6, 30], [7, 30], [8, 30]]);
  for (let i = 0; i < 3; i++) log = B.bedSnooze(log, key);
  const base = { key, log, stamps: [], autoReset: false, prefs: daily("23:00"), tz: TZ, tonight: 0 };
  assert.ok(B.bedCard({ ...base, on: true }));
  assert.equal(B.bedCard({ ...base, on: false }), null);
  assert.equal(B.bedCard({ ...base, on: true, key: null }), null);
});

// ---------- the older stamps (day log, lastResetAt) ----------
ok("before 1.87 left records: the day log's Reset stamps near each bedtime count, so it works on the first evening", () => {
  const stamps = [at(6, "23:00") + 25 * M, at(7, "23:00") + 35 * M, at(8, "23:00") + 45 * M];
  const s = streak({ stamps, tonight: at(9, "23:00") });
  assert.equal(s.nights, 3); assert.equal(s.avgMin, 35);
});
ok("the stamps count only from 2 hours before to 8 hours after a bedtime, and never with the automatic Reset on", () => {
  const far = [at(6, "23:00") + 9 * H, at(7, "23:00") + 25 * M, at(8, "23:00") + 25 * M];
  assert.equal(streak({ stamps: far, tonight: at(9, "23:00") }).nights, 2);
  const near = [at(6, "23:00") + 25 * M, at(7, "23:00") + 25 * M, at(8, "23:00") + 25 * M];
  assert.equal(streak({ stamps: near, autoReset: true, tonight: at(9, "23:00") }).nights, 0);
});
ok("a night's own record wins over a stamp", () => {
  const log = logOf([[8, 2]]);
  assert.equal(streak({ log, stamps: [at(8, "23:00") + 50 * M], tonight: at(9, "23:00") }).nights, 0);
});

ok("upgrade from 1.86, no warm up: 3 late evenings in the day log's Reset stamps and tonight's third snooze show the card", () => {
  const key = iso(at(9, "23:00"));
  let log: B.BedLog = {};
  log = B.bedSnooze(log, key); log = B.bedSnooze(log, key); log = B.bedSnooze(log, key);   // the only bedLog: tonight, after the update
  const stamps = [at(6, "23:00") + 40 * M, at(7, "23:00") + 50 * M, at(8, "23:00") + 60 * M];
  const c = B.bedCard({ on: true, key, log, stamps, autoReset: false, prefs: daily("23:00"), tz: TZ, tonight: 0 });
  assert.ok(c); assert.equal(c!.nights, 3); assert.equal(c!.avgMin, 50);
});
ok("fresh install: nothing recorded, three snoozes tonight: no card (there is no late streak)", () => {
  const key = iso(at(9, "23:00"));
  let log: B.BedLog = {};
  log = B.bedSnooze(log, key); log = B.bedSnooze(log, key); log = B.bedSnooze(log, key);
  assert.equal(B.bedCard({ on: true, key, log, stamps: [], autoReset: false, prefs: daily("23:00"), tz: TZ, tonight: 0 }), null);
  assert.equal(B.bedCard({ on: true, key, log: undefined, stamps: [], autoReset: false, prefs: daily("23:00"), tz: TZ, tonight: 0 }), null);
});

// ---------- snoozes per evening ----------
ok("snoozes are counted per end of day: a new evening starts again at 0", () => {
  const k9 = iso(at(9, "23:00")), k10 = iso(at(10, "23:00"));
  let log: B.BedLog = {};
  log = B.bedSnooze(log, k9); log = B.bedSnooze(log, k9);
  assert.equal(B.snoozesOf(log, k9), 2); assert.equal(B.snoozesOf(log, k10), 0);
  log = B.bedSnooze(log, k10);
  assert.equal(B.snoozesOf(log, k9), 2); assert.equal(B.snoozesOf(log, k10), 1);
  assert.equal(B.snoozesOf(log, "2026-12-09T23:00:00+00:00"), 2, "the same moment written another way is the same evening");
});
ok("the card shows on the third snooze, not the second, and only once an evening", () => {
  const key = iso(at(9, "23:00"));
  let log = logOf([[6, 10], [7, 13], [8, 16]]);
  const card = (l: unknown) => B.bedCard({ on: true, key, log: l, stamps: [], autoReset: false, prefs: daily("23:00"), tz: TZ, tonight: 0 });
  log = B.bedSnooze(log, key); log = B.bedSnooze(log, key);
  assert.equal(card(log), null);
  log = B.bedSnooze(log, key);
  const c = card(log)!;
  assert.deepEqual([c.title, c.line, c.know, c.bed, c.nights, c.avgMin], ["You've been going to bed late", "13 minutes past your bedtime on average, the last 3 nights",
    "I know what I'm doing", "I will go to bed right now", 3, 13]);
  assert.equal(c.key, key);
  assert.equal(card(B.bedSeen(log, key)), null, "shown: not again tonight");
  assert.equal(card(B.bedSnooze(B.bedSeen(log, key), key)), null, "a fourth snooze does not bring it back");
});
ok("the countdown's snooze key is the one counted (cdNow's endKey), and Yes on that key keeps its first close", () => {
  const p = cdEffective(cleanCd({ mode: "daily", at: "23:00" }), "00:00");
  const e = at(9, "23:00");
  const st = cdNow(p, cleanAns(answer({}, iso(e), "snooze", e + M)), TZ, e + 5 * M, 0);
  assert.equal(st.endKey, iso(e)); assert.equal(st.snoozed, true);
  let log = B.bedClose({}, st.endKey!, e + 50 * M);
  log = B.bedClose(log, st.endKey!, e + 90 * M);
  assert.equal(log[iso(e)].c, e + 50 * M);
});

// ---------- the record ----------
ok("clean: bad keys and values dropped, unknown fields on a night kept, at most 21 nights (the newest)", () => {
  const raw: Record<string, unknown> = { "not a date": { c: 5 }, [iso(at(9, "23:00"))]: { c: -1, n: 2.4, s: true, z: "newer" } };
  for (let d = 1; d <= 25; d++) raw[iso(Date.UTC(2026, 10, d, 23))] = { n: 1 };
  const l = B.cleanBedLog(raw);
  assert.equal(Object.keys(l).length, 21);
  assert.deepEqual(l[iso(at(9, "23:00"))], { z: "newer", n: 2, s: 1 });
  assert.ok(!(iso(Date.UTC(2026, 10, 1, 23)) in l), "the oldest went");
  assert.deepEqual(B.cleanBedLog(null), {}); assert.deepEqual(B.cleanBedLog([1]), {});
});
ok("merge of two devices: the first close, the most snoozes, shown on either stays shown; with itself, unchanged", () => {
  const k = iso(at(9, "23:00"));
  const a = { [k]: { c: 100_000, n: 2 } }, b = { [k]: { c: 90_000, n: 3, s: 1 as const }, [iso(at(8, "23:00"))]: { c: 5 } };
  const m = B.mergeBedLog(a, b);
  assert.deepEqual(m[k], { c: 90_000, n: 3, s: 1 });
  assert.equal(Object.keys(m).length, 2);
  assert.deepEqual(B.mergeBedLog(m, m), m);
  assert.deepEqual(B.mergeBedLog(a, b), B.mergeBedLog(b, a));
});

// ---------- the yes gate ----------
ok("the type yes gate: only yes (any case, spaces around) dismisses", () => {
  for (const y of ["yes", "YES", " Yes ", "yEs\n"]) assert.equal(B.isYes(y), true, y);
  for (const x of ["", "y", "yes!", "yes please", "no", "ye s", null, undefined, 1]) assert.equal(B.isYes(x), false, String(x));
});
ok("lateness words: whole minutes under an hour, 5 minutes from an hour", () => {
  assert.equal(B.lateWords(13.3), "13 minutes"); assert.equal(B.lateWords(0.4), "1 minute");
  assert.equal(B.lateWords(119), "2 hours"); assert.equal(B.lateWords(62), "1 hour"); assert.equal(B.lateWords(83), "1 hour 25 minutes");
});

// ---------- wired in ----------
ok("each count rides on a save that already happens: the snooze's and the close's", () => {
  const dc = read("../src/daycount.ts");
  assert.match(dc, /cdAns: \{ \.\.\.cur\?\.cdAns, \.\.\.answer\(ans, end, act, now, mins\), yes: undefined \}, bedLog: bedSnooze\(cur\?\.bedLog, end\)/);
  const ac = read("../src/core/actions.ts");
  assert.match(ac, /return \{ lastResetAt: t, lastResetDay: resetDay, cdAns, \.\.\.\(endKey \? \{ bedLog: bedClose\(cur\?\.bedLog, endKey, closeAt\) \} : \{\}\) \};/);
  assert.match(read("../src/core/cardsync.ts"), /if \(k === "bedLog"\) \{ o\[k\] = mergeBedLog\(l\[k\], o\[k\]\); continue; \}/);
});
ok("the buttons change nothing: the page only marks the card shown; nothing ends the day", () => {
  const pg = read("../src/bedcheck.ts");
  assert.match(read("../src/core/bedcheck.ts"), /if \(act !== "shown"/);
  assert.ok(!/closeDay|resetTodos|countdownYes|dayAnswer|setWorkingOn/.test(pg));
  assert.match(read("../src/island.ts"), /if \(m\.action === "bedCheck"\) \{ bedIslandAction\(m\.id\); return true; \}/);
  assert.match(read("../src/daycount.ts"), /if \(where === "mac" && post\) bedTick\(s, v, post\);/);
});
ok("the V1.28 removal holds: no \"Shall I end my day now?\" prompt in the new code; it needs the third snooze", () => {
  for (const f of ["../src/core/bedcheck.ts", "../src/bedcheck.ts"]) assert.ok(!/Shall I end my day/i.test(read(f)), f);
  assert.match(read("../src/bedcheck.ts"), /snoozesOf\(st\.bedLog, key\) < BED\.snoozes/);
  assert.equal(B.BED.snoozes, 3); assert.equal(B.BED.need, 3);
});
// ---------- Master 1.88 (review finding 10): Undo of End day takes back its bedtime close ----------
ok("End day on time, Undo, an hour more work, End day for real: the night counts as late", () => {
  const key = iso(at(9, "23:00")), onTime = at(9, "23:00") + 2 * M, real = onTime + 60 * M;
  let log = B.bedSnooze(B.bedSnooze({}, key), key);
  log = B.bedClose(log, key, onTime);
  log = B.bedUnclose(log, key, onTime);
  assert.equal(log[key].c, undefined, "the undone close is gone");
  assert.equal(log[key].n, 2, "the snoozes stay");
  log = B.bedClose(log, key, real);
  assert.equal(log[key].c, real, "the real close is kept, not refused");
  const s = streak({ log: { ...logOf([[6, 20], [7, 25], [8, 30]]), ...log }, tonight: at(10, "23:00") });
  assert.equal(s.lateMin[0], 62);
});
ok("the take back survives sync: an older copy with the undone close never brings it back", () => {
  const key = iso(at(9, "23:00")), onTime = at(9, "23:00"), real = onTime + 60 * M;
  const stale = B.bedSeen(B.bedClose({}, key, onTime), key);          // another device, before the Undo reached it
  const here = B.bedClose(B.bedUnclose(stale, key, onTime), key, real); // this device: undone, then ended for real
  for (const m of [B.mergeBedLog(here, stale), B.mergeBedLog(stale, here)]) {
    assert.equal(m[key].c, real); assert.equal(m[key].s, 1);
  }
  const notYet = B.bedUnclose(stale, key, onTime);
  assert.equal(B.mergeBedLog(stale, notYet)[key].c, undefined, "undone and not ended again: no close from either copy");
  // a 1.87 device keeps the unknown field and its own merge picks the old close again: 1.88 reads past it
  const fromOld = { [key]: { c: onTime, u: [onTime] } };
  assert.equal(B.cleanBedLog(fromOld)[key].c, undefined);
});
ok("only the close that End day wrote goes; a close made elsewhere first stays", () => {
  const key = iso(at(9, "23:00")), other = at(9, "23:00") - 5 * M, mine = at(9, "23:00") + 3 * M;
  const l = B.bedClose(B.bedClose({}, key, other), key, mine);   // the first close wins: other
  assert.equal(B.bedUnclose(l, key, mine)[key].c, other);
});
ok("wired in: the Undo of End day saves the take back with the restored answer", () => {
  const ac = read("../src/core/actions.ts");
  assert.match(ac, /return \{ \.\.\.previous, cdAns, \.\.\.\(endKey \? \{ bedLog: bedUnclose\(cur\.bedLog, endKey, closeAt\) \} : \{\}\) \};/);
  assert.match(ac, /const closeAt = Math\.round\(opts\.closeAt \?\? ms\);/);
});

// ---------- Master 1.88 (review finding 3): the card belongs to one unlock of one owner ----------
const card = (key: string): B.BedCard => ({ key, title: "t", line: "13 minutes past your bedtime on average, the last 3 nights", know: "k", bed: "b", type: "y", hint: "yes", nights: 3, avgMin: 13 });
let mints = 0;
const mint = () => `s${++mints}`;
ok("a lock, a client or no account: the Mac hears drop, not the same null it hears after the card was marked shown", () => {
  const none = B.bedMessage(null, null);
  assert.deepEqual(none, { type: "bedCheck", card: null, drop: true });
  const ses = B.bedSessionFor(null, "owner-a", mint)!;
  const seen = B.bedMessage(ses, null);
  assert.equal(seen.drop, undefined);
  assert.notEqual(JSON.stringify(none), JSON.stringify(seen), "the page's change check must post the lock even when the last message was null");
  assert.equal(B.bedSessionFor(ses, null, mint), null);
});
ok("every message names its session; a new unlock or another owner gets a new one", () => {
  const a = B.bedSessionFor(null, "owner-a", mint)!;
  assert.equal(B.bedSessionFor(a, "owner-a", mint), a, "the same unlock keeps its session");
  const m = B.bedMessage(a, card(iso(at(9, "23:00"))));
  assert.equal(m.sid, a.sid); assert.equal(m.card?.sid, a.sid);
  const b = B.bedSessionFor(a, "owner-b", mint)!;
  assert.notEqual(b.sid, a.sid);
  const relock = B.bedSessionFor(B.bedSessionFor(a, null, mint), "owner-a", mint)!;
  assert.notEqual(relock.sid, a.sid, "locked and unlocked again: a new session");
});
ok("the shown mark only for a card sent in this session, never one from before a lock or from another account", () => {
  const k = iso(at(9, "23:00"));
  const a = B.bedSessionFor(null, "owner-a", mint)!;
  assert.equal(B.bedShownKey(`shown|${k}|${a.sid}`, a), null, "not sent yet");
  B.bedMessage(a, card(k));
  assert.equal(B.bedShownKey(`shown|${k}|${a.sid}`, a), k);
  assert.equal(B.bedShownKey(`shown|${k}`, a), k, "an older Mac without the session id: still only a card sent in this session");
  const b = B.bedSessionFor(a, "owner-b", mint)!;
  assert.equal(B.bedShownKey(`shown|${k}|${a.sid}`, b), null, "the old owner's card is never marked on the new owner");
  assert.equal(B.bedShownKey(`shown|${k}`, b), null);
  assert.equal(B.bedShownKey(`shown|${k}|${a.sid}`, null), null, "locked: nothing");
  assert.equal(B.bedShownKey(`know|${k}|${a.sid}`, a), null);
  assert.equal(B.bedShownKey(`shown|not a date|${a.sid}`, a), null);
});
ok("wired in: the page sends through the session and marks shown only through it", () => {
  const pg = read("../src/bedcheck.ts");
  assert.match(pg, /session = bedSessionFor\(session, ownerNow\(s\), mint\);/);
  assert.match(pg, /const msg = bedMessage\(session, session \? bedCardNow\(s, v\) : null\);/);
  assert.match(pg, /bedShownKey\(id, session\)/);
  assert.match(pg, /crypto\.getRandomValues/);
});

ok("no em or en dashes in the words", () => {
  assert.ok(!/[–—]/.test(JSON.stringify([B.BED_WORDS.title, B.BED_WORDS.know, B.BED_WORDS.bed, B.BED_WORDS.type, B.BED_WORDS.line("13 minutes", 3)])));
});

console.log(`\n${n} passed`);
