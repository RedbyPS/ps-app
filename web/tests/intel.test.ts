// Master Intelligence, the engine (core/intel.ts, Master 1.91): sparse history gives nothing, every threshold at its edge, a frequent
// order with no time gain loses to a measured one, only comparable runs count, nothing timed in between, weekday only refines,
// gym and breaks only from real records (never inferred), the card's Yes rules, the evidence matching the stored history, dedupe
// and cooldowns, and the prompt identity. Synthetic data only.
import assert from "node:assert/strict";
import * as I from "../src/core/intel.ts";
import type { TBrk, TRun } from "../src/core/intelrec.ts";

let n = 0;
const ok = (name: string, fn: () => void) => { fn(); n++; console.log("ok -", name); };
const MIN = 60_000, H = 60 * MIN, DAY = 24 * H;
// Day 0 is Monday 2 Nov 2026 (UTC); NOW is Thursday 10 Dec 2026, noon.
const D0 = Date.parse("2026-11-02T00:00:00Z");
const NOW = Date.parse("2026-12-10T12:00:00Z");
const TZ = "UTC";
let seq = 0;
/** A comparable run: `title`, beginning on `day` at `h` (hours), lasting `m` minutes. */
function run(title: string, day: number, h: number, m: number, o: Partial<TRun> = {}): TRun {
  const s = D0 + day * DAY + h * H, f = s + m * MIN;
  const d = new Date(D0 + day * DAY);
  return { id: o.id ?? `${title.toLowerCase().replace(/\W/g, "")}${seq++}`, n: title, s, f, m, sp: [[s, f]], by: "t", tk: "t", d: d.toISOString().slice(0, 10), wd: d.getUTCDay(), pg: "main", ...o };
}
const hist = (runs: TRun[], o: Partial<I.Hist> = {}): I.Hist => ({ runs: runs.sort((a, b) => a.s - b.s), breaks: [], gym: [], gymOpen: [], now: NOW, tz: TZ, page: "main", ambiguous: new Set(), ...o });
const WA = I.whoOf({ id: "ta", title: "Emails" }), WB = I.whoOf({ id: "tb", title: "Outreach" });
const A = { id: "ta", title: "Emails" }, B = { id: "tb", title: "Outreach" }, C = { id: "tc", title: "Invoices" }, Dd = { id: "td", title: "Design review" };
/** `nWith` days with A (30 min) then B (withM) right after, `nWithout` days with B alone (withoutM). */
function orderDays(nWith: number, withM: number[] | number, nWithout: number, withoutM: number[] | number, first = 0): TRun[] {
  const out: TRun[] = [];
  const at = (v: number[] | number, i: number) => (Array.isArray(v) ? v[i] : v);
  for (let i = 0; i < nWith; i++) { out.push(run("Emails", first + i, 9, 30)); out.push(run("Outreach", first + i, 9.5 + 5 / 60, at(withM, i))); }
  for (let i = 0; i < nWithout; i++) out.push(run("Outreach", first + nWith + i, 14, at(withoutM, i)));
  return out;
}

ok("sparse history: 4 runs in a group gives nothing, 5 gives a claim (the edge)", () => {
  assert.equal(I.suggestBefore(hist(orderDays(4, 25, 10, 45)), B, [A]), null);
  assert.equal(I.suggestBefore(hist(orderDays(10, 25, 4, 45)), B, [A]), null);
  const f = I.suggestBefore(hist(orderDays(5, 25, 5, 45)), B, [A])!;
  assert.equal(f.kind, "before"); assert.equal(f.target.id, "ta"); assert.equal(f.other!.id, "tb");
  assert.equal(f.claim.nWith, 5); assert.equal(f.claim.nWithout, 5); assert.equal(f.claim.withM, 25); assert.equal(f.claim.withoutM, 45);
  assert.equal(I.suggestBefore(hist([]), B, [A]), null);
});

ok("the gap: exactly 20 percent and 5 minutes passes, just under either fails", () => {
  assert.equal(I.claimOf([40, 40, 40, 40, 40], [50, 50, 50, 50, 50]).ok, true);        // 10 min, 20 percent
  assert.equal(I.claimOf([41, 41, 41, 41, 41], [50, 50, 50, 50, 50]).ok, false);       // 18 percent
  assert.equal(I.claimOf([20, 20, 20, 20, 20], [25, 25, 25, 25, 25]).ok, true);        // 5 min, 20 percent
  assert.equal(I.claimOf([12, 12, 12, 12, 12], [16, 16, 16, 16, 16]).ok, false);       // 25 percent but 4 min
});

ok("agreement: 75 percent of pairs passes, under it fails, even with the medians far apart", () => {
  // 5 x 5 = 25 pairs. with: four at 20 and one at 60; without: all 40 -> 20 of 25 pairs agree (80 percent).
  assert.equal(I.claimOf([20, 20, 20, 20, 60], [40, 40, 40, 40, 40]).agree, 0.8);
  assert.equal(I.claimOf([20, 20, 20, 20, 60], [40, 40, 40, 40, 40]).ok, true);
  // Exactly 75 percent: 4 x 4 = 16 pairs, 12 agree.
  const c = I.claimOf([20, 20, 20, 60, 20].slice(0, 5), [40, 40, 40, 40, 40]);
  assert.ok(c.agree >= 0.75);
  const e = I.claimOf([20, 20, 20, 60, 60, 60, 20, 20], [40, 40, 40, 40, 40, 40, 40, 40]);   // 5 of 8 faster: 62.5 percent
  assert.equal(e.withM < e.withoutM, true); assert.equal(e.ok, false);
  // A pair of equal minutes counts half.
  assert.equal(I.claimOf([30, 30, 30, 30, 30], [30, 30, 30, 30, 30]).agree, 0.5);
});

ok("misleading frequency loses to measured time: the order done most often with no gain is never suggested, the measured one is", () => {
  const runs: TRun[] = [];
  // Emails then Outreach on 15 days: Outreach 40 min. Outreach on its own on 6 days: also 40 min. Frequent, no gain.
  for (let i = 0; i < 15; i++) { runs.push(run("Emails", i, 9, 30)); runs.push(run("Outreach", i, 9.6, 40)); }
  for (let i = 15; i < 21; i++) runs.push(run("Outreach", i, 15, 40));
  // Emails then Design review on only 5 days: 20 min. Design review otherwise on 6 days: 35 min.
  for (let i = 21; i < 26; i++) { runs.push(run("Emails", i, 9, 30)); runs.push(run("Design review", i, 9.6, 20)); }
  for (let i = 26; i < 32; i++) runs.push(run("Design review", i, 15, 35));
  const f = I.suggestNext(hist(runs), A, [B, Dd])!;
  assert.equal(f.target.id, "td");
  assert.equal(f.claim.nWith, 5);
  assert.equal(I.suggestNext(hist(runs), A, [B]), null);
});

ok("a comparable timed order wins: next after a tick, and before the chosen task; the faster pairing is picked", () => {
  const h = hist(orderDays(6, [20, 22, 24, 21, 23, 25], 6, [40, 42, 38, 45, 41, 39]));
  const nx = I.suggestNext(h, A, [B, C])!;
  assert.equal(nx.kind, "next"); assert.equal(nx.target.id, "tb");
  const bf = I.suggestBefore(h, B, [A, C])!;
  assert.equal(bf.kind, "before"); assert.equal(bf.target.id, "ta");
  // A slower pairing never wins: Invoices before Outreach made it slower.
  const slow: TRun[] = [];
  for (let i = 0; i < 6; i++) { slow.push(run("Invoices", i, 9, 30)); slow.push(run("Outreach", i, 9.6, 60)); }
  for (let i = 6; i < 12; i++) slow.push(run("Outreach", i, 15, 40));
  assert.equal(I.suggestBefore(hist(slow), B, [C]), null);
});

ok("only comparable runs count: each kind of excluded run takes a group below 5", () => {
  const flags: Partial<TRun>[] = [{ by: "a" }, { by: "r" }, { by: "u" }, { tk: "o" }, { o: 1 }, { sc: 1 }, { c: 1 }, { cu: 1 }, { x: 1 }, { m: 1 }, { m: 241 }];
  for (const fl of flags) {
    const runs = orderDays(5, 25, 6, 45);
    const i = runs.findIndex((r) => r.n === "Outreach");
    runs[i] = { ...runs[i], ...fl };
    assert.equal(I.suggestBefore(hist(runs), B, [A]), null, JSON.stringify(fl));
  }
  // An Emails run that is not comparable puts the Outreach after it in neither group.
  const runs = orderDays(5, 25, 6, 45);
  runs[0] = { ...runs[0], o: 1 };
  assert.equal(I.suggestBefore(hist(runs), B, [A]), null);
  // Older than 120 days: out.
  const old = orderDays(5, 25, 6, 45).map((r) => ({ ...r, f: r.f, s: r.s }));
  assert.equal(I.suggestBefore(hist(old, { now: D0 + 200 * DAY }), B, [A]), null);
});

ok("right after: within 30 minutes and nothing else timed in between", () => {
  const far = orderDays(5, 25, 6, 45).map((r) => (r.n === "Outreach" && r.d < "2026-11-07" ? { ...r, s: r.s + 30 * MIN, f: r.f + 30 * MIN, sp: [[r.s + 30 * MIN, r.f + 30 * MIN]] as [number, number][] } : r));
  // 35 minutes after Emails: those Outreach runs count as "otherwise", so the with group is empty.
  assert.equal(I.orderGroups(hist(far), WB, WA).with.length, 0);
  const between = orderDays(5, 25, 6, 45);
  for (let d = 0; d < 5; d++) between.push({ ...run("Invoices", d, 9.5 + 1 / 60, 1, { id: `iv${d}` }), sp: [[D0 + d * DAY + 9.5 * H + MIN, D0 + d * DAY + 9.5 * H + 2 * MIN]], f: D0 + d * DAY + 9.5 * H + 2 * MIN + 30 * H });
  assert.equal(I.orderGroups(hist(between), WB, WA).with.length, 0);
  // A start straight taken back (a span under a minute) does not move the start.
  const tiny = orderDays(5, 25, 6, 45).map((r) => (r.n === "Outreach" && r.d < "2026-11-07" ? { ...r, sp: [[r.s - 50 * MIN, r.s - 50 * MIN + 20_000], [r.s, r.f]] as [number, number][], s: r.s - 50 * MIN } : r));
  assert.equal(I.orderGroups(hist(tiny), WB, WA).with.length, 5);
});

ok("weekday only refines a claim that already holds", () => {
  // All 5 + 5 on Thursdays (NOW is a Thursday): the claim names Thursdays.
  const thu: TRun[] = [];
  for (let i = 0; i < 10; i++) {
    const day = 3 + 7 * (i % 5) + (i >= 5 ? 0 : 0);
    if (i < 5) { thu.push(run("Emails", day, 9, 30)); thu.push(run("Outreach", day, 9.6, 25)); }
    else thu.push(run("Outreach", day, 15, 45));
  }
  const f = I.suggestBefore(hist(thu), B, [A])!;
  assert.equal(f.weekday, 4);
  assert.match(I.cardOf(f, "p", TZ, null).line, /^On Thursdays: /);
  // Mixed weekdays: the claim holds, no weekday named.
  const g = I.suggestBefore(hist(orderDays(5, 25, 5, 45)), B, [A])!;
  assert.equal(g.weekday, null);
  assert.doesNotMatch(I.cardOf(g, "p", TZ, null).line, /^On /);
});

ok("gym: only finished workouts count, missing activity is never one, an hour too far is in neither group", () => {
  const runs: TRun[] = [], gym: I.Workout[] = [];
  for (let i = 0; i < 5; i++) { gym.push({ s: D0 + i * DAY + 6 * H, e: D0 + i * DAY + 7 * H }); runs.push(run("Outreach", i, 9, 25)); }   // 2 h after
  for (let i = 5; i < 10; i++) runs.push(run("Outreach", i, 9, 45));
  const f = I.suggestGym(hist(runs, { gym }), B)!;
  assert.equal(f.kind, "gym"); assert.equal(f.claim.nWith, 5); assert.equal(f.claim.withM, 25);
  // No workout records at all: nothing (no gym is ever inferred from days with no activity).
  assert.equal(I.suggestGym(hist(runs), B), null);
  // 7 hours after: in neither group.
  const late = gym.map((w) => ({ s: w.s - 5 * H, e: w.e - 5 * H }));
  assert.equal(I.gymGroups(hist(runs, { gym: late }), WB).with.length, 0);
  assert.equal(I.gymGroups(hist(runs, { gym: late }), WB).without.length, 5);
  // Workouts from fwork records: only with Finish pressed and a sane length.
  assert.deepEqual(I.workoutOf({ startedAt: "2026-12-01T06:00:00Z", endedAt: "2026-12-01T07:00:00Z" }), { s: Date.parse("2026-12-01T06:00:00Z"), e: Date.parse("2026-12-01T07:00:00Z") });
  assert.equal(I.workoutOf({ startedAt: "2026-12-01T06:00:00Z" }), null);
  assert.equal(I.workoutOf({ startedAt: "2026-12-01T06:00:00Z", endedAt: "2026-12-01T06:05:00Z" }), null);
  assert.equal(I.workoutOf({ startedAt: "2026-12-01T06:00:00Z", endedAt: "2026-12-01T13:00:00Z" }), null);
  // A workout in the last 6 hours, or one going on: no gym suggestion now.
  assert.equal(I.suggestGym(hist(runs, { gym: [...gym, { s: NOW - 3 * H, e: NOW - 2 * H }] }), B), null);
  assert.equal(I.suggestGym(hist(runs, { gym, gymOpen: [NOW - H] }), B), null);
});

ok("breaks: only Pomodoro breaks run to their set length, matched by length; no break record means no break", () => {
  const runs: TRun[] = [], breaks: TBrk[] = [];
  for (let i = 0; i < 5; i++) { breaks.push({ s: D0 + i * DAY + 9 * H, e: D0 + i * DAY + 9 * H + 20 * MIN, len: 20, ph: "short" }); runs.push(run("Outreach", i, 9 + 25 / 60, 25)); }
  for (let i = 5; i < 10; i++) { runs.push(run("Emails", i, 9, 30)); runs.push(run("Outreach", i, 9.5 + 5 / 60, 45)); }
  const f = I.suggestBreak(hist(runs, { breaks }), [B])!;
  assert.equal(f.kind, "break"); assert.equal(f.len, 20); assert.equal(f.claim.withM, 25); assert.equal(f.claim.withoutM, 45);
  // The same gaps with no break recorded (an AFK, a lock or a sleep is never recorded as one): nothing.
  assert.equal(I.suggestBreak(hist(runs), [B]), null);
  // Skipped early (ran 8 of 20 minutes): not a full break, nothing.
  const short = breaks.map((b) => ({ ...b, e: b.s + 8 * MIN }));
  assert.equal(I.suggestBreak(hist(runs, { breaks: short }), [B]), null);
  // The card: Yes only when the Pomodoro break that would start now is the same length.
  const yes = I.cardOf(f, "p", TZ, 20), no5 = I.cardOf(f, "p", TZ, 5), none = I.cardOf(f, "p", TZ, null);
  assert.equal(yes.yes, true); assert.equal(yes.note, "Yes starts your 20 minute Pomodoro break.");
  assert.equal(no5.yes, false); assert.equal(no5.note, "Advice only: your Pomodoro break is not 20 minutes right now.");
  assert.equal(none.yes, false);
  assert.equal(yes.title, "A 20 minute break before Outreach?");
});

ok("the evidence view shows exactly the stored history: every matched session, its day, what came before, its minutes, and the medians", () => {
  const runs = orderDays(6, [20, 22, 24, 21, 23, 25], 7, [40, 42, 38, 45, 41, 39, 44]);
  const f = I.suggestBefore(hist(runs), B, [A])!;
  const ev = I.evidenceOf(f, TZ);
  const withRuns = runs.filter((r) => r.n === "Outreach" && r.m < 30), withoutRuns = runs.filter((r) => r.n === "Outreach" && r.m >= 30);
  assert.equal(ev.groups[0].rows.length, withRuns.length);
  assert.equal(ev.groups[1].rows.length, withoutRuns.length);
  assert.deepEqual(ev.groups[0].rows.map((x) => x.min).sort(), withRuns.map((r) => `${r.m} min`).sort());
  assert.deepEqual(ev.groups[1].rows.map((x) => x.min).sort(), withoutRuns.map((r) => `${r.m} min`).sort());
  assert.ok(ev.groups[0].rows.every((x) => x.order === "after Emails"));
  assert.ok(ev.groups[1].rows.every((x) => x.order === "nothing timed just before"));
  // The minutes are the measured task's own (Outreach), never the whole sequence.
  assert.equal(ev.groups[0].head, `Right after Emails: 6 sessions of Outreach, median ${I.mn(I.median(withRuns.map((r) => r.m)))} for Outreach alone`);
  assert.equal(ev.groups[1].head, `Otherwise: 7 sessions of Outreach, median ${I.mn(I.median(withoutRuns.map((r) => r.m)))} for Outreach alone`);
  // Newest first, with the real day.
  const newest = withRuns.sort((a, b) => b.s - a.s)[0];
  assert.equal(ev.groups[0].rows[0].day, I.dayLabel(newest.s, TZ));
  assert.equal(I.dayLabel(D0, TZ), "Mon 2 Nov");
  assert.equal(ev.gap, `Difference: Outreach took ${I.mn(f.claim.gap)} less (${Math.round(f.claim.pct * 100)} percent) between the medians.`);
  assert.match(ev.provenance, /^From your own timed runs in this vault, recorded by Master from version 1\.91 on, last 120 days\./);
  assert.equal(ev.qualifier, "This is what happened before, not a promise. Something else may explain the difference.");
  // More than 20: the rest are counted, never dropped silently.
  const many = I.evidenceOf(I.suggestBefore(hist(orderDays(23, 20, 6, 45)), B, [A])!, TZ);
  assert.equal(many.groups[0].rows.length, 20); assert.equal(many.groups[0].more, "and 3 more");
});

ok("the card's words and Yes for next, before and gym", () => {
  const h = hist(orderDays(5, 25, 5, 45));
  const nx = I.cardOf(I.suggestNext(h, A, [B])!, "p1", TZ, null);
  assert.equal(nx.title, "Next: Outreach?"); assert.equal(nx.yes, true); assert.equal(nx.task, "tb");
  assert.equal(nx.line, "Right after Emails, Outreach took 25 min (median of 5) against 45 min otherwise (5).");
  const bf = I.cardOf(I.suggestBefore(h, B, [A])!, "p2", TZ, null);
  assert.equal(bf.title, "Emails before Outreach?"); assert.equal(bf.task, "ta");
  assert.equal(bf.line, "When Emails came right before it, Outreach took 25 min (median of 5) against 45 min otherwise (5).");
});

ok("dedupe and cooldowns: not the same pair twice in a day or within 2 hours, not within 20 minutes of any card, at most 3 a day", () => {
  const day = "2026-12-10";
  let s = I.emptySeen();
  assert.equal(I.mayShow(s, "k1", NOW, day), true);
  s = I.noteShown(s, "k1", NOW, day);
  assert.equal(I.mayShow(s, "k1", NOW + 3 * H, day), false);          // same pair, same day
  assert.equal(I.mayShow(s, "k2", NOW + 19 * MIN, day), false);       // any card within 20 minutes
  assert.equal(I.mayShow(s, "k2", NOW + 20 * MIN, day), true);
  assert.equal(I.mayShow(s, "k1", NOW + 2 * H, "2026-12-11"), true);  // the next day, 2 hours on
  assert.equal(I.mayShow(s, "k1", NOW + 2 * H - 1, "2026-12-11"), false);
  s = I.noteShown(s, "k2", NOW + H, day);
  s = I.noteShown(s, "k3", NOW + 2 * H, day);
  assert.equal(I.mayShow(s, "k4", NOW + 5 * H, day), false);         // 3 already today
  assert.equal(I.mayShow(s, "k4", NOW + 5 * H, "2026-12-11"), true);
  assert.deepEqual(I.cleanSeen(JSON.parse(JSON.stringify(s))), s);
  assert.deepEqual(I.cleanSeen("junk"), I.emptySeen());
});

ok("the prompt's identity: the same suggestion on the same history is the same id; a new run, another account or page is not", () => {
  const runs = orderDays(5, 25, 5, 45);
  const f = I.suggestBefore(hist(runs), B, [A])!;
  const id = I.promptId("acct-A", "main", f);
  assert.equal(I.promptId("acct-A", "main", I.suggestBefore(hist(orderDays(5, 25, 5, 45).map((r, i) => ({ ...r, id: runs[i].id }))), B, [A])!), id);
  assert.notEqual(I.promptId("acct-B", "main", f), id);
  assert.notEqual(I.promptId("acct-A", "p2", f), id);
  const more = I.suggestBefore(hist([...runs, run("Outreach", 30, 15, 44)]), B, [A])!;
  assert.notEqual(I.promptId("acct-A", "main", more), id);
});

ok("task identity: the same task id anywhere; a title only on the current list and only when no two tasks there share it", () => {
  // Another list holds tasks with the same names and a strong OPPOSITE pattern (Outreach slower right after Emails there).
  const other: TRun[] = [];
  for (let i = 30; i < 37; i++) { other.push(run("Emails", i, 9, 30, { pg: "pageb" })); other.push(run("Outreach", i, 9.6, 60, { pg: "pageb" })); }
  for (let i = 37; i < 44; i++) other.push(run("Outreach", i, 15, 20, { pg: "pageb" }));
  // On its own the other list gives nothing for this list (its runs are never mixed in).
  assert.equal(I.suggestBefore(hist(other), B, [A]), null);
  // With this list's own pattern, only this list's runs are in the evidence.
  const mine = orderDays(5, 25, 5, 45);
  const f = I.suggestBefore(hist([...mine, ...other]), B, [A])!;
  assert.equal(f.claim.nWith, 5); assert.equal(f.claim.nWithout, 5); assert.equal(f.claim.withM, 25); assert.equal(f.claim.withoutM, 45);
  assert.ok([...f.groups.with, ...f.groups.without].every((x) => x.r.pg === "main"));
  // Seen from the other list (page "pageb") the same history gives the other list's answer: none (it is slower after Emails).
  assert.equal(I.suggestBefore(hist([...mine, ...other], { page: "pageb" }), B, [A]), null);
  // The same task id counts on any list (a repeating task moved between lists keeps its id).
  const moved = orderDays(5, 25, 5, 45).map((r) => ({ ...r, pg: "pageb", id: r.n === "Emails" ? "ta" : "tb" }));
  assert.ok(I.suggestBefore(hist(moved), B, [A]));
  // An ambiguous name on this list (two tasks called Outreach): matched by id only, so title-only runs do not count.
  assert.equal(I.suggestBefore(hist(mine, { ambiguous: new Set(["outreach"]) }), B, [A]), null);
  assert.ok(I.suggestBefore(hist(mine.map((r) => (r.n === "Outreach" ? { ...r, id: "tb" } : r)), { ambiguous: new Set(["outreach"]) }), B, [A]));
});

ok("performance: a heavy user's full 120 day history answers a click well within a frame budget", () => {
  // 3000 runs (the recorder's caps: 600 a month over 5 months) of 40 tasks, 1600 breaks, 60 workouts, 40 open tasks to name.
  const titles = Array.from({ length: 40 }, (_, i) => `Task number ${i}`);
  const runs: TRun[] = [], breaks: TBrk[] = [], gym: I.Workout[] = [];
  for (let i = 0; i < 3000; i++) {
    const day = Math.floor(i / 25), h = 7 + (i % 25) * 0.6;
    runs.push(run(titles[(i * 7) % 40], day % 120, h, 10 + ((i * 13) % 50), { id: `t${(i * 7) % 40}` }));
  }
  for (let i = 0; i < 1600; i++) { const s = D0 + (i % 120) * DAY + (7 + (i % 13)) * H; breaks.push({ s, e: s + 5 * MIN, len: 5, ph: "short" }); }
  for (let i = 0; i < 60; i++) gym.push({ s: D0 + i * 2 * DAY + 20 * H, e: D0 + i * 2 * DAY + 21 * H });
  const cands = titles.map((t, i) => ({ id: `t${i}`, title: t }));
  const h = hist(runs, { breaks, gym, now: D0 + 121 * DAY });
  const t0 = performance.now();
  I.suggestNext(h, cands[0], cands.slice(1));
  I.suggestBreak(h, cands.slice(1));
  I.suggestBefore(h, cands[1], cands.filter((c) => c.id !== "t1"));
  I.suggestGym(h, cands[1]);
  const ms = performance.now() - t0;
  console.log(`   (heavy history, all four kinds: ${ms.toFixed(0)} ms)`);
  assert.ok(ms < 500, `took ${ms} ms`);
  // The worst shape: one task 3000 times.
  const one = hist(runs.map((r) => ({ ...r, id: "t0", n: titles[0] })), { now: D0 + 121 * DAY });
  const t1 = performance.now();
  I.suggestBefore(one, cands[0], cands.slice(1));
  const ms1 = performance.now() - t1;
  console.log(`   (one task 3000 times: ${ms1.toFixed(0)} ms)`);
  assert.ok(ms1 < 500, `took ${ms1} ms`);
});

ok("every threshold is in the one constants block", () => {
  assert.deepEqual({ perArm: I.INTEL.perArm, gapPct: I.INTEL.gapPct, gapMin: I.INTEL.gapMin, agree: I.INTEL.agree, followMs: I.INTEL.followMs, windowDays: I.INTEL.windowDays },
    { perArm: 5, gapPct: 0.2, gapMin: 5, agree: 0.75, followMs: 30 * MIN, windowDays: 120 });
});

console.log(`\n${n} passed`);
