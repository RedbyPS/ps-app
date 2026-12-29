// Run: node --experimental-strip-types tests/leaddismiss.test.ts
// Master 1.90: a single Instantly Dismiss must stick (the developer, 15 Dec 2026: a dismissed Instantly reply kept coming back). Two causes,
// both in Stardust too (trace: ps-handover-notes/v190/release/additions/instantly-trace.md):
// 1. leadAnswer dropped every Dismiss mark whose reply was over 30 days old, while the feed (the newest 100 received emails,
//    no age limit) still carried that reply: each Dismiss of any card brought back the older dismissed ones.
// 2. The page's Dismiss saved a patch worked out at the click: a second Dismiss close behind it wrote over the first.
// Plus the cases the spec lists: a pending save and a refresh, stale sync, a reply that changes kind, late and out of order
// copies, an older card beyond the display cap, and a genuinely new reply. FICTIONAL leads only, offline.
import assert from "node:assert/strict";
import { bundle, fakeBrowser } from "./fakevault-bundle.ts";
const L = await import("../src/core/leadcards.ts");
const S = await import("../src/core/cardsync.ts");

let n = 0;
const ok = async (name: string, fn: () => unknown) => { await fn(); n++; console.log("ok -", name); };
const now = Date.parse("2026-12-15T12:00:00.000Z");
const ago = (days: number, t = now) => new Date(t - days * 864e5).toISOString();
const since = ago(46);   // leadCards.since dates from when the cards first ran, over 30 days ago
const rep = (id: string, days: number, x: Record<string, unknown> = {}, t = now) => ({ id, threadId: "t-" + id, from: "jane@northwindsilk.example", fromName: "Jane Doe",
  at: ago(days, t), subject: "Re: Jane, I rebuilt your homepage", opening: "Hi the developer, this looks great. Can we talk on Tuesday?", campaignId: "camp1", ...x });
/** The page's Dismiss (src/mailcards.ts apply): every reply, the feed's oldest reply as keepFrom. */
const dismiss = (st: any, feed: any, id: string, at = now, o: any = {}) =>
  L.leadAnswer(st, [...L.leadCards(feed, { ...st, seen: {}, remind: {} }, at, Infinity, o), ...L.leadCards(feed, { ...st, seen: {}, remind: {} }, at, Infinity, { ...o, want: "auto" })], id, "dismiss", at, L.feedFloor(feed)) ?? st;
const ids = (st: any, feed: any, at = now, o: any = {}) => L.leadCards(feed, st, at, 20, o).map((c: any) => c.id);

// ---------- cause 1: Dismiss marks the feed still needs ----------
const feed = { replies: [rep("new1", 1), rep("old1", 35), rep("old2", 40)] };
await ok("cause 1: dismissing a second card over 30 days old never brings back the first", () => {
  let st: any = { since };
  st = dismiss(st, feed, "n:old1");
  st = dismiss(st, feed, "n:old2");
  assert.deepEqual(ids(st, feed), ["n:new1"]);
});
await ok("cause 1: dismiss, dismiss, dismiss again: nothing comes back, and a later Dismiss of a new card keeps them all", () => {
  let st: any = { since };
  for (const id of ["n:old1", "n:old2", "n:old1", "n:new1"]) st = dismiss(st, feed, id);
  assert.deepEqual(ids(st, feed), []);
  assert.ok(st.seen["old1"] && st.seen["old2"] && st.seen["new1"]);
});
await ok("marks for replies that left the feed go after 30 days; over the size cap only unused marks go, never one in use", () => {
  const seen: Record<string, string> = {};
  for (let i = 0; i < 1200; i++) seen["gone" + i] = ago(31 + i / 100);   // left the feed long ago
  for (let i = 0; i < 1200; i++) seen["left" + i] = ago(10 + i / 1000);   // left the feed (older than its oldest reply), under 30 days
  const live = { replies: [rep("new1", 1), rep("old1", 5)] };
  const st2 = dismiss({ since: ago(60), seen: { ...seen, old1: ago(5), "t-old1": ago(5) } }, live, "n:new1");
  assert.equal(Object.keys(st2.seen).filter((k: string) => k.startsWith("gone")).length, 0, "over 30 days and out of the feed: dropped");
  assert.equal(Object.keys(st2.seen).length, L.SEEN_MAX + 2, "capped: SEEN_MAX earlier marks plus this Dismiss's own two");
  assert.ok(st2.seen.old1 && st2.seen["t-old1"] && st2.seen.new1, "marks still in use kept");
  assert.ok(st2.seen.left0 && !st2.seen.left1199, "the oldest unused go first");
  // Many marks in use: all kept even past the cap.
  const big = { replies: Array.from({ length: 200 }, (_, i) => rep("u" + i, 1 + i / 10)) };
  let s3: any = { since: ago(60) };
  for (let i = 0; i < 200; i++) s3 = dismiss(s3, big, "n:u" + i);
  assert.deepEqual(ids(s3, big), []);
  assert.equal(L.leadAnswer({ since }, [], "n:x1", "dismiss", now)!.seen!.x1 !== undefined, true, "no feed: nothing dropped, the Dismiss holds");
});

// ---------- the spec's other cases ----------
await ok("an older card beyond the display cap of 20 stays dismissed (3 Nov regression)", () => {
  const many = { replies: Array.from({ length: 25 }, (_, i) => rep("r" + i, 1 + i * 0.1)) };
  let st: any = { since };
  for (const id of ["n:r0", "n:r1", "n:r2", "n:r3", "n:r4", "n:r24"]) st = dismiss(st, many, id);
  assert.ok(!L.leadCards(many, st, now, Infinity).map((c: any) => c.id).includes("n:r24"));
});
await ok("stale sync (Master 1.68 regression): an old device's unrelated write or its own Dismiss keeps the other's Dismiss", () => {
  const base = { ownerName: "Owner", theme: "dark", leadCards: { since } } as any;
  const server = { ...base, leadCards: dismiss(base.leadCards, feed, "n:new1") };
  assert.ok(!ids(S.mergeSettings({ ...base, theme: "light" }, server, new Set(["theme"]), base).leadCards, feed).includes("n:new1"));
  const own = { ...base, leadCards: dismiss(base.leadCards, feed, "n:old2") };
  assert.deepEqual(ids(S.mergeSettings(own, server, new Set(["leadCards"]), base).leadCards, feed), ["n:old1"]);
});
await ok("late and out of order copies: the webhook's copy dismissed, the feed's copy (thread added, other time) stays gone", () => {
  const st = dismiss({ since }, { replies: [rep("e1", 0.01, { threadId: null, at: "2026-12-15T11:45:00Z" })] }, "n:e1");
  for (const r of [rep("e1", 0.01, { threadId: "th1", at: "2026-12-15T11:45:00.000Z" }), rep("e1", 0.02, { threadId: "th1" }), rep("e1", 0.005, { threadId: "th1" })])
    assert.deepEqual(ids(st, { replies: [r] }), []);
});
await ok("a reply that changes kind (person, then automated, then a person again) stays dismissed", () => {
  const f = { replies: [rep("k1", 0.01)] };
  const st = dismiss({ since }, f, "n:k1");
  const auto = { mk: { v: { k1: { k: "auto", by: "apple", at: now } } }, on: true };
  const human = { mk: { v: { k1: { k: "human", by: "apple", at: now } } }, on: true };
  assert.deepEqual(ids(st, f, now, { ...auto, want: "auto" }), []);
  assert.deepEqual(ids(st, f, now, human), []);
  // Dismissed while it showed as automated: cleared under its own email, also once it reads as a person.
  const st2 = dismiss({ since }, f, "n:k1", now, auto);
  assert.deepEqual(ids(st2, f, now, human), []);
});
await ok("a genuinely new reply (a new email, even in the same thread) alerts normally after a Dismiss", () => {
  const st = dismiss({ since }, { replies: [rep("a1", 0.1)] }, "n:a1");
  const later = { replies: [rep("a2", 0.01, { threadId: "t-a1" }), rep("a1", 0.1)] };
  assert.deepEqual(ids(st, later), ["n:a2"]);
});
await ok("Remind me in stays distinct: it hides the card, then brings it back on time", () => {
  const f = { replies: [rep("m1", 0.01)] };
  const st = L.leadAnswer({ since }, L.leadCards(f, { since }, now), "n:m1", 15, now, L.feedFloor(f))!;
  assert.deepEqual(ids(st, f), []);
  assert.deepEqual(ids(st, f, now + 16 * 60_000), ["n:m1"]);
});

// ---------- cause 2: the page's own path (the Mac card, the Tab list's Done, the phone's tap) ----------
fakeBrowser(new Map());
const M = await bundle(["export { mailCardMessage, mailCardTap, startMailCards, refreshMailCards } from ROOT/src/mailcards.ts;", "export { pendingSettings } from ROOT/src/core/actions.ts;"]);
const t0 = Date.now();
const live = (id: string, min: number) => rep(id, min / 1440, {}, t0);
const bridgeFeed = { at: ago(0, t0), replies: [live("a1", 3), live("b1", 5), live("c1", 7), live("d1", 9)], sent: [] };
M.V.load([
  { id: "set1", kind: "settings", ws: null, updatedAt: ago(0.01, t0), data: { ownerName: "Owner", mailCardsSince: ago(2, t0), leadCards: { since: ago(2, t0) }, mailKindOff: true } },
  { id: "irep1", kind: "irep", ws: null, updatedAt: ago(0, t0), data: bridgeFeed },
], { red: true });
const posts: any[] = [];
M.startMailCards((m: any) => posts.push(m));
const settle = async () => { await new Promise((r) => setTimeout(r, 30)); await M.pendingSettings(); await new Promise((r) => setTimeout(r, 30)); await M.pendingSettings(); };
await settle();
const lead = () => M.V.F.snap.docs.get("set1").data.leadCards;
/** What a page opened now (a restart, the other device) shows. */
const afterRestart = () => L.leadCards(bridgeFeed, lead(), Date.now(), 20, { on: false }).map((c: any) => c.id);
await ok("cause 2: two Dismisses in one burst (Clear all, a quick second click) both stay, after a restart too", async () => {
  assert.deepEqual(posts.filter((p) => p.type === "meetCard").map((p) => p.card.id).sort(), ["n:a1", "n:b1", "n:c1", "n:d1"]);
  M.mailCardMessage({ type: "cardAction", id: "n:a1", action: "dismiss" });
  M.mailCardMessage({ type: "cardAction", id: "n:b1", action: "dismiss" });
  await settle();
  assert.deepEqual(afterRestart().sort(), ["n:c1", "n:d1"]);
});
await ok("while a Dismiss save is still on its way: no card again and no sound, through a forced refresh", async () => {
  let release: () => void = () => {};
  M.V.F.hold = () => new Promise<void>((r) => { release = r; });
  const before = posts.length;
  M.mailCardMessage({ type: "cardAction", id: "n:c1", action: "dismiss" });
  M.refreshMailCards();
  await new Promise((r) => setTimeout(r, 30));
  assert.equal(posts.slice(before).some((p) => (p.type === "meetCard" && p.card.id === "n:c1") || p.type === "sfx"), false);
  M.V.F.hold = null; release();
  await settle();
  assert.deepEqual(afterRestart(), ["n:d1"]);
});
await ok("the phone's kept tap and the Tab list's Done close together both stay (bound to the account)", async () => {
  M.V.load([
    { id: "set1", kind: "settings", ws: null, updatedAt: ago(0.01, t0), data: { ownerName: "Owner", mailCardsSince: ago(2, t0), leadCards: { since: ago(2, t0) }, mailKindOff: true } },
    { id: "irep1", kind: "irep", ws: null, updatedAt: ago(0, t0), data: bridgeFeed },
  ], { red: true });
  await settle();
  const tap = M.mailCardTap({ type: "cardAction", id: "n:a1", action: "dismiss" }, "fixture-user", Date.now());
  M.mailCardMessage({ type: "cardAction", id: "n:d1", action: "dismiss" });   // master.ts leadDone routes here
  assert.equal(await tap, "saved");
  await settle();
  assert.deepEqual(afterRestart().sort(), ["n:b1", "n:c1"]);
});

console.log(`\n${n} checks passed`);
process.exit(0);
