// Master 1.89 link, the engine (src/core/linkwatch.ts), on its own: a fake vault port and a virtual clock, so an hour of
// silent recovery or a busy afternoon of saves runs in a moment. Review fixes (findings-fable.md):
// - M3: "look now" is paced (one per burst, at most one per LOOK_EVERY_MS per device, the last save always carried),
//   only for what a person edits (never the machine written kinds), and only while another device is here now; an
//   open device that only listens still says it is here, so the pace never starves it.
// - L1: a fault the server keeps up for an hour does not sign in again every half minute: forced sign ins only for a
//   login the server refused or a press, at most 3, then one per 10 minutes.
// - L8: no login in hand for a moment (a failed token refresh on the website) is not "Signed out on the server" at
//   once: the same 15 s grace, and the silent tries go on; only the server's real refusal stops them.
// No network, no browser, no sound. Run: node --experimental-strip-types tests/linkwatch.test.ts
import assert from "node:assert/strict";
import * as L from "../src/core/linkwatch.ts";
import { GRACE_MS, HERE_MS, SIGNED_OUT_WORDS, linkWords } from "../src/core/linkhealth.ts";

// ---------- a virtual clock for the engine's timers and Date.now ----------
let vnow = Date.parse("2026-12-11T12:00:00Z");
let tid = 0;
const due = new Map<number, { at: number; f: () => void }>();
(globalThis as { setTimeout: unknown }).setTimeout = (f: () => void, ms = 0) => { const i = ++tid; due.set(i, { at: vnow + Math.max(0, Number(ms) || 0), f }); return i; };
(globalThis as { clearTimeout: unknown }).clearTimeout = (i: number) => { due.delete(i); };
Date.now = () => vnow;
const flush = async () => { for (let i = 0; i < 30; i++) await Promise.resolve(); };
let nextNudge = 0;
/** Moves the clock on, running each timer at its time and the vault's 5 s nudge (linkTick), as the page does. */
async function advance(ms: number) {
  const end = vnow + ms;
  for (;;) {
    await flush();
    let pick: [number, { at: number; f: () => void }] | null = null;
    for (const e of due) if (e[1].at <= end && (!pick || e[1].at < pick[1].at)) pick = e;
    const nudgeAt = nextNudge && nextNudge <= end ? nextNudge : Infinity;
    if (!pick && nudgeAt === Infinity) break;
    if (pick && pick[1].at <= nudgeAt) { due.delete(pick[0]); vnow = Math.max(vnow, pick[1].at); pick[1].f(); }
    else { vnow = nudgeAt; nextNudge = vnow + 5_000; L.linkTick(); }
  }
  vnow = end;
  await flush();
}

// ---------- a fake vault port ----------
type Sent = { t: string; at: number };
function fakePort(o: { syncError?: string | null; answer?: (force: boolean, byHand: boolean) => "ok" | "offline" | "signedout"; onSync?: () => void;
  scope?: string; sendResult?: () => "ok" | "timed out" } = {}) {
  const snap = { status: "unlocked", role: "owner", online: true, lastSync: new Date(vnow).toISOString(), syncError: o.syncError ?? null, pendingCount: 0, local: null,
    docs: new Map<string, { kind: string; data: unknown }>() };
  const subs = new Set<() => void>();
  const sent: Sent[] = [], sessions: { force: boolean; byHand: boolean; at: number }[] = [];
  const flags = { noLogin: false, final: false, resubs: 0 };
  const port = {
    role: "mac" as const,
    scope: o.scope,
    snap: () => snap,
    subscribe(f: () => void) { subs.add(f); return () => { subs.delete(f); }; },
    async session(force: boolean, byHand = false) { sessions.push({ force, byHand, at: vnow }); return o.answer ? o.answer(force, byHand) : "ok"; },
    // As core/vault.ts: refused() is "no login to use now" (the server's refusal, or none in hand); refusedFinal() only the server's.
    refused: () => flags.final || flags.noLogin,
    refusedFinal: () => flags.final,
    // A fresh socket joins again half a second later, as the vault's does.
    resubscribe() { flags.resubs++; setTimeout(() => L.linkChannel("SUBSCRIBED"), 500); },
    async sync() { o.onSync?.(); },
    pullSoon() {},
    async send(payload: Record<string, unknown>) { sent.push({ t: String(payload.t), at: vnow }); return o.sendResult ? o.sendResult() : "ok" as const; },
    async seal() { return "sealed-fixture"; },
    async open() { return { v: 1, d: "phonefixture1", r: "phone", n: "Fictional Pixel", at: vnow }; },   // a sealed hello, opened
    lock() {},
  };
  return { port, snap, sent, sessions, flags, emit: () => subs.forEach((f) => f()) };
}
/** Started and joined, as after an unlock. */
async function started(o: Parameters<typeof fakePort>[0] = {}) {
  L.stopLink(); due.clear(); nextNudge = vnow + 5_000;
  const f = fakePort(o);
  L.startLink(f.port as unknown as Parameters<typeof L.startLink>[0]);
  L.linkChannel("SUBSCRIBED");
  await advance(50);
  return f;
}
/** Another device on the channel says something (its hello, echo or look now). */
const peer = (t = "e") => L.linkHeard({ t, s: "peerfixture1", ...(t === "h" ? { c: "sealed-fixture" } : {}) });
const looks = (f: { sent: Sent[] }) => f.sent.filter((m) => m.t === "s");
const view = () => L.linkStore.get().view;

let passed = 0, failed = 0;
const check = async (name: string, fn: () => Promise<void>) => {
  try { await fn(); passed++; console.log(`ok - ${name}`); }
  catch (e) { failed++; console.log(`not ok - ${name}\n    ${String((e as Error).message || e).split("\n").slice(0, 4).join("\n    ")}`); }
};

// ---------- M3: pacing ----------
await check("M3: a lone save is still said within a moment (one look now, 150 ms after the save)", async () => {
  const f = await started(); peer();
  L.linkSaved(["todo"]);
  await advance(200);
  assert.equal(looks(f).length, 1);
  assert.ok(looks(f)[0].at - (vnow - 200) <= 200, "sent within 200 ms");
});

await check("M3: a busy burst (a save every 300 ms for 20 s) is at most one look now per 5 s, and the last save is carried", async () => {
  const f = await started(); peer();
  const t0 = vnow;
  let last = 0;
  for (let i = 0; i < 67; i++) { L.linkSaved(["todo"]); last = vnow; await advance(300); }
  await advance(5_000);
  const l = looks(f);
  assert.ok(l.length >= 4 && l.length <= 5, `${l.length} look now messages for 67 saves in 20 s`);
  for (let i = 1; i < l.length; i++) assert.ok(l[i].at - l[i - 1].at >= 5_000, `spaced at least 5 s (${l[i].at - l[i - 1].at} ms)`);
  assert.ok(l[0].at - t0 <= 200, "the first one goes at once");
  assert.ok(l[l.length - 1].at >= last, "a look now went after the last save (nothing is left unsaid)");
});

await check("M3: machine written kinds never send a look now (calendar, mail feeds, Second Computer, bookkeeping)", async () => {
  const f = await started(); peer();
  for (const kinds of [["calendar"], ["brief", "cstats"], ["iemail", "ithread", "irep", "rout", "rwd"], ["sjob", "smsg", "sack", "sstat"], ["screentime", "stline", "linkdev", "bgdev", "phonedev"]]) {
    L.linkSaved(kinds); await advance(6_000);
  }
  assert.equal(looks(f).length, 0, "none for machine written kinds");
  L.linkSaved(["calendar", "todo"]); await advance(300);
  assert.equal(looks(f).length, 1, "a person's edit in the same burst still says it");
});

await check("M3: nobody else is here now: no look now at all; one comes again once another device is heard", async () => {
  const f = await started();
  L.linkSaved(["todo"]); await advance(6_000);
  assert.equal(looks(f).length, 0, "no other device has been heard: nothing sent");
  peer("h");
  L.linkSaved(["todo"]); await advance(300);
  assert.equal(looks(f).length, 1, "the phone joined: said");
  await advance(HERE_MS + 30_000);   // the phone has gone quiet for longer than the beat (closed, or in a pocket)
  L.linkSaved(["todo"]); await advance(6_000);
  assert.equal(looks(f).length, 1, "it went away: nothing more sent");
});

await check("M3: a device that only listens still says it is here every 5 minutes, so the other keeps telling it", async () => {
  const f = await started();
  peer("h"); await advance(100);   // the Mac joined and said who it is
  const echoes0 = f.sent.filter((m) => m.t === "e").length;
  for (let i = 0; i < 96; i++) { peer("s"); await advance(10_000); }   // 16 minutes of the Mac's look nows, this device saves nothing
  const echoes = f.sent.filter((m) => m.t === "e").length - echoes0;
  assert.ok(echoes >= 3 && echoes <= 4, `it said it is here ${echoes} times in 16 minutes`);
});

await check("M3: back in front after a long while, a device asks who is here, so its first change is said at once", async () => {
  const f = await started(); peer("h");
  await advance(HERE_MS + 60_000);   // the phone was in a pocket: the Mac not heard for longer than the beat
  const n = f.sent.length;
  L.linkKick("visible");
  await advance(200);
  assert.ok(f.sent.slice(n).some((m) => m.t === "h"), "asked who is here");
  peer("b");   // the Mac answers at once
  L.linkSaved(["todo"]); await advance(300);
  assert.equal(looks(f).length, 1, "the first change is said");
});

// ---------- L1: forced sign ins are capped ----------
await check("L1: the server refuses every token for an hour while sign in still answers: at most 3 sign ins, then one per 10 minutes", async () => {
  let signIns = 0, lastSignIn = -Infinity;
  const f = await started({
    syncError: "JWT expired",
    // As core/vault.ts ensureSession: a forced sign in at most every 30 s; unforced, the client believes its login.
    answer: (force) => { if (!force) return "ok"; if (vnow - lastSignIn < 30_000) return "signedout"; lastSignIn = vnow; signIns++; return "ok"; },
    onSync: () => L.linkDeadLogin(),   // every save answers "this login has ended"
  });
  f.emit();
  L.linkDeadLogin();
  await advance(60 * 60_000);
  assert.ok(signIns >= 3, `it still tried (${signIns})`);
  assert.ok(signIns <= 3 + 6 + 1, `${signIns} sign ins in an hour`);
  assert.ok(f.sessions.length > signIns, "and kept looking without signing in");
});

await check("L1: a server fault that is not about the login never forces a sign in (it only waits and tries again)", async () => {
  for (const err of ["Server error 503", "Offline. Changes are saved on this device and will sync."]) {
    const f = await started({ syncError: err });
    f.emit();
    await advance(30 * 60_000);
    assert.equal(f.sessions.filter((s) => s.force).length, 0, `no forced sign in for "${err}"`);
    assert.ok(f.sessions.length >= 5, `the silent tries went on (${f.sessions.length})`);
  }
});

await check("L1: a press of Sign in again always signs in, whatever the cap", async () => {
  let signIns = 0, lastSignIn = -Infinity;
  // As core/vault.ts: a press skips the 30 s gap (linkSession byHand).
  const f = await started({ syncError: "JWT expired", onSync: () => L.linkDeadLogin(),
    answer: (force, byHand) => { if (!force) return "ok"; if (!byHand && vnow - lastSignIn < 30_000) return "signedout"; lastSignIn = vnow; signIns++; return "ok"; } });
  f.emit(); L.linkDeadLogin();
  await advance(5 * 60_000);
  const before = signIns;
  const press = L.linkAct("signin");
  await advance(2_000); await press;
  assert.equal(signIns, before + 1);
});

// ---------- L8: no login in hand for a moment is not "signed out" at once ----------
await check("L8: no login for a moment (a failed token refresh) gets the 15 s grace and the tries go on; it mends by itself", async () => {
  let calls = 0;
  const box: { f?: ReturnType<typeof fakePort> } = {};
  const f = box.f = await started({
    answer: () => { calls++; if (calls === 1) { box.f!.flags.noLogin = true; return "signedout"; } box.f!.flags.noLogin = false; return "ok"; },
  });
  L.linkKick("visible");
  await advance(500);
  assert.equal(calls, 1);
  assert.equal(view().state, "ok", `not said at once (${view().state} ${view().why})`);
  assert.equal(view().mending, true);
  await advance(10_000);
  assert.ok(calls >= 2, "tried again by itself");
  assert.equal(f.flags.noLogin, false);
  assert.equal(view().state, "ok"); assert.equal(view().mending, false, "mended, nothing was ever shown");
});

await check("L8: no login that lasts: the existing words after 15 s, and it keeps trying quietly", async () => {
  const f = await started({ answer: () => { f.flags.noLogin = true; return "signedout"; } });
  L.linkKick("visible");
  await advance(GRACE_MS + 6_000);
  assert.equal(view().state, "broken"); assert.equal(view().why, "refused");
  assert.equal(linkWords(view(), vnow).detail, SIGNED_OUT_WORDS);
  const n = f.sessions.length;
  await advance(3 * 60_000);
  assert.ok(f.sessions.length > n && f.sessions.length <= n + 6, `still trying, spaced out (${f.sessions.length - n} in 3 minutes)`);
});

await check("L8: the server's real refusal is said at once and never tried again (unchanged)", async () => {
  const f = await started({ answer: () => { f.flags.final = true; return "signedout"; } });
  L.linkKick("visible");
  await advance(500);
  assert.equal(view().state, "broken"); assert.equal(view().why, "refused");
  const n = f.sessions.length;
  await advance(5 * 60_000);
  assert.equal(f.sessions.length, n, "never sent again");
});

// ---------- second review (findings-astra.md M11, M12) ----------
/** This device's own storage, for the checks that need it (removed again after). */
function withStorage() {
  const store = new Map<string, string>();
  (globalThis as { localStorage?: unknown }).localStorage = { getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, v: string) => { store.set(k, String(v)); }, removeItem: (k: string) => { store.delete(k); } };
  return { store, done: () => { delete (globalThis as { localStorage?: unknown }).localStorage; } };
}

await check("M11: owner A's devices heard on this browser are never shown to owner B who opens next; A's come back for A", async () => {
  const ls = withStorage();
  try {
    await started({ scope: "projfixture:owner-a" });
    peer("h"); await advance(100);
    assert.equal(view().other?.role, "phone", "A hears its phone");
    L.stopLink();   // A locks (signs out)
    await started({ scope: "projfixture:owner-b" });
    assert.equal(view().other, null, `B sees no device of A's (${JSON.stringify(view().other)})`);
    assert.equal(L.linkDebug().heard, 0);
    L.stopLink();
    await started({ scope: "projfixture:owner-a" });
    assert.equal(view().other?.role, "phone", "A's own are still known to A");
  } finally { L.stopLink(); ls.done(); }
});

await check("M11: the draft's one shared list (whose devices, unknown) is never read and is dropped", async () => {
  const ls = withStorage();
  try {
    ls.store.set("ps.link.seen", JSON.stringify([{ dev: "macofanother1", role: "mac", name: "Another owner's MacBook", at: vnow - 60_000 }]));
    await started({ scope: "projfixture:owner-b" });
    assert.equal(view().other, null, `not read (${JSON.stringify(view().other)})`);
    assert.equal(ls.store.has("ps.link.seen"), false, "dropped");
  } finally { L.stopLink(); ls.done(); }
});

await check("M12: acknowledgements that come back after the no acknowledgement fallback clear it; a later silent channel is replaced again", async () => {
  let mode: "ok" | "timed out" = "ok";
  const f = await started({ sendResult: () => mode });
  peer("h"); await advance(100);
  // A transient failure: the echo is missed, the socket replaced, and right after the join nothing is acknowledged.
  mode = "timed out";
  await advance(5 * 60_000 + 20_000);
  assert.ok(f.flags.resubs >= 1, "the quiet socket was replaced");
  assert.equal(L.linkDebug().noAck, true, "the fallback started (the reviewer's setup)");
  // Acknowledgements are back.
  mode = "ok";
  await advance(6 * 60_000);
  assert.equal(L.linkDebug().noAck, false, "a confirmed acknowledgement ends the fallback");
  // Later the channel goes silent for good: the watchdog must catch it again.
  mode = "timed out";
  const r0 = f.flags.resubs;
  await advance(6 * 60_000);
  assert.ok(f.flags.resubs > r0, "the silent channel was replaced");
});

await check("M12: in the fallback a failed echo is never proof, and delivery is proved afresh every 30 minutes", async () => {
  const f = await started({ sendResult: () => "timed out" });
  await advance(90_000);
  assert.equal(L.linkDebug().noAck, true, "a server that gives no acknowledgements: fallback");
  const r0 = f.flags.resubs, heard0 = L.linkDebug().lastHeardAt;
  await advance(12 * 60_000);
  assert.equal(L.linkDebug().lastHeardAt, heard0, "failed echoes did not count as hearing the channel");
  assert.equal(f.flags.resubs, r0, "and no socket is replaced inside the 30 minutes");
  await advance(2 * 3_600_000);
  const more = f.flags.resubs - r0;
  assert.ok(more >= 3 && more <= 5, `proved afresh about every 30 minutes (${more} fresh sockets in 2 h 12 min)`);
  f.snap.lastSync = new Date(vnow).toISOString(); f.emit();   // the ordinary checks kept syncing all along
  assert.equal(view().state, "ok", `nothing is said for it (${view().state} ${view().why})`);
  const echoes = f.sent.filter((m) => m.t === "e" && m.at > vnow - 3_600_000).length;
  assert.ok(echoes <= 14, `echoes stay one per 5 minutes or so (${echoes} in the last hour)`);
});

L.stopLink();
console.log(`linkwatch: ${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
