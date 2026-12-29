// Run: node --experimental-strip-types tests/pulse-done.test.ts
// Master 1.89 (gospush): the page tells the phone's shell which vault probe its background check synced against, so a change
// that lands on the server in the 3.5 seconds between that sync and "done" is not taken for seen (gos/pulsedone.ts; the
// shell's side is ps-gos ProbeMark.kt and PulseCoreTest). FICTIONAL values only.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { pulseDoneMessage, syncedParts } from "../src/gos/pulsedone.ts";

let n = 0;
const ok = (name: string, fn: () => void) => { fn(); n++; console.log("ok -", name); };
const read = (p: string) => readFileSync(new URL(`../${p}`, import.meta.url), "utf8");

const seen = { r: "2026-12-11T21:03:57.028+00:00", rfp: "9f2c41d07a66b3e5", i: "5be0cd19137e2179", k: "c3ab8ff13720e8ad" };

ok("a check that worked carries the probe it synced against", () => {
  const m = pulseDoneMessage(true, seen);
  assert.deepEqual(m, { type: "pulse:done", ok: true, probe: seen });
  // "type" stays first: the shell tells some messages apart by how the text begins.
  assert.equal(JSON.stringify(m).startsWith('{"type":"pulse:done","ok":true,"probe":{'), true);
  // The parts are in a fixed order, whatever order the vault filled them in.
  assert.deepEqual(Object.keys(pulseDoneMessage(true, { rfp: "b", k: "c", r: "a" }).probe!), ["k", "r", "rfp"]);
});

ok("a part that was never read, or failed, is left out", () => {
  // Most accounts never read the sealed inbox: no "i". The shell then does not hold the page to the inbox's hash.
  assert.deepEqual(pulseDoneMessage(true, { r: seen.r, rfp: seen.rfp, k: seen.k, i: undefined }).probe, { k: seen.k, r: seen.r, rfp: seen.rfp });
  assert.deepEqual(syncedParts({ r: null, rfp: "", k: seen.k }), { k: seen.k });
});

ok("no probe after a check that failed, or that synced nothing", () => {
  assert.deepEqual(pulseDoneMessage(false, seen), { type: "pulse:done", ok: false });
  assert.deepEqual(pulseDoneMessage(true, {}), { type: "pulse:done", ok: true });
  assert.deepEqual(pulseDoneMessage(true, null), { type: "pulse:done", ok: true });
  assert.deepEqual(pulseDoneMessage(true, undefined), { type: "pulse:done", ok: true });
  // An older database without the probe leaves every part empty: the shell keeps its old behaviour.
  assert.deepEqual(pulseDoneMessage(true, { r: undefined, rfp: undefined, i: undefined, k: undefined }), { type: "pulse:done", ok: true });
});

ok("only short names and text values travel", () => {
  const odd = { r: seen.r, "not a key": "x", UPPER: "x", n: 7, o: { deep: 1 }, long: "x".repeat(201), fine_1: "y" } as Record<string, unknown>;
  assert.deepEqual(syncedParts(odd), { fine_1: "y", r: seen.r });
  const many: Record<string, string> = {};
  for (let i = 0; i < 40; i++) many[`p${i}`] = "v";
  assert.equal(Object.keys(syncedParts(many)).length, 12);
  assert.deepEqual(syncedParts("text" as unknown as Record<string, unknown>), {});
});

ok("the page reads it right after its sync and before the 3.5 second wait", () => {
  const b = read("src/gos/bridge.ts");
  const pulse = b.slice(b.indexOf("async function pulse("), b.indexOf("/** The next two days of real meetings"));
  const at = (s: string) => { const i = pulse.indexOf(s); assert.notEqual(i, -1, s); return i; };
  assert.ok(at("await sync();") < at("synced = syncedProbe();"));
  assert.ok(at("synced = syncedProbe();") < at("setTimeout(r, 3500)"));
  // And before the lock at the end, which forgets what the vault had seen.
  assert.ok(at("synced = syncedProbe();") < at("lock();"));
  assert.ok(at("lock();") < at("gosPost(pulseDoneMessage(ok, synced, retry));"));
  assert.equal(pulse.includes('gosPost({ type: "pulse:done"'), false, "the one sender");
});

ok("the vault hands out a copy of what it has seen, nothing else changed there", () => {
  const v = read("src/core/vault.ts");
  assert.match(v, /export function syncedProbe\(\): Partial<Probe> \{ return \{ \.\.\.seen \}; \}/);
  assert.equal((v.match(/syncedProbe/g) || []).length, 1);
});

// ---------- review L5: a part that failed is said, so the shell wakes the page again ----------
// A headless check unlocks fresh, so a failed inbox read leaves no inbox value at all: the mark names only the other
// parts and, until this fix, a new inbox package then waited for a records change, a live signal or the 6 hour look.

ok("L5: a check whose inbox read failed says so", () => {
  const noInbox = { r: seen.r, rfp: seen.rfp, k: seen.k };
  const m = pulseDoneMessage(true, noInbox, true);
  assert.deepEqual(m, { type: "pulse:done", ok: true, probe: { k: seen.k, r: seen.r, rfp: seen.rfp }, retry: true });
  assert.equal(JSON.stringify(m).startsWith('{"type":"pulse:done","ok":true,'), true);
  // Nothing failed: no flag at all, the message is exactly as before.
  assert.deepEqual(pulseDoneMessage(true, seen, false), { type: "pulse:done", ok: true, probe: seen });
  assert.equal("retry" in pulseDoneMessage(true, seen), false);
});

ok("L5: a part every sync reads (keys, records) missing while another was synced is a failed part", () => {
  // The keys came in, then the records read failed: the mark would hold the page to the keys only.
  assert.equal(pulseDoneMessage(true, { k: seen.k }).retry, true);
  assert.equal(pulseDoneMessage(true, { r: seen.r, rfp: seen.rfp }).retry, true);
  // An empty vault has no newest time ("r" is null on the server), that is not a failure.
  assert.equal("retry" in pulseDoneMessage(true, { rfp: seen.rfp, k: seen.k }), false);
});

ok("L5: no flag after a check that failed as a whole, or on an older database", () => {
  // A failed check keeps nothing new on the shell anyway.
  assert.deepEqual(pulseDoneMessage(false, { k: seen.k }, true), { type: "pulse:done", ok: false });
  // No probe at all (an older database, or the probe call failed): the shell keeps its old behaviour, as before.
  assert.deepEqual(pulseDoneMessage(true, {}), { type: "pulse:done", ok: true });
  assert.deepEqual(pulseDoneMessage(true, null), { type: "pulse:done", ok: true });
  // A failed inbox with nothing else synced still says it.
  assert.deepEqual(pulseDoneMessage(true, {}, true), { type: "pulse:done", ok: true, retry: true });
});

ok("L5: the page asks the vault after the wait (a package can fail in it) and before the lock", () => {
  const b = read("src/gos/bridge.ts");
  const pulse = b.slice(b.indexOf("async function pulse("), b.indexOf("/** The next two days of real meetings"));
  const at = (s: string) => { const i = pulse.indexOf(s); assert.notEqual(i, -1, s); return i; };
  assert.ok(at("setTimeout(r, 3500)") < at("retry = syncRetry();"));
  assert.ok(at("retry = syncRetry();") < at("ok = true;"));
  assert.ok(at("retry = syncRetry();") < at("lock();"));
  assert.ok(at("lock();") < at("gosPost(pulseDoneMessage(ok, synced, retry));"));
});

ok("L5: the vault says retry only for an account that reads the inbox", () => {
  const v = read("src/core/vault.ts");
  // Review fixes 2 (High 7): also while the latest download is still reading the inbox (tests/pulse-inbox-http.test.ts).
  assert.match(v, /export function syncRetry\(\): boolean \{ return \(inboxRetry \|\| !!accountPull\(\)\?\.readingInbox\) && !!meta && \(!!meta\.red \|\| \(!!meta\.primary && mailOnSnap\(snap\)\)\); \}/);
  assert.equal((v.match(/syncRetry/g) || []).length, 1);
});

ok("the phone settings row says what the permission does now", () => {
  const p = read("src/gos/PhoneRows.tsx");
  assert.match(p, /which="battery" title="Run while the phone sleeps" desc="Notifications within seconds while the phone sleeps\. Without it Master looks every 10 minutes\." \/>/);
  assert.equal(p.includes("just later when the phone is idle"), false);
});

console.log(`\n${n} checks passed`);
