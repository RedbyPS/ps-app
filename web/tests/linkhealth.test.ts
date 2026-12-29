// Master 1.89 link, the pure half (src/core/linkhealth.ts): what counts as broken, when the calm line and the card show,
// who "the other device" is, what the words are, and the rules of the lasting "last seen" record.
// No vault, no browser, no timers, no sound. Run: node --experimental-strip-types tests/linkhealth.test.ts
import assert from "node:assert/strict";
import { BACKOFF_MS, BEAT_EVERY_MS, CARD_AFTER_MS, GRACE_MS, PENDING_STUCK_MS, STALE_MS, ago, backoff, beatDue, brokenTitle, cleanBeat, cleanLinkDev, cleanLinkView, cleanNativeLive,
  linkCard, linkHealth, linkStateMessage, linkWords, makeBeat, mergeSeen, pickOther, seenFromDocs, staleLinkDevs, OFFLINE_WORDS, SIGNED_OUT_WORDS, type LinkFacts, type Seen } from "../src/core/linkhealth.ts";

const NOW = Date.parse("2026-12-11T12:00:00Z"), MIN = 60_000;
const phone: Seen = { dev: "phoneabc1", role: "phone", name: "Pixel 8", at: NOW - 3 * MIN };
const base = (p: Partial<LinkFacts> = {}): LinkFacts => ({ open: true, role: "mac", online: true, onlineSince: NOW - 3_600_000, lastSyncAt: NOW - 20_000, syncError: null, errorSince: 0,
  refused: false, pending: 0, pendingSince: 0, live: "up", liveDownSince: 0, native: null, others: [phone], ...p });
let passed = 0, failed = 0;
const check = (name: string, f: () => void) => { try { f(); passed++; console.log(`ok - ${name}`); } catch (e) { failed++; console.log(`not ok - ${name}\n    ${String((e as Error).message || e).split("\n")[0]}`); } };

check("healthy: one quiet line with both times, no action, no card", () => {
  const v = linkHealth(base(), NOW), w = linkWords(v, NOW);
  assert.equal(v.state, "ok"); assert.equal(v.card, false); assert.equal(v.mending, false);
  assert.equal(w.line, "Synced just now · Phone seen 3 min ago"); assert.equal(w.action, null); assert.equal(w.tone, "ok");
});
check("locked, a client, or a local only vault shows nothing", () => {
  const v = linkHealth(base({ open: false }), NOW);
  assert.equal(v.state, "hidden"); assert.equal(linkWords(v, NOW).line, ""); assert.equal(linkCard(v, NOW), null);
});
check("offline is the existing calm sentence, never broken and never a card", () => {
  const v = linkHealth(base({ online: false, syncError: "Offline. Showing your saved copy.", errorSince: NOW - 3_600_000 }), NOW);
  assert.equal(v.state, "offline"); assert.equal(linkWords(v, NOW).line, OFFLINE_WORDS); assert.equal(linkCard(v, NOW), null);
});
check("a sync error younger than the grace time is mended silently: the line still reads healthy", () => {
  const v = linkHealth(base({ syncError: "Offline. Showing your saved copy.", errorSince: NOW - 5_000, lastSyncAt: NOW - 40_000 }), NOW);
  assert.equal(v.state, "ok"); assert.equal(v.mending, true); assert.equal(linkWords(v, NOW).action, null);
});
check("a sync error past the grace time: Mac and phone are not syncing, with Sign in again, no card yet", () => {
  const v = linkHealth(base({ syncError: "JWT expired", errorSince: NOW - GRACE_MS - 1_000, lastSyncAt: NOW - 2 * MIN }), NOW), w = linkWords(v, NOW);
  assert.equal(v.state, "broken"); assert.equal(v.why, "server"); assert.equal(v.card, false);
  assert.equal(w.line, "Mac and phone are not syncing"); assert.equal(w.detail, "Last synced 2 min ago. Master keeps trying by itself.");
  assert.deepEqual(w.action, { id: "signin", label: "Sign in again" }); assert.equal(linkCard(v, NOW), null);
});
check("broken for 10 minutes while online: the card, once per break, with the same words", () => {
  const since = NOW - CARD_AFTER_MS - 1_000;
  const v = linkHealth(base({ syncError: "JWT expired", errorSince: since, lastSyncAt: since - MIN }), NOW);
  assert.equal(v.card, true);
  const c = linkCard(v, NOW)!;
  assert.equal(c.title, "Mac and phone are not syncing"); assert.equal(c.sub, "Last synced 11 min ago. Master keeps trying by itself.");
  assert.deepEqual(c.actions, [{ id: "signin", label: "Sign in again" }, { id: "dismiss", label: "Dismiss" }]);
  assert.ok(c.id.startsWith("lk:") && c.id.length <= 40);
  assert.equal(linkCard(linkHealth(base({ syncError: "JWT expired", errorSince: since, lastSyncAt: since - MIN }), NOW + MIN), NOW + MIN)!.id, c.id, "the same break keeps its card id");
});
check("time spent offline is not a break: the 10 minutes count from when this device came online", () => {
  const v = linkHealth(base({ syncError: "Offline. Showing your saved copy.", errorSince: NOW - 3 * 3_600_000, lastSyncAt: NOW - 4 * 3_600_000, onlineSince: NOW - 2 * MIN }), NOW);
  assert.equal(v.state, "broken"); assert.equal(v.card, false); assert.equal(v.since, NOW - 2 * MIN);
});
check("a sync error that a later download outlived is not a broken link", () => {
  const v = linkHealth(base({ syncError: "Could not save one change", errorSince: NOW - 5 * MIN, lastSyncAt: NOW - 10_000 }), NOW);
  assert.equal(v.state, "ok");
});
check("a change held for the account's storage limit has its own words: not a broken link", () => {
  const v = linkHealth(base({ syncError: "storage limit reached for this account", errorSince: NOW - 20 * MIN, lastSyncAt: NOW - 30 * MIN + 1, pending: 1, pendingSince: NOW - 20 * MIN }), NOW);
  assert.equal(v.state, "ok");
});
check("the server refused the login: at once, with the existing words and Lock", () => {
  const v = linkHealth(base({ refused: true, syncError: SIGNED_OUT_WORDS, errorSince: NOW - 1_000 }), NOW), w = linkWords(v, NOW);
  assert.equal(v.state, "broken"); assert.equal(v.why, "refused"); assert.equal(w.detail, SIGNED_OUT_WORDS); assert.deepEqual(w.action, { id: "lock", label: "Lock" });
});
check("changes that wait 90 s with none leaving count as stuck", () => {
  assert.equal(linkHealth(base({ pending: 2, pendingSince: NOW - PENDING_STUCK_MS + 1_000 }), NOW).state, "ok");
  const v = linkHealth(base({ pending: 2, pendingSince: NOW - PENDING_STUCK_MS - GRACE_MS }), NOW);
  assert.equal(v.state, "broken"); assert.equal(v.why, "stuck");
});
check("no download for 30 minutes while unlocked and online: the loop is stuck", () => {
  assert.equal(linkHealth(base({ lastSyncAt: NOW - STALE_MS + MIN }), NOW).state, "ok");
  const v = linkHealth(base({ lastSyncAt: NOW - STALE_MS - GRACE_MS }), NOW);
  assert.equal(v.state, "broken"); assert.equal(v.why, "stale");
  // A Mac opened after a day off: its saved copy is old, but it has only just been unlocked. Not stale while the first download runs.
  assert.equal(linkHealth(base({ lastSyncAt: NOW - 26 * 3_600_000, onlineSince: NOW - 40_000 }), NOW).state, "ok");
  assert.equal(linkHealth(base({ lastSyncAt: NOW - 26 * 3_600_000, onlineSince: NOW - STALE_MS - GRACE_MS }), NOW).why, "stale");
});
check("the live channel down: still syncing, said calmly, never broken, never a card", () => {
  assert.equal(linkHealth(base({ live: "down", liveDownSince: NOW - 5_000 }), NOW).state, "ok");
  const v = linkHealth(base({ live: "down", liveDownSince: NOW - 3_600_000 }), NOW), w = linkWords(v, NOW);
  assert.equal(v.state, "slow"); assert.equal(v.why, "live"); assert.equal(v.card, false); assert.equal(v.mending, true);
  assert.equal(w.line, "Synced just now · Phone seen 3 min ago · live updates are reconnecting"); assert.equal(w.action, null); assert.equal(linkCard(v, NOW), null);
});
check("the phone shell's live link (live:state): down in service mode is said calmly; off or pulse is the person's choice", () => {
  const f = (native: LinkFacts["native"]) => linkHealth(base({ role: "phone", others: [{ dev: "macabc123", role: "mac", name: "MacBook Pro", at: NOW - MIN }], native }), NOW);
  const down = f({ up: false, since: NOW - 2 * MIN, lastEventAt: 0, mode: "service" });
  assert.equal(down.state, "slow"); assert.equal(down.why, "native");
  assert.equal(linkWords(down, NOW).line, "Synced just now · Mac seen 1 min ago · instant notifications are reconnecting");
  assert.equal(f({ up: true, since: NOW - 2 * MIN, lastEventAt: NOW - MIN, mode: "service" }).state, "ok");
  assert.equal(f({ up: false, since: NOW - 2 * MIN, lastEventAt: 0, mode: "off" }).state, "ok", "Instant notifications off: nothing is wrong (C4)");
  assert.equal(f({ up: false, since: NOW - 2 * MIN, lastEventAt: 0, mode: "pulse" }).state, "ok");
  assert.equal(f(null).state, "ok", "an older shell never answers: the page's own channel decides");
  assert.equal(f({ up: false, since: NOW - 3_000, lastEventAt: 0, mode: "service" }).state, "ok", "inside the grace time");
});
check("live:state is cleaned to the contract's shape", () => {
  assert.deepEqual(cleanNativeLive({ type: "live:state", up: true, since: 5, lastEventAt: 0, mode: "service" }), { up: true, since: 5, lastEventAt: 0, mode: "service" });
  assert.equal(cleanNativeLive({ up: "yes", mode: "service" }), null); assert.equal(cleanNativeLive({ up: true, mode: "other" }), null); assert.equal(cleanNativeLive(null), null);
});
check("the headline names the pair only when it is a Mac and a phone", () => {
  const t = (role: LinkFacts["role"], others: Seen[]) => brokenTitle(linkHealth(base({ role, others, refused: true }), NOW));
  assert.equal(t("mac", [phone]), "Mac and phone are not syncing");
  assert.equal(t("phone", [{ dev: "macabc123", role: "mac", name: "", at: NOW }]), "Mac and phone are not syncing");
  assert.equal(t("mac", [{ dev: "macother1", role: "mac", name: "", at: NOW }]), "Your devices are not syncing");
  assert.equal(t("web", [phone]), "Your devices are not syncing");
  assert.equal(t("mac", []), "This Mac is not syncing"); assert.equal(t("phone", []), "This phone is not syncing"); assert.equal(t("web", []), "This browser is not syncing");
});
check("the other device: a Mac's phone, a phone's Mac, the newest, and never a browser tab over a real device", () => {
  const mac1: Seen = { dev: "macaaaaaa", role: "mac", name: "", at: NOW - 9 * MIN }, web: Seen = { dev: "webaaaaaa", role: "web", name: "", at: NOW };
  assert.equal(pickOther("mac", [mac1, phone, web])!.dev, phone.dev);
  assert.equal(pickOther("phone", [mac1, phone, web])!.dev, mac1.dev);
  assert.equal(pickOther("web", [mac1, phone])!.dev, phone.dev);
  assert.equal(pickOther("mac", [mac1, web])!.dev, mac1.dev);
  assert.equal(pickOther("mac", [web]), null); assert.equal(pickOther("mac", []), null);
});
check("sightings from the records the vault already holds, never this device itself, never a clock far ahead", () => {
  const docs = [
    { kind: "linkdev", data: { dev: "phoneabc1", kind: "phone", name: "Pixel 8", seen: new Date(NOW - 2 * 3_600_000).toISOString() } },
    { kind: "linkdev", data: { dev: "memememe1", kind: "mac", name: "This Mac", seen: new Date(NOW).toISOString() } },
    { kind: "bgdev", data: { dev: "phoneabc1", kind: "phone", name: "Pixel 8", seen: new Date(NOW - 20 * 3_600_000).toISOString() } },
    { kind: "phonedev", data: { dev: "abcdefghijklmnop", phone: "gos", name: "Pixel 8", seen: new Date(NOW - 5 * 3_600_000).toISOString() } },
    { kind: "screentime", data: { device: "gos", updatedAt: new Date(NOW - 40 * MIN).toISOString() } },
    { kind: "screentime", data: { device: "mac", updatedAt: new Date(NOW - MIN).toISOString() } },
    { kind: "linkdev", data: { dev: "futurefut", kind: "phone", name: "Wrong clock", seen: new Date(NOW + 3_600_000).toISOString() } },
    { kind: "todo", data: { title: "not a device" } }, { kind: "linkdev", data: null },
  ];
  const seen = seenFromDocs(docs, { dev: "memememe1", role: "mac" }, NOW);
  assert.ok(!seen.some((s) => s.dev === "memememe1" || s.dev === "st:mac" || s.dev === "futurefut"));
  assert.equal(seen.find((s) => s.dev === "phoneabc1")!.at, NOW - 2 * 3_600_000, "the newer of the two records of one device");
  assert.equal(pickOther("mac", seen)!.at, NOW - 40 * MIN, "the newest sign of the phone wins (a screen time save an older build writes anyway)");
  const live = mergeSeen(seen, [{ dev: "phoneabc1", role: "phone", name: "", at: NOW - 5_000 }]);
  assert.equal(pickOther("mac", live)!.at, NOW - 5_000); assert.equal(pickOther("mac", live)!.name, "Pixel 8", "a name known from the record is kept");
});
check("the sealed hello: made, cleaned, and junk refused", () => {
  const b = makeBeat("devabc123", "phone", "  Pixel   8  ", NOW);
  assert.deepEqual(cleanBeat(b, NOW), { dev: "devabc123", role: "phone", name: "Pixel 8", at: NOW });
  assert.equal(cleanBeat({ ...b, v: 2 }, NOW), null); assert.equal(cleanBeat({ ...b, r: "tv" }, NOW), null); assert.equal(cleanBeat({ ...b, d: "x" }, NOW), null); assert.equal(cleanBeat("x", NOW), null);
  assert.equal(cleanBeat({ ...b, at: NOW + 3_600_000 }, NOW)!.at, NOW, "a clock far ahead counts as now");
});
check("the lasting record: written when new, then at most hourly and only if the device was used since", () => {
  const rec = (agoMs: number) => ({ dev: "devabc123", kind: "mac" as const, name: "MacBook Pro", seen: new Date(NOW - agoMs).toISOString() });
  const me = { kind: "mac" as const, name: "MacBook Pro" };
  assert.equal(beatDue(null, me, 0, NOW), true);
  assert.equal(beatDue(rec(BEAT_EVERY_MS - MIN), me, NOW, NOW), false, "not yet an hour");
  assert.equal(beatDue(rec(BEAT_EVERY_MS + MIN), me, NOW - 10 * MIN, NOW), true, "an hour on, and used since");
  assert.equal(beatDue(rec(5 * BEAT_EVERY_MS), me, NOW - 6 * BEAT_EVERY_MS, NOW), false, "an idle device writes nothing");
  assert.equal(beatDue(rec(2 * MIN), { kind: "mac", name: "Studio" }, NOW, NOW), true, "renamed");
  assert.equal(beatDue(rec(-3_600_000), me, NOW, NOW), true, "a record from a wrong clock is put right");
  assert.equal(cleanLinkDev({ dev: "devabc123", kind: "tv", name: "", seen: "2026-01-01" }), null);
  // A record this build cannot read is left alone (second review M13: it may be a newer build's).
  assert.deepEqual(staleLinkDevs([{ id: "a", data: rec(100 * 86_400_000) }, { id: "b", data: rec(MIN) }, { id: "c", data: { junk: 1 } }], NOW), ["a"]);
});
check("backoff: 2 s doubling to a 60 s cap", () => {
  assert.deepEqual([0, 1, 2, 3, 4, 5, 6, 50].map((n) => backoff(n, 0.5)), [2000, 4000, 8000, 16000, 32000, 60000, 60000, 60000]);
  assert.ok(backoff(9, 1) <= 69_000 && backoff(0, 0) >= 1_700); assert.equal(BACKOFF_MS[BACKOFF_MS.length - 1], 60_000);
});
check("ago: the same steps as the Meetings line", () => {
  assert.deepEqual([10_000, 50_000, 5 * MIN, 3 * 3_600_000, 26 * 3_600_000, 3 * 86_400_000].map((d) => ago(NOW - d, NOW)), ["just now", "1 min ago", "5 min ago", "3 h ago", "26 h ago", "3 days ago"]);
});
check("the view survives the trip to the Tab list, and junk does not", () => {
  const v = linkHealth(base({ syncError: "JWT expired", errorSince: NOW - CARD_AFTER_MS - 5, lastSyncAt: NOW - CARD_AFTER_MS - MIN }), NOW);
  assert.deepEqual(cleanLinkView(JSON.parse(JSON.stringify(v))), v);
  assert.equal(cleanLinkView({ state: "exploded", role: "mac" }), null); assert.equal(cleanLinkView(null), null);
});
check("link:state for the Mac shell follows the contract's shape", () => {
  assert.deepEqual(linkStateMessage(linkHealth(base(), NOW)), { ok: true, lastSyncAt: NOW - 20_000, otherDevice: { name: "Pixel 8", lastSeenAt: NOW - 3 * MIN }, reason: "" });
  assert.equal(linkStateMessage(linkHealth(base({ refused: true }), NOW)).ok, false); assert.equal(linkStateMessage(linkHealth(base({ refused: true }), NOW)).reason, "refused");
});
check("no em or en dashes in any words", () => {
  const all = [base(), base({ online: false }), base({ refused: true }), base({ syncError: "x", errorSince: NOW - CARD_AFTER_MS - 1, lastSyncAt: 1 }), base({ live: "down", liveDownSince: 1 }), base({ others: [] , refused: true })]
    .map((f) => { const v = linkHealth(f, NOW), w = linkWords(v, NOW); return [w.line, w.detail, w.action?.label ?? "", JSON.stringify(linkCard(v, NOW))].join(" "); }).join(" ");
  assert.ok(![0x2013, 0x2014].some((c) => all.includes(String.fromCharCode(c))));
});
console.log(`linkhealth: ${passed} passed, ${failed} failed`);
if (failed) process.exit(1);
