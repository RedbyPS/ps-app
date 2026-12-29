// Capacity warnings (next release; design master-capacity v2 section 2): the pure rules. Fictional values, no network, silent.
// Run: node --import ./tests/silent-preload.mjs --experimental-strip-types tests/capacity.test.ts
import assert from "node:assert/strict";
import { QuotaBlocked, parseQuota, type BlockState, type BlockStored } from "../src/core/quotagate.ts";
import {
  CapacitySampler, RepeatWatch, applyRule, blockHelp, blockLines, blockRows, browserReading, cleanDevice, cloudReadings, cycleKey, deviceReading,
  dismissAlert, fmtBytes, localBlockLines, lockNote, notLinkedReading, parseCapacity, repeatLine, rowLines, rowName, signInLines, warningLine,
  type Alerts, type Reading, type RpcResult,
} from "../src/core/capacity.ts";
import { CW } from "../src/core/capacitywords.ts";

let passed = 0, failed = 0;
const ok = async (name: string, f: () => unknown) => {
  try { await f(); passed++; console.log(`ok - ${name}`); }
  catch (e) { failed++; console.log(`not ok - ${name}\n    ${String((e as Error).stack || e).split("\n").slice(0, 6).join("\n    ")}`); }
};
const LIVE = "Service for this project is restricted due to the following violations: exceed_egress_quota";
const GB = 1e9, MB = 1e6, H = 3_600_000, MIN = 60_000;
const NOW = Date.parse("2026-12-20T12:00:00Z");
const UPGRADE = /upgrade|plan|charge|billing/i;

// ---------- block first ----------
await ok("parseQuota: the live message only 402 (with and without its full stop), a code, and an object body", () => {
  assert.deepEqual(parseQuota(402, JSON.stringify({ message: LIVE })), { code: "exceed_egress_quota", quota: "egress" });
  assert.deepEqual(parseQuota(402, JSON.stringify({ message: LIVE + "." })), { code: "exceed_egress_quota", quota: "egress" });
  assert.deepEqual(parseQuota(402, { code: "exceed_db_size_quota" }), { code: "exceed_db_size_quota", quota: "db_size" });
  assert.deepEqual(parseQuota(402, { name: "AuthApiError", status: 402, message: LIVE }), { code: "exceed_egress_quota", quota: "egress" });
});
await ok("parseQuota: a 402 without the token is 'restricted' with no quota; the token without a 402, or another status, is nothing", () => {
  assert.deepEqual(parseQuota(402, JSON.stringify({ message: "Payment required for this feature" })), { code: "restricted", quota: null });
  assert.deepEqual(parseQuota(402, ""), { code: "restricted", quota: null });
  assert.deepEqual(parseQuota(402, JSON.stringify({ message: "Payment required", hint: LIVE })), { code: "restricted", quota: null });
  assert.equal(parseQuota(500, LIVE), null);
  assert.equal(parseQuota(400, JSON.stringify({ code: "invalid_credentials", msg: "Invalid login credentials" })), null);
  assert.equal(parseQuota(401, "exceed_egress_quota"), null);
  assert.deepEqual(parseQuota(402, "xexceed_egress_quota"), { code: "restricted", quota: null }, "a token inside another word does not count");
});
await ok("QuotaBlocked: one stored state per project; a named quota replaces 'restricted', never the other way; cleared once", () => {
  let stored: BlockStored | null = null;
  const b = new QuotaBlocked({ load: () => stored, save: (v) => { stored = v; } });
  let n = 0; b.subscribe(() => n++);
  assert.equal(b.hit({ code: "restricted", quota: null }, 1000), true);
  assert.equal(b.hit({ code: "exceed_egress_quota", quota: "egress" }, 2000), true);
  assert.deepEqual(stored, { code: "exceed_egress_quota", quota: "egress", since: 1000, at: 2000 }, "keeps its start, notes the newest refusal");
  assert.equal(b.hit({ code: "restricted", quota: null }, 3000), false);
  assert.equal(b.hit({ code: "exceed_egress_quota", quota: "egress" }, 3000), false);
  const again = new QuotaBlocked({ load: () => stored, save: () => {} });
  assert.equal(again.blocked(), true, "another page of the project reads it");
  assert.equal(b.clear(5000), true); assert.equal(b.clear(), false); assert.deepEqual(stored, { clearedAt: 5000 }); assert.equal(n, 3);
  assert.equal(b.hit({ code: "exceed_egress_quota", quota: "egress" }, 6000, { sentAt: 4000, clearedAt: 0 }), false, "a slow answer sent before the recovery changes nothing");
  const other = new QuotaBlocked({ load: () => stored, save: () => {} });
  assert.equal(other.clearedAt, 5000, "another page knows when it was cleared");
  assert.equal(b.hit({ code: "exceed_egress_quota", quota: "egress" }, 7000, b.observeRequest(6500)), true, "a fresh one counts");
  const junk = new QuotaBlocked({ load: () => ({ code: "drop table", quota: "x", since: 1 }) as BlockState, save: () => {} });
  assert.equal(junk.blocked(), false, "a stored value it does not know is ignored");
});
await ok("block lines: egress help matches the plan; database and files get their own help; a codeless 402 never claims usage or an upgrade", () => {
  const eg = { code: "exceed_egress_quota", quota: "egress" };
  assert.deepEqual(blockLines(eg, "free", true), ["Sync is paused. Your Supabase plan has used up its data for this month.", CW.helpEgressFree, CW.savedStay]);
  assert.equal(blockLines(eg, "pro", true)[1], CW.helpEgressPaid);
  assert.equal(blockLines(eg, "team", true)[1], CW.helpEgressPaid);
  assert.equal(blockLines(eg, null, true)[1], CW.helpEgressNoPlan);
  assert.equal(blockLines({ code: "exceed_db_size_quota", quota: "db_size" }, "free", true)[1], CW.helpDb);
  assert.equal(blockLines({ code: "exceed_storage_size_quota", quota: "storage_size" }, "pro", true)[1], CW.helpFiles);
  assert.deepEqual(blockLines({ code: "exceed_weird_quota", quota: "weird" }, "free", true).slice(0, 2), ["Sync is paused. Your Supabase plan has used up its allowance (exceed_weird_quota).", CW.helpOther]);
  const r = blockLines({ code: "restricted", quota: null }, "free", true);
  assert.deepEqual(r, [CW.restricted, CW.restrictedHelp, CW.savedStay]);
  assert.ok(!r.slice(0, 1).some((l) => UPGRADE.test(l)) && !/usage|quota|upgrade/i.test(r.join(" ")), "no usage or upgrade claim");
  assert.equal(blockLines(eg, "free", false).includes(CW.savedStay), false, "Grace's not saved lines win while something is unsaved");
});
await ok("sign in lines: with a copy only after the verified unlock, without a copy, and a codeless 402; no account details", () => {
  const eg = { code: "exceed_egress_quota", quota: "egress" };
  assert.deepEqual(signInLines(eg, { hasCopy: true, opened: true }), ["You cannot sign in right now. Your Supabase plan has used up its data for this month.", CW.opened]);
  assert.deepEqual(signInLines(eg, { hasCopy: true, opened: false }), [signInLines(eg, { hasCopy: null, opened: false })[0]], "not 'opened' before the unlock verified it");
  assert.deepEqual(signInLines(eg, { hasCopy: false, opened: false })[1], CW.noCopy);
  assert.deepEqual(signInLines({ code: "restricted", quota: null }, { hasCopy: null, opened: false }), [CW.signInRestricted]);
  assert.ok(!UPGRADE.test(CW.signInRestricted));
});

// ---------- readings and the rules ----------
const sample = (db: number, files = 0, got = NOW) => ({ db, files, ro: false, at: got, got });
const cloud = (o: Partial<Parameters<typeof cloudReadings>[0]>) => cloudReadings({ sample: null, live: true, state: "ok", plan: null, project: "p1", now: NOW, ...o });
await ok("readings: Free database size is exact against 500 MB; Pro is a lower bound against 8 GB (no amount left); egress is never a number", () => {
  const [dbFree] = cloud({ sample: sample(460 * MB), plan: "free" });
  assert.equal(dbFree.bound, "exact"); assert.equal(dbFree.limitKind, "hard");
  assert.deepEqual(rowLines(dbFree, NOW), { value: "460 MB of 500 MB used. 40 MB left.", notes: [CW.hardNote, "Checked just now"] });
  const [dbPro, files, egress] = cloud({ sample: sample(279 * MB, 0), plan: "pro" });
  assert.equal(dbPro.bound, "lower"); assert.equal(dbPro.limitKind, "allowance"); assert.equal(rowName(dbPro), "Your online storage");
  assert.deepEqual(rowLines(dbPro, NOW), { value: "Your list uses 279 MB of the 8 GB in your plan. Supabase does not say how full the whole disk is.", notes: [CW.allowanceNote, "Checked just now"] });
  assert.ok(!/left/.test(rowLines(dbPro, NOW).value), "a lower bound never shows an amount left");
  assert.equal(files.bound, "lower"); assert.equal(files.scope.level, "org");
  assert.equal(rowLines(egress, NOW).value, CW.egress);
  assert.equal(egress.state, "unavailable"); assert.equal(egress.used, null);
  const [dbNone] = cloud({ sample: sample(155 * MB) });
  assert.equal(rowLines(dbNone, NOW).value, "155 MB used. Choose your plan to see the limit.");
});
await ok("readings: cached and stale labels, failed, not set up, primary owner only, Cincee not linked", () => {
  const [cached] = cloud({ sample: sample(100 * MB, 0, NOW - 2 * H), live: false, plan: "free" });
  assert.equal(cached.freshness, "cached"); assert.ok(rowLines(cached, NOW).notes.includes("From 2 h ago"));
  const [stale] = cloud({ sample: sample(100 * MB, 0, NOW - 30 * H), live: true, plan: "free" });
  assert.equal(stale.freshness, "stale"); assert.ok(rowLines(stale, NOW).notes.includes("From 30 h ago. It may have changed since."));
  assert.equal(rowLines(cloud({ state: "failed" })[0], NOW).value, CW.failed);
  assert.equal(rowLines(cloud({ state: "notSetUp" })[0], NOW).value, CW.notSetUp);
  assert.equal(rowLines(cloud({ state: "denied" })[0], NOW).value, CW.primaryOnly);
  assert.equal(rowLines(notLinkedReading("cincee"), NOW).value, CW.notLinked);
});
const rule = (rs: Reading[], prev: Alerts = {}, now = NOW, resetDay: number | null = null) => applyRule(rs, prev, resetDay, now);
const dbAt = (used: number, o: Partial<Parameters<typeof cloudReadings>[0]> = {}) => cloud({ sample: sample(used, 0, o.now ?? NOW), plan: "free", ...o }).slice(0, 1);
await ok("10% edge: exactly 10% left warns once; just over does not; the line names what is left", () => {
  assert.equal(rule(dbAt(449.99 * MB)).shown.length, 0, "10.002% left: no warning");
  const r = rule(dbAt(450 * MB));
  assert.equal(r.shown.length, 1, "10% left: a warning");
  assert.equal(warningLine(r.shown[0]), "Your online storage is nearly full. 50 MB left.");
  const again = rule(dbAt(460 * MB), r.alerts);
  assert.equal(again.shown.length, 1, "it stays (still the same warning, not a new one)");
  assert.deepEqual(again.alerts, { ...r.alerts }, "once per cycle: no new alert");
});
await ok("recovery and re-alert: under 15% left does not re-arm; 15% or more does, and the next crossing warns again; dismiss holds in the cycle", () => {
  let a = rule(dbAt(455 * MB)).alerts;
  a = dismissAlert(a, Object.keys(a)[0]);
  assert.equal(rule(dbAt(455 * MB), a).shown.length, 0, "dismissed: hidden");
  const mid = rule(dbAt(430 * MB), a);   // 14% left
  assert.equal(mid.shown.length, 0); assert.equal(Object.values(mid.alerts)[0].fired, true, "not re-armed under 15%");
  assert.equal(rule(dbAt(456 * MB), mid.alerts).shown.length, 0, "no second alert in the same episode");
  const back = rule(dbAt(425 * MB), mid.alerts);   // 15% left
  assert.equal(Object.keys(back.alerts).length, 0, "re-armed at 15% left");
  assert.equal(rule(dbAt(452 * MB), back.alerts).shown.length, 1, "the next crossing warns again");
});
await ok("new cycle and raised limit re-arm; the cycle follows the reset day the developer entered, else the month", () => {
  const first = rule(dbAt(455 * MB)).alerts;
  const k = Object.keys(first)[0];
  const dismissed = dismissAlert(first, k);
  const nextMonth = NOW + 15 * 24 * H;
  assert.equal(rule(dbAt(455 * MB, { now: nextMonth }), dismissed, nextMonth).shown.length, 1, "a new month warns again");
  assert.equal(cycleKey(null, Date.parse("2026-12-20T00:00:00Z")), "m:2026-12");
  assert.equal(cycleKey(25, Date.parse("2026-12-20T00:00:00Z")), "d:2026-11-25");
  assert.equal(cycleKey(25, Date.parse("2026-12-26T00:00:00Z")), "d:2026-12-25");
  const pro = cloud({ sample: sample(7.3 * GB), plan: "pro" }).slice(0, 1);
  const proA = rule(pro).alerts;
  assert.equal(Object.keys(proA).length, 1);
  const team = { ...pro[0], limit: 16 * GB };
  assert.equal(Object.keys(rule([team], dismissAlert(proA, Object.keys(proA)[0])).alerts).length, 0, "a raised limit re-arms");
});
await ok("lower bound: at 90% a distinct 'at least' warning with no amount left; re-armed under 85%", () => {
  const pro = (used: number) => cloud({ sample: sample(used), plan: "pro" }).slice(0, 1);
  assert.equal(rule(pro(7.19 * GB)).shown.length, 0);
  const r = rule(pro(7.2 * GB));
  assert.equal(r.shown.length, 1);
  assert.equal(warningLine(r.shown[0]), "Your list alone fills at least 90% of the disk in your plan. Supabase shows how full it is.");
  assert.ok(!/left/.test(warningLine(r.shown[0])));
  assert.equal(Object.values(rule(pro(6.9 * GB), r.alerts).alerts)[0]?.fired, true, "86%: still armed off");
  assert.equal(Object.keys(rule(pro(6.7 * GB), r.alerts).alerts).length, 0, "under 85%: re-armed");
});
await ok("never a warning for cached, stale, failed, unknown, plan not set, egress or the browser estimate", () => {
  const near = 480 * MB;
  assert.equal(rule(cloud({ sample: sample(near, 0, NOW - H), live: false, plan: "free" })).shown.length, 0, "cached");
  assert.equal(rule(cloud({ sample: sample(near, 0, NOW - 30 * H), plan: "free" })).shown.length, 0, "stale");
  assert.equal(rule(cloud({ state: "failed", plan: "free" })).shown.length, 0, "failed");
  assert.equal(rule(cloud({ sample: sample(near) })).shown.length, 0, "plan not set");
  assert.equal(rule([browserReading({ usage: 99, quota: 100 }, NOW)]).shown.length, 0, "browser");
  const eg = cloud({ plan: "free" })[2];
  assert.equal(rule([eg]).shown.length, 0, "egress");
});
await ok("device space: exact 10% rule, Mac and phone words never mention plans or Supabase; the browser row is labelled as the browser's", () => {
  const mac = deviceReading({ available: 40 * GB, total: 460 * GB, asOf: NOW }, "macOS volume", NOW);
  const r = rule([mac]);
  assert.equal(r.shown.length, 1);
  assert.equal(warningLine(r.shown[0]), "This Mac is nearly full. 40 GB free.");
  const phone = deviceReading({ available: 10 * GB, total: 128 * GB, asOf: NOW }, "Android StatFs", NOW);
  assert.equal(warningLine(rule([phone]).shown[0]), "This phone is nearly full. 10 GB free.");
  assert.ok(!/plan|supabase|upgrade/i.test(CW.macLow + CW.phoneLow));
  assert.equal(rowLines(mac, NOW).value, "40 GB free of 460 GB");
  const b = rowLines(browserReading({ usage: 2 * MB, quota: 10 * GB }, NOW), NOW);
  assert.deepEqual(b, { value: "2 MB of 10 GB used for this website", notes: [CW.browserNote] });
  assert.equal(cleanDevice({ type: "capacity:device:reply", available: null, total: null, asOf: null }), null, "the Mac's 'cannot say'");
  assert.equal(cleanDevice({ type: "capacity:device", error: "locked" }), null, "the phone's refusal");
  assert.equal(cleanDevice({ available: 5, total: 4, asOf: 1 }), null, "free above total");
  assert.deepEqual(cleanDevice({ type: "capacity:device:reply", available: 3e9, total: 5e11, asOf: NOW }), { available: 3e9, total: 5e11, asOf: NOW });
});
await ok("two projects are never combined without a provider confirmed organisation id; with the same id, one row", () => {
  const blk = { code: "exceed_egress_quota", quota: "egress", since: 5 };
  assert.equal(blockRows([{ project: "vault", org: null, block: blk }, { project: "cincee", org: null, block: { ...blk, since: 3 } }]).length, 2);
  const one = blockRows([{ project: "vault", org: "org-a", block: blk }, { project: "cincee", org: "org-a", block: { ...blk, since: 3 } }]);
  assert.equal(one.length, 1); assert.deepEqual(one[0].projects, ["vault", "cincee"]); assert.equal(one[0].block.since, 3);
  assert.equal(blockRows([{ project: "vault", org: "org-a", block: blk }, { project: "cincee", org: "org-b", block: blk }]).length, 2);
  const a = cloud({ project: "vault" })[1].scope.id, b = cloud({ project: "cincee" })[1].scope.id;
  assert.notEqual(a, b, "file storage of two projects is never one organisation row");
});

// ---------- the sampler ----------
function fakeSampler(answers: RpcResult[], may = () => true) {
  let now = NOW; const calls: number[] = [];
  const s = new CapacitySampler({ now: () => now, may, read: async () => { calls.push(now); return answers.length > 1 ? answers.shift()! : answers[0]; } });
  return { s, calls, at: (t: number) => { now = t; }, get now() { return now; } };
}
const OKDATA: RpcResult = { ok: true, data: { v: 1, db: 279e6, files: 0, ro: false, at: "2026-12-20T12:00:00Z" } };
await ok("sampler: single flight, every 6 h from the nudge, 15 min from the panel, Measure now once a minute", async () => {
  const f = fakeSampler([OKDATA]);
  f.s.begin(null);
  assert.equal(f.s.poke("open"), true); assert.equal(f.s.poke("open"), false, "single flight"); await f.s.settled();
  assert.equal(f.s.state, "ok"); assert.equal(f.s.live, true);
  f.at(NOW + 5 * H); assert.equal(f.s.poke("nudge"), false, "5 h: not due");
  f.at(NOW + 6 * H + 1); assert.equal(f.s.poke("nudge"), true, "over 6 h: due from the existing nudge"); await f.s.settled();
  f.at(NOW + 6 * H + 10 * MIN); assert.equal(f.s.poke("panel"), false);
  f.at(NOW + 6 * H + 16 * MIN); assert.equal(f.s.poke("panel"), true); await f.s.settled();
  assert.equal(f.s.poke("manual"), false, "Measure now: once a minute");
  f.at(f.now + MIN); assert.equal(f.s.poke("manual"), true); await f.s.settled();
  assert.equal(f.calls.length, 4);
});
await ok("sampler: never while it may not (local, paused, blocked, hidden, not the primary owner)", async () => {
  let may = false;
  const f = fakeSampler([OKDATA], () => may);
  f.s.begin(null);
  for (const r of ["open", "nudge", "panel", "manual"] as const) assert.equal(f.s.poke(r), false);
  may = true; assert.equal(f.s.poke("nudge"), true); await f.s.settled();
  assert.equal(f.calls.length, 1);
});
await ok("sampler: missing function is 'Not set up' and denied (42501) is primary owner only, neither asked again until the next unlock", async () => {
  for (const [why, state] of [["missing", "notSetUp"], ["denied", "denied"]] as const) {
    const f = fakeSampler([{ ok: false, why }]);
    f.s.begin(null); f.s.poke("open"); await f.s.settled();
    assert.equal(f.s.state, state);
    f.at(NOW + 7 * H); for (const r of ["nudge", "panel", "manual"] as const) assert.equal(f.s.poke(r), false);
    assert.equal(f.calls.length, 1);
    f.s.end(); f.s.begin(null); assert.equal(f.s.poke("open"), true, "the next unlock asks once more");
  }
});
await ok("sampler: offline and failed reads retry at 5 min, 30 min and 2 h, then stop until the next unlock; a quota answer is not a failure", async () => {
  const f = fakeSampler([{ ok: false, why: "offline" }]);
  f.s.begin(null); f.s.poke("open"); await f.s.settled();
  assert.equal(f.s.state, "failed");
  const tries = [5 * MIN, 30 * MIN, 2 * H];
  let t = NOW;
  for (const w of tries) {
    f.at(t + w - 1000); assert.equal(f.s.poke("nudge"), false);
    f.at(t + w); assert.equal(f.s.poke("nudge"), true); await f.s.settled(); t += w;
  }
  f.at(t + 10 * H); assert.equal(f.s.poke("nudge"), false, "stopped");
  assert.equal(f.calls.length, 4);
  const calls: number[] = [];
  const q = { s: new CapacitySampler({ now: () => NOW, may: () => calls.length === 0, read: async () => { calls.push(1); return { ok: false, why: "quota" } as RpcResult; } }) };   // the block was recorded: ineligible
  q.s.begin(null); q.s.poke("open"); await q.s.settled();
  assert.equal(q.s.fails, 0); assert.equal(q.s.state, "unknown");
  const bad = fakeSampler([{ ok: true, data: { v: 2, db: "lots" } }]);
  bad.s.begin(null); bad.s.poke("open"); await bad.s.settled();
  assert.equal(bad.s.state, "failed", "an answer it cannot read is a failure, never a guess");
});
await ok("sampler cache: scoped per unlock, cleared on end; an answer that lands after the end is dropped", async () => {
  const store = new Map<string, unknown>();
  const cache = (k: string) => ({ load: () => (store.get(k) as never) ?? null, save: (v: unknown) => { if (v) store.set(k, v); else store.delete(k); } });
  const f = fakeSampler([OKDATA]);
  f.s.begin(cache("p|u1")); f.s.poke("open"); await f.s.settled();
  assert.ok(store.has("p|u1"));
  f.s.end(); assert.equal(store.has("p|u1"), false, "lock clears it"); assert.equal(f.s.sample, null);
  store.set("p|u2", { db: 1, files: 0, ro: false, at: NOW - H, got: NOW - H });
  f.s.begin(cache("p|u2")); assert.equal(f.s.live, false); assert.equal(f.s.sample?.db, 1, "this account's saved reading, labelled cached");
  let release!: () => void;
  const slow = new CapacitySampler({ now: () => NOW + 7 * H, may: () => true, read: () => new Promise<RpcResult>((r) => { release = () => r(OKDATA); }) });
  slow.begin(cache("p|u3")); slow.poke("open");
  slow.end();
  release(); await slow.settled();
  assert.equal(slow.sample, null); assert.equal(store.has("p|u3"), false, "nothing written after the end");
});

// ---------- the repeat signal ----------
await ok("repeat signal: 3 records in backoff within an hour, or one record 6 times; counts only; quiet 30 min or drained ends it; once per episode", () => {
  const w = new RepeatWatch();
  const f = (n: number, ago: number) => ({ n, last: NOW - ago });
  assert.equal(w.update([f(3, MIN), f(3, MIN), f(2, MIN)], NOW), 0, "two in backoff: nothing");
  assert.equal(w.update([f(5, MIN)], NOW), 0, "one record 5 times: nothing");
  assert.equal(w.update([f(3, MIN), f(4, 2 * MIN), f(3, 3 * MIN)], NOW), 3);
  assert.equal(repeatLine(3), "This device keeps trying to send the same 3 changes. It now waits longer in between.");
  assert.equal(w.update([f(3, 31 * MIN), f(4, 31 * MIN), f(3, 31 * MIN)], NOW), 0, "30 quiet minutes end it");
  assert.equal(w.update([f(6, MIN)], NOW), 1);
  assert.equal(repeatLine(1), CW.repeatOne);
  w.dismiss();
  assert.equal(w.update([f(7, 0)], NOW), 0, "dismissed: not again in this episode");
  assert.equal(w.update([], NOW), 0, "drained");
  assert.equal(w.update([f(6, 0)], NOW), 1, "a new episode shows again");
  assert.equal(new RepeatWatch().update([f(3, 2 * H), f(3, 2 * H), f(3, 2 * H), f(1, 0)], NOW), 0, "older than an hour does not count");
});
await ok("bytes: decimal units as Supabase bills", () => {
  assert.equal(fmtBytes(279_000_000), "279 MB"); assert.equal(fmtBytes(8e9), "8 GB"); assert.equal(fmtBytes(7.25e9), "7.3 GB"); assert.equal(fmtBytes(0), "0 B");
});

// ---------- review round 1 regression cases ----------
await ok("r1 finding 1: a quota answer that leaves the sampler eligible (no block recorded) backs off like a failure", async () => {
  const f = fakeSampler([{ ok: false, why: "quota" }], () => true);
  f.s.begin(null); f.s.poke("open"); await f.s.settled();
  assert.equal(f.s.fails, 1, "counted as a failure");
  for (let i = 1; i <= 59; i++) { f.at(NOW + i * 5000); f.s.poke("nudge"); }
  assert.equal(f.calls.length, 1, "no read on the next five minutes of nudges");
  f.at(NOW + 5 * MIN); assert.equal(f.s.poke("nudge"), true, "the 5 minute retry");
});
await ok("r1 finding 3: the verified quota local list carries the help for its quota and plan; the lock note never joins an unrelated refusal", () => {
  const eg = { code: "exceed_egress_quota", quota: "egress" };
  assert.deepEqual(localBlockLines(eg, "free"), [signInLines(eg, { hasCopy: null, opened: false })[0], CW.opened, CW.helpEgressFree]);
  assert.equal(localBlockLines(eg, "team")[2], CW.helpEgressPaid);
  assert.equal(localBlockLines(eg, null)[2], CW.helpEgressNoPlan);
  assert.equal(localBlockLines({ code: "exceed_db_size_quota", quota: "db_size" }, "free")[2], CW.helpDb);
  assert.equal(localBlockLines({ code: "exceed_storage_size_quota", quota: "storage_size" }, "pro")[2], CW.helpFiles);
  assert.equal(localBlockLines({ code: "exceed_weird_quota", quota: "weird" }, "pro")[2], CW.helpOther);
  const line = signInLines(eg, { hasCopy: null, opened: false })[0];
  assert.equal(lockNote(line, ""), line, "locked and idle: the block line");
  assert.equal(lockNote(line, "Wrong username or passphrase."), null, "an unrelated refusal says only its own reason");
  assert.equal(lockNote(null, ""), null);
});
await ok("r1 finding 4: Pro and Team name the disk allowance with a lower bound rounded down; a disk_size block gets no database size advice", () => {
  assert.equal(fmtBytes(7.25e9, true), "7.2 GB"); assert.equal(fmtBytes(279_900_000, true), "279 MB"); assert.equal(fmtBytes(7.25e9), "7.3 GB");
  assert.equal(fmtBytes(1e12 - 1, true), "999 GB");
  assert.equal(fmtBytes(2e12 - 1, true), "1.9 TB");
  const [disk] = cloud({ sample: sample(279_900_000), plan: "team" });
  assert.equal(rowName(disk), "Your online storage");
  assert.equal(rowLines(disk, NOW).value, "Your list uses 279 MB of the 8 GB in your plan. Supabase does not say how full the whole disk is.");
  assert.deepEqual(rowLines(disk, NOW).notes, [CW.allowanceNote, "Checked just now"]);
  const [files] = cloud({ sample: sample(1, 99_990_000_000), plan: "pro" }).slice(1);
  assert.equal(rowLines(files, NOW).value, "At least 99 GB of 100 GB used", "a lower bound never rounds up");
  const disk402 = { code: "exceed_disk_size_quota", quota: "disk_size" };
  assert.equal(blockHelp(disk402, "pro"), CW.helpOther);
  assert.equal(blockLines(disk402, "pro", false)[0], "Sync is paused. Your Supabase plan has used up its allowance (exceed_disk_size_quota).");
});
await ok("r1 finding 6: invalid numbers are refused; a failed refresh keeps a saved reading that says so; the block publishes another page's change and recovers only on its own operation", async () => {
  assert.equal(parseCapacity({ v: 1, db: 279e6, files: null, ro: false, at: 1 }, NOW), null, "a null file total");
  assert.equal(parseCapacity({ v: 1, db: "279000000", files: 0, ro: false, at: 1 }, NOW), null, "a string");
  const valid = { v: 1, db: 279e6, files: 0, ro: false, at: 1 };
  assert.ok(parseCapacity(valid, NOW));
  for (const bad of [{ db: 0.1 }, { files: false }, { files: Number.MAX_SAFE_INTEGER + 1 }, { at: null }, { ro: "false" }])
    assert.equal(parseCapacity({ ...valid, ...bad }, NOW), null);
  const f = fakeSampler([OKDATA, { ok: false, why: "failed" }]);
  f.s.begin(null); f.s.poke("open"); await f.s.settled();
  f.at(NOW + 7 * H); f.s.poke("nudge"); await f.s.settled();
  assert.equal(f.s.live, false, "no longer live");
  const [db] = cloud({ sample: f.s.sample, live: f.s.live, state: f.s.state, plan: "free", now: NOW + 7 * H });
  assert.equal(db.freshness, "cached"); assert.equal(db.refreshFailed, true);
  assert.deepEqual(rowLines(db, NOW + 7 * H).notes.slice(-2), ["From 7 h ago", CW.failed]);
  assert.equal(applyRule([{ ...db, used: 499e6 }], {}, null, NOW + 7 * H).shown.length, 0, "a saved reading never warns");
  let stored: BlockStored | null = null;
  const a = new QuotaBlocked({ load: () => stored, save: (v) => { stored = v; } });
  const b = new QuotaBlocked({ load: () => stored, save: (v) => { stored = v; } });
  let heard = 0; b.subscribe(() => heard++);
  a.hit({ code: "exceed_egress_quota", quota: "egress" }, 1000, a.observeRequest(1000), "role");
  assert.equal(b.load(), true); assert.equal(heard, 1, "the other page's subscribers hear the block");
  const inFlight = a.state;
  a.hit({ code: "exceed_egress_quota", quota: "egress" }, 3000, a.observeRequest(2900), "role");
  assert.equal(a.prove(inFlight), false, "a slow sign in or probe cannot clear a newer refusal");
  assert.equal(a.recovered("capacity", 4000), false, "another resource answering is no proof");
  assert.equal(a.recovered("role", 2000), false, "sent before the newest refusal");
  assert.equal(a.recovered("role", 3500), true, "its own retry after the newest refusal");
  a.clear(4000);
  assert.equal(b.load(), true); assert.equal(heard, 2, "and the recovery");
  assert.equal(b.load(), false); assert.equal(heard, 2, "no duplicate recovery");
  a.hit({ code: "restricted", quota: null }, 5000);
  b.load();
  const probing = b.state;
  a.hit({ code: "restricted", quota: null }, 6000);
  assert.equal(b.prove(probing), false, "a peer recorded a newer refusal before its event was delivered");
  assert.equal(b.state?.at, 6000);
  stored = { clearedAt: 5500 };
  assert.equal(b.load(), false, "stale recovery ignored");
  assert.ok(b.blocked());
});
await ok("a delayed 402 cannot undo a peer clear, even in a timestamp tie and in either event order", () => {
  const hit = { code: "exceed_egress_quota", quota: "egress" };
  let stored: BlockStored | null = null;
  const shared = { load: () => stored, save: (v: BlockStored | null) => { stored = v; } };
  const a = new QuotaBlocked(shared);
  const b = new QuotaBlocked(shared);
  a.hit(hit, 1000, a.observeRequest(900), "capacity");
  b.load();
  let transitions = 0;
  b.subscribe(() => transitions++);
  const earlier = b.observeRequest(2000);
  a.clear(3000);
  assert.equal(b.hit(hit, 4000, earlier, "role"), false);
  assert.deepEqual(stored, { clearedAt: 3000 }, "the delayed response did not write");
  assert.equal(b.state, null);
  assert.equal(b.load(), false, "the later event does not repeat recovery");
  assert.equal(transitions, 1);
  for (const eventFirst of [false, true]) {
    const clearAt = eventFirst ? 5200 : 4200;
    a.hit(hit, clearAt - 100);
    b.load();
    const inFlight = b.observeRequest(clearAt);
    a.clear(clearAt);
    if (eventFirst) assert.equal(b.load(), true);
    assert.equal(b.hit(hit, clearAt + 50, inFlight), false, "the peer clear wins a timestamp tie");
    assert.deepEqual(stored, { clearedAt: clearAt });
    assert.equal(b.load(), false, "a later delivery does not repeat recovery");
    assert.equal(b.hit(hit, clearAt + 50, b.observeRequest(clearAt), "capacity"), true, "a new request that observed the clear can re-block in the same millisecond");
  }
  const legacy = new QuotaBlocked({ load: () => ({ ...hit, since: 100, op: "refresh" } as unknown as BlockState), save() {} });
  assert.equal(legacy.state?.op, undefined, "ignore old unvalidated refresh keys");
});
await ok("recovery keys exclude paths and never carry forward to an unknown operation", () => {
  const hit = { code: "exceed_egress_quota", quota: "egress" };
  const raw = "POST /storage/v1/object/private/fictional-id";
  const b = new QuotaBlocked({ load: () => ({ ...hit, since: 1, op: raw } as BlockState), save: () => {} });
  assert.equal(b.state?.op, undefined, "ignore legacy paths");
  b.hit(hit, 10, b.observeRequest(9), "role");
  b.hit(hit, 11);
  assert.equal(b.state?.op, undefined);
  assert.equal(b.recovered("role", 12), false);
  assert.equal(b.prove(b.state), true);
});
await ok("a retained sample cannot expose totals after denial or function removal, or renew an old warning after failure", async () => {
  for (const why of ["denied", "missing"] as const) {
    const f = fakeSampler([OKDATA, { ok: false, why }]);
    f.s.begin(null); f.s.poke("open"); await f.s.settled();
    f.at(NOW + 7 * H); f.s.poke("nudge"); await f.s.settled();
    assert.equal(f.s.live, false);
    assert.equal(f.s.sample, null);
    assert.equal(f.s.state, why === "missing" ? "notSetUp" : "denied");
  }
  const first = rule(dbAt(499 * MB));
  assert.equal(rule(dbAt(499 * MB, { state: "failed" }), first.alerts).shown.length, 0);
});

console.log(`\n${passed} passed, ${failed} failed`);
if (failed) process.exit(1);
