// Egress incident (19 Dec 2026), round 2: the pure rules of core/quotagate.ts (the background loops' quota pause and the per
// record stale cap). The wiring (core/vault.ts watchedFetch, flush, runSync, nudge, the probe) is in tests/egress-livelock.test.ts.
// FICTIONAL values only. Run: node --experimental-strip-types tests/quotagate.test.ts
import assert from "node:assert/strict";
import { LoopPause, PAUSE_FIRST_MS, PAUSE_MAX_MS, RETRY_MS, STALE_QUIET_MS, isLoopPath, isQuotaAnswer, pauseLog, staleAgain, staleWaiting, type PauseState } from "../src/core/quotagate.ts";

let passed = 0;
const check = (name: string, f: () => void) => { f(); passed++; console.log(`ok - ${name}`); };
const MIN = 60_000;
const memory = () => { let kept: PauseState | null = null; return { get: () => kept, store: { load: () => kept, save: (v: PauseState | null) => { kept = v; } } }; };

check("a quota answer is a 402 or the provider's own exceed_*_quota code, on any status (review r1: a 500 with the code)", () => {
  assert.equal(isQuotaAnswer(402), true);
  assert.equal(isQuotaAnswer(500, '{"message":"Service restricted: exceed_egress_quota"}'), true);
  assert.equal(isQuotaAnswer(403, '{"code":"exceed_db_size_quota"}'), true);
  assert.equal(isQuotaAnswer(500, '{"message":"internal error"}'), false);
  assert.equal(isQuotaAnswer(403, '{"code":"42501","message":"permission denied for table records"}'), false);
});

check("only the background loops' own vault paths can start a pause", () => {
  for (const p of ["/rest/v1/records", "/rest/v1/inbox", "/rest/v1/workspace_keys", "/rest/v1/rpc/vault_probe"]) assert.equal(isLoopPath(p), true, p);
  for (const p of ["/rest/v1/user_keys", "/rest/v1/rpc/vault_role", "/rest/v1/rpc/phone_pair", "/functions/v1/vault-auth", "/auth/v1/token", "/realtime/v1/api/broadcast", "/rest/v1/records_extra"]) assert.equal(isLoopPath(p), false, p);
});

check("a loop's quota answer starts a 15 minute pause once; later loop answers change nothing", () => {
  const g = new LoopPause(undefined, 0);
  assert.equal(g.paused(), false);
  assert.equal(g.refused(0), true);
  assert.equal(g.until, PAUSE_FIRST_MS);
  assert.equal(g.refused(5 * MIN), false, "already paused: an answer to an older request does not grow the wait");
  assert.equal(g.until, PAUSE_FIRST_MS);
  assert.equal(g.waiting(PAUSE_FIRST_MS - 1), true);
  assert.equal(g.begin(PAUSE_FIRST_MS - 1), null, "no probe before the wait ends");
});

check("review r1: one probe at a time, and only the current probe's own result changes the pause (generations)", () => {
  const g = new LoopPause(undefined, 0);
  g.refused(0);
  const p1 = g.begin(PAUSE_FIRST_MS)!;
  assert.ok(p1 > 0);
  assert.equal(g.begin(PAUSE_FIRST_MS), null, "single flight");
  assert.equal(g.refused(PAUSE_FIRST_MS, p1), true, "the probe's quota answer doubles the wait");
  assert.equal(g.until - PAUSE_FIRST_MS, 2 * PAUSE_FIRST_MS);
  assert.equal(g.succeeded(p1), false, "a late answer of that same, finished probe never ends the renewed pause");
  assert.equal(g.paused(), true);
  const p2 = g.begin(g.until)!;
  assert.notEqual(p2, p1);
  assert.equal(g.refused(g.until, p1), false, "an old probe's answer is ignored");
  g.failed(g.until, p1);
  assert.equal(g.probing, p2, "an old probe's failure is ignored too");
  assert.equal(g.succeeded(p2), true);
  assert.equal(g.paused(), false);
  assert.equal(g.succeeded(p2), false, "once only");
});

check("a probe with no usable answer tries again a minute later, the wait unchanged; the wait never passes 4 hours", () => {
  const g = new LoopPause(undefined, 0);
  g.refused(0);
  let p = g.begin(PAUSE_FIRST_MS)!;
  g.failed(PAUSE_FIRST_MS, p);
  assert.equal(g.until, PAUSE_FIRST_MS + RETRY_MS);
  assert.equal(g.step, PAUSE_FIRST_MS);
  for (let i = 0; i < 10; i++) { const now = g.until; p = g.begin(now)!; g.refused(now, p); }
  assert.equal(g.step, PAUSE_MAX_MS);
});

check("the stored pause: kept across a reopen, scoped by the caller's store, and a restored deadline bounded by now", () => {
  const m = memory();
  const a = new LoopPause(m.store, 0);
  a.refused(0);
  assert.deepEqual(m.get(), { until: PAUSE_FIRST_MS, step: PAUSE_FIRST_MS });
  const b = new LoopPause(m.store, MIN);
  assert.equal(b.waiting(MIN), true, "a reopen stays paused");
  // A clock that was far ahead when the pause was stored: the restored wait is never longer than one step from now.
  const far = memory(); far.store.save({ until: 9_000_000_000_000, step: PAUSE_FIRST_MS });
  const c = new LoopPause(far.store, 0);
  assert.equal(c.until, PAUSE_FIRST_MS);
  const odd = memory(); odd.store.save({ until: 5, step: 10 * PAUSE_MAX_MS });
  assert.equal(new LoopPause(odd.store, 0).step, PAUSE_MAX_MS);
  const other = memory();
  assert.equal(new LoopPause(other.store, MIN).paused(), false, "another project's store is its own");
  const broken = new LoopPause({ load: () => { throw new Error("no storage"); }, save: () => { throw new Error("no storage"); } }, 0);
  broken.refused(0);
  assert.equal(broken.paused(), true, "without storage the pause still holds for this page");
});

check("the log names the observed status (review r1 nit)", () => {
  assert.match(pauseLog(403, PAUSE_FIRST_MS, 0, PAUSE_FIRST_MS), /answered 403/);
  assert.match(pauseLog(402, PAUSE_FIRST_MS, 0, PAUSE_FIRST_MS), /answered 402/);
});

check("stale cap: two quick refusals are free, then 1, 2, 4 ... minutes; a quiet record starts again", () => {
  let r = staleAgain(undefined, 0);
  assert.deepEqual([r.n, r.until], [1, 0]);
  r = staleAgain(r, 1000);
  assert.deepEqual([r.n, r.until], [2, 0]);
  r = staleAgain(r, 2000);
  assert.deepEqual([r.n, r.until], [3, 2000 + MIN]);
  assert.equal(staleWaiting(r, 2000 + MIN - 1), true);
  assert.equal(staleWaiting(r, 2000 + MIN), false);
  r = staleAgain(r, 2000 + MIN);
  assert.equal(r.until - r.last, 2 * MIN);
  for (let i = 0; i < 10; i++) r = staleAgain(r, r.until);
  assert.equal(r.until - r.last, 60 * MIN, "never more than an hour");
  r = staleAgain(r, r.until + STALE_QUIET_MS + 1);
  assert.deepEqual([r.n, r.until], [1, 0], "a new run");
});

console.log(`\n${passed} passed`);
